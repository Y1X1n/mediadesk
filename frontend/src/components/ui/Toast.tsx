import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';

export type ToastKind = 'info' | 'success' | 'error';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

export interface ToastApi {
  notify: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const ItemsContext = createContext<ToastItem[]>([]);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }): ReactNode {
  const [items, setItems] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = nextId;
    nextId += 1;
    setItems((current) => {
      // Fast consecutive edits should not cover the document with success messages.
      const retained = current.filter(
        (item) => item.message !== message && (item.kind === 'error' || kind === 'error'),
      );
      return [...retained, { id, kind, message }].slice(-3);
    });
    window.setTimeout(
      () => {
        setItems((current) => current.filter((item) => item.id !== id));
      },
      kind === 'success' ? 2600 : 4800,
    );
  }, []);

  const api = useMemo(() => ({ notify }), [notify]);

  return (
    <ToastContext.Provider value={api}>
      <ItemsContext.Provider value={items}>
        {children}
        <ToastRegion />
      </ItemsContext.Provider>
    </ToastContext.Provider>
  );
}

export function ToastRegion(): ReactNode {
  const items = useContext(ItemsContext);
  return (
    <div className="toast-stack" role="status" aria-live="polite" aria-relevant="additions">
      {items.map((item) => (
        <div key={item.id} className={`toast is-${item.kind}`}>
          {item.message}
        </div>
      ))}
    </div>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (api === null) {
    throw new Error('useToast 必须在 ToastProvider 内使用');
  }
  return api;
}
