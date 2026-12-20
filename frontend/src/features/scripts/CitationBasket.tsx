import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import {
  clearBasket,
  listBasket,
  removeFromBasket,
  subscribeBasket,
  type BasketCitation,
} from './citationBasketStore';

const KIND_LABEL: Record<string, string> = {
  fact: '事实', corpus: '语料', breakdown: '拆片', mother: '母片', asset: '素材',
};

export function CitationBasketDock(): ReactNode {
  const [items, setItems] = useState<BasketCitation[]>(() => listBasket());
  const [open, setOpen] = useState(false);

  useEffect(() => subscribeBasket(setItems), []);

  return (
    <div className="v21-basket-dock" data-testid="citation-basket-dock">
      {open && (
        <div className="v21-basket-panel" data-testid="citation-basket-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h4>全局引用篮（{items.length}）</h4>
            <button type="button" className="pb-link-btn" onClick={() => clearBasket()}>清空</button>
          </div>
          {items.length === 0 ? (
            <div className="v21-empty-line">在素材库、语料库或拆片卡点「+ 加入引用篮」，写稿时可随时引用。</div>
          ) : (
            items.map((it) => (
              <div key={`${it.kind}:${it.id}`} className="v21-basket-row">
                <span style={{ minWidth: 0 }}>
                  <strong>[{KIND_LABEL[it.kind] ?? it.kind}]</strong> {it.title}
                </span>
                <button type="button" className="pb-link-btn" onClick={() => removeFromBasket(it.kind, it.id)}>移除</button>
              </div>
            ))
          )}
          <div className="pb-hint">写稿页打开「+ 引用素材/语料」或输入 @ 即可连同引用篮内容一起加入脚本。</div>
        </div>
      )}
      <button
        type="button"
        className="v21-basket-fab"
        data-testid="citation-basket-fab"
        onClick={() => setOpen((v) => !v)}
      >
        引用篮 <span className="tabular-nums">{items.length}</span>
      </button>
    </div>
  );
}
