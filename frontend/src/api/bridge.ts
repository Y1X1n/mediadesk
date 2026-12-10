// Go 版桥接垫片：为 renderer 提供 window.mediadesk 的同形接口，
// 内部全部转发到本机 Go 服务的 POST /api/call {method, args}，
// 返回与旧 IPC 相同的 IpcResult 信封 {ok, data|error}。
// 事件订阅类方法（onXxx）在 M1 直接返回空取消函数，流式事件后续里程碑接入。

import type { MediadeskApi } from '../shared/types';

declare global {
  interface Window {
    mediadesk: MediadeskApi;
  }
}

async function callApi(method: string, args: unknown[]): Promise<unknown> {
  const resp = await fetch('/api/call', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, args }),
  });
  return resp.json();
}

function isEventSubscribe(path: string): boolean {
  const last = path.split('.').pop() ?? '';
  return /^on[A-Z]/.test(last);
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
      if (isEventSubscribe(path)) return () => undefined;
      return callApi(path, args);
    },
  });
}

if (typeof window !== 'undefined' && window.mediadesk === undefined) {
  window.mediadesk = makeNode('') as unknown as MediadeskApi;
}

export {};
