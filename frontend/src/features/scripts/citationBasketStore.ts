export interface BasketCitation {
  kind: 'fact' | 'corpus' | 'breakdown' | 'asset' | 'mother';
  id: string;
  title: string;
  content: string;
  meta?: Record<string, unknown>;
}

const STORAGE_KEY = 'mediadesk.citationBasket.v1';

function parse(raw: string | null): BasketCitation[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as BasketCitation[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function listBasket(): BasketCitation[] {
  try {
    return parse(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

function persist(items: BasketCitation[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('mediadesk-basket-change'));
  } catch {
    // storage unavailable in private mode: keep in-memory listeners silent
  }
}

export function addToBasket(item: BasketCitation): BasketCitation[] {
  const cur = listBasket();
  if (cur.some((x) => x.kind === item.kind && x.id === item.id)) return cur;
  const next = [...cur, item];
  persist(next);
  return next;
}

export function removeFromBasket(kind: string, id: string): BasketCitation[] {
  const next = listBasket().filter((x) => !(x.kind === kind && x.id === id));
  persist(next);
  return next;
}

export function clearBasket(): void {
  persist([]);
}

export function subscribeBasket(callback: (items: BasketCitation[]) => void): () => void {
  const handler = (): void => callback(listBasket());
  window.addEventListener('mediadesk-basket-change', handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener('mediadesk-basket-change', handler);
    window.removeEventListener('storage', handler);
  };
}
