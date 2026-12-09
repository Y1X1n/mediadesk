import type { ReactNode } from 'react';
import { useApp } from '../state/AppContext';
import { pageMeta } from '../navigation';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  kicker?: string;
  actions?: ReactNode;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function PageHeader({ title, subtitle, kicker, actions }: PageHeaderProps): ReactNode {
  const { page } = useApp();
  const meta = pageMeta(page);
  const today = new Date();
  return (
    <header className="md-page-head">
      <div className="md-page-head-left">
        <div className="cal-card" aria-hidden="true">
          <span className="cal-month">{today.getMonth() + 1}月</span>
          <span className="cal-day tabular-nums">{today.getDate()}</span>
          <span className="cal-week">{WEEKDAYS[today.getDay()]}</span>
        </div>
        <div className="md-page-titles">
          <div className="md-kicker">{kicker ?? meta.group}</div>
          <h1 className="md-title">{title}</h1>
          {subtitle === undefined ? null : <div className="md-subtitle">{subtitle}</div>}
        </div>
      </div>
      {actions === undefined ? null : <div className="md-page-actions">{actions}</div>}
    </header>
  );
}
