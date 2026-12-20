import type { ReactNode } from 'react';
import { Icon } from '../Icons';
import type { IconName } from '../Icons';
import { Sparkline } from '../charts/Sparkline';

export interface StatTileProps {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: IconName;
  tone?: 'default' | 'accent' | 'ok' | 'warn' | 'danger';
  spark?: Array<number | null>;
  active?: boolean;
  onClick?: () => void;
}

export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = 'default',
  spark,
  active,
  onClick,
}: StatTileProps): ReactNode {
  const className =
    'stat-tile' +
    (tone !== 'default' ? ' is-' + tone : '') +
    (active ? ' is-active' : '');
  const body = (
    <>
      <span className="stat-tile-head">
        {icon ? (
          <span className="stat-tile-icon" aria-hidden="true">
            <Icon name={icon} size={15} />
          </span>
        ) : null}
        <span className="stat-tile-label">{label}</span>
      </span>
      <span className="stat-tile-body">
        <strong className="stat-tile-value tabular-nums">{value}</strong>
        {spark && spark.length >= 2 ? <Sparkline values={spark} title={label + ' 趋势'} /> : null}
      </span>
      {hint ? <span className="stat-tile-hint">{hint}</span> : null}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={className} onClick={onClick}>
        {body}
      </button>
    );
  }
  return <div className={className}>{body}</div>;
}
