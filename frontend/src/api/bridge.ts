import type { MediadeskApi } from '../shared/types';

declare global {
  interface Window {
    mediadesk: MediadeskApi;
  }
}

async function callApi(method: string, args: unknown[], signal?: AbortSignal): Promise<unknown> {
  const resp = await fetch('/api/call', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, args }),
  });
  return resp.json();
}

// --- event subscriptions over a single WebSocket to /api/events ---
type Subscriber = { kind: string; callback: (event: never) => void };
const subscribers = new Set<Subscriber>();
let eventSocket: WebSocket | null = null;

async function connectEventSocket(): Promise<void> {
  let token = '';
  try {
    const env = (await callApi('portal.bridgeInfo', [])) as { data?: { token?: string } };
    token = env?.data?.token ?? '';
  } catch {
    token = '';
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/api/events`);
  eventSocket = ws;
  ws.onopen = () => {
    ws.send(JSON.stringify({ token }));
  };
  ws.onmessage = (message) => {
    try {
      const parsed = JSON.parse(String(message.data)) as { kind: string; event: unknown };
      for (const sub of subscribers) {
        if (sub.kind === parsed.kind) sub.callback(parsed.event as never);
      }
    } catch {
      // ignore malformed frames
    }
  };
  ws.onclose = () => {
    if (eventSocket === ws) {
      eventSocket = null;
      if (subscribers.size) window.setTimeout(() => { if (subscribers.size) ensureEventSocket(); }, 2500);
    }
  };
}

function ensureEventSocket(): void {
  if (eventSocket !== null && eventSocket.readyState <= 1) return;
  void connectEventSocket();
}

function subscribe(kind: string, callback: (event: never) => void): () => void {
  const sub: Subscriber = { kind, callback };
  subscribers.add(sub);
  ensureEventSocket();
  return () => {
    subscribers.delete(sub);
  };
}

function eventKindFor(path: string): string | null {
  if (path === 'workflow.onChange') return 'workflow';
  if (path === 'director.onBoardChanged') return 'director';
  if (path === 'writing.onVariantEvent') return 'writing';
  if (path === 'portal.onSessionChanged') return 'portal';
  if (path === 'settings.onProviderOAuthEvent') return 'oauth';
  if (path === 'agent.onRun') return 'agent-run';
  if (path === 'watcher.onDropzoneEvent') return 'dropzone-event';
  return null;
}

function makeNode(path: string): unknown {
  const target = (): void => undefined;
  return new Proxy(target, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return () => path;
      const key = String(prop);
      return makeNode(path ? `${path}.${key}` : key);
    },
    apply(_target, _thisArg, args: unknown[]) {
      const kind = eventKindFor(path);
      if (kind !== null) {
        const callback = args[0];
        if (typeof callback === 'function') {
          return subscribe(kind, callback as (event: never) => void);
        }
        return () => undefined;
      }
      const signal = args.at(-1);
      return signal instanceof AbortSignal
        ? callApi(path, args.slice(0, -1), signal)
        : callApi(path, args);
    },
  });
}

if (typeof window !== 'undefined' && window.mediadesk === undefined) {
  window.mediadesk = makeNode('') as unknown as MediadeskApi;
}

export {};
