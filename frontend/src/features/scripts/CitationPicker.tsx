import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CitationSearchDto, CitationSnapshotDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';

interface Props {
  open: boolean;
  productId: string;
  selected: CitationSnapshotDto[];
  onChange: (next: CitationSnapshotDto[]) => void;
  onClose: () => void;
}

type PickerTab = 'fact' | 'corpus' | 'breakdown' | 'asset';

const TABS: ReadonlyArray<{ id: PickerTab; label: string }> = [
  { id: 'fact', label: '@事实' },
  { id: 'corpus', label: '@语料' },
  { id: 'breakdown', label: '@拆片' },
  { id: 'asset', label: '@素材' },
];

const KIND_LABEL: Record<string, string> = {
  fact: '事实',
  corpus: '语料',
  breakdown: '拆片',
  mother: '母片',
  asset: '素材',
};

function itemKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

export function CitationPicker({ open, productId, selected, onChange, onClose }: Props): ReactNode {
  const toast = useToast();
  const [tab, setTab] = useState<PickerTab>('fact');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<CitationSearchDto | null>(null);
  const [busy, setBusy] = useState(false);

  const search = useCallback(async () => {
    if (!productId) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.citation.search({ productId, query: query.trim() }));
      setData(res);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }, [productId, query, toast]);

  useEffect(() => {
    if (!open) return;
    void search();
  }, [open, tab, search]);

  const selectedKeys = useMemo(
    () => new Set(selected.map((c) => itemKey(c.kind, c.id))),
    [selected],
  );

  const items = useMemo(() => {
    if (!data) return [];
    if (tab === 'breakdown') {
      return [...(data.groups.breakdown ?? []), ...(data.groups.mother ?? [])].map((it) => ({
        kind: (it.kind as CitationSnapshotDto['kind']) ?? 'breakdown',
        id: String(it.id ?? ''),
        title: String(it.title ?? ''),
        content: String(it.content ?? ''),
        meta: (it.meta as Record<string, unknown>) ?? {},
      }));
    }
    return (data.groups[tab] ?? []).map((it) => ({
      kind: tab as CitationSnapshotDto['kind'],
      id: String(it.id ?? ''),
      title: String(it.title ?? ''),
      content: String(it.content ?? ''),
      meta: (it.meta as Record<string, unknown>) ?? {},
    }));
  }, [data, tab]);

  if (!open) return null;

  const toggle = (item: CitationSnapshotDto): void => {
    const key = itemKey(item.kind, item.id);
    if (selectedKeys.has(key)) {
      onChange(selected.filter((c) => itemKey(c.kind, c.id) !== key));
    } else {
      onChange([...selected, { kind: item.kind, id: item.id, title: item.title, content: item.content, meta: item.meta }]);
    }
  };

  return (
    <div className="v21-modal-scrim" data-testid="citation-picker">
      <div className="v21-modal" role="dialog" aria-modal="true" aria-label="@引用素材/语料/拆片/事实">
        <div className="v21-modal-head">
          <div>
            <h3>@ 引用器 · 事实 / 语料 / 拆片 / 素材</h3>
            <p className="pb-hint" style={{ margin: '4px 0 0' }}>
              选中的内容会连同文字快照写入脚本引用；原件之后删除，已保存脚本仍完整可读。
            </p>
          </div>
          <button type="button" className="pb-close-btn" aria-label="关闭" onClick={onClose}>✕</button>
        </div>
        <div className="v21-modal-body">
          <div className="v21-picker-tabs">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`citation-tab-${t.id}`}
                className={tab === t.id ? 'is-on' : ''}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
            <input
              className="pb-search"
              style={{ marginLeft: 'auto', minWidth: 190 }}
              data-testid="citation-search-input"
              placeholder="搜索关键词后回车…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void search();
              }}
            />
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => void search()}>
              {busy ? '检索中…' : '检索'}
            </Button>
          </div>
          <div className="v21-picker-list">
            {items.length === 0 ? (
              <div className="pb-empty-val" style={{ padding: 14 }}>
                暂无可引用条目。可先在「素材库 · 语料库」入库，或让 AI 完成拆片。
              </div>
            ) : (
              items.map((it) => {
                const key = itemKey(it.kind, it.id);
                return (
                  <button
                    key={key}
                    type="button"
                    data-testid={`citation-item-${it.kind}-${it.id}`}
                    className={`v21-picker-item${selectedKeys.has(key) ? ' is-on' : ''}`}
                    onClick={() => toggle(it)}
                  >
                    <span style={{ minWidth: 0 }}>
                      <strong>[{KIND_LABEL[it.kind] ?? it.kind}] {it.title}</strong>
                      <small>{it.content}</small>
                    </span>
                    <span className="pb-badge tone-muted">{selectedKeys.has(key) ? '已选' : '＋ 引用'}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
        <div className="v21-modal-foot">
          <span className="pb-hint" style={{ marginRight: 'auto' }}>已选 {selected.length} 条引用</span>
          <Button variant="primary" size="sm" data-testid="citation-picker-done" onClick={onClose}>
            完成选择
          </Button>
        </div>
      </div>
    </div>
  );
}
