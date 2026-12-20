import type { ReactNode } from 'react';

export interface BarListItem {
  key?: string;
  label: string;
  value: number | null;
  hint?: string;
  onClick?: () => void;
}

interface BarListProps {
  items: BarListItem[];
  unit?: string;
  emptyText?: string;
  ariaLabel?: string;
}

function formatValue(value: number | null, unit?: string): string {
  if (value === null) return '—';
  const text = value.toLocaleString('zh-CN');
  return unit ? `${text}${unit}` : text;
}

export function BarList({ items, unit, emptyText = '暂无样本', ariaLabel }: BarListProps): ReactNode {
  if (items.length === 0) {
    return <div className="bar-list-empty muted">{emptyText}</div>;
  }
  const max = Math.max(1, ...items.map((item) => item.value ?? 0));
  return (
    <div className="bar-list" role="list" aria-label={ariaLabel}>
      {items.map((item, index) => {
        const pct = item.value === null ? 0 : Math.max(2, Math.round((item.value / max) * 100));
        const body = (
          <>
            <span className="bar-label" title={item.label}>
              {item.label}
            </span>
            <span className="bar-value tabular-nums">{formatValue(item.value, unit)}</span>
            <span className="bar-track" aria-hidden="true">
              <span className="bar-fill" style={{ width: `${pct}%` }} />
            </span>
            {item.hint ? <span className="bar-hint muted">{item.hint}</span> : null}
          </>
        );
        return item.onClick ? (
          <button
            key={item.key ?? item.label + index}
            type="button"
            role="listitem"
            className="bar-row is-clickable"
            onClick={item.onClick}
          >
            {body}
          </button>
        ) : (
          <div key={item.key ?? item.label + index} role="listitem" className="bar-row">
            {body}
          </div>
        );
      })}
    </div>
  );
}
