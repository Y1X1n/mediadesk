export interface HumanActionDetail {
  platform: string;
  url: string;
  reason: string;
}

type Listener = (detail: HumanActionDetail | null) => void;

let current: HumanActionDetail | null = null;
let retryHandler: (() => void) | null = null;
const listeners = new Set<Listener>();

export function reportHumanAction(detail: HumanActionDetail): void {
  current = detail;
  for (const listener of listeners) {
    listener(detail);
  }
}

export function clearHumanAction(): void {
  current = null;
  for (const listener of listeners) {
    listener(null);
  }
}

export function subscribeHumanAction(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
  };
}

export function setHumanActionRetry(handler: (() => void) | null): void {
  retryHandler = handler;
}

export function retryHumanAction(): void {
  const handler = retryHandler;
  if (handler !== null) {
    handler();
    return;
  }
  window.location.reload();
}
