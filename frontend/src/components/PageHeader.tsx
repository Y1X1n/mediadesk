import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  count?: number;
  kicker?: string;
}

export function PageHeader({ title, subtitle, actions, count }: PageHeaderProps): ReactNode {
  return (
    <header className="md-page-head">
      <div className="md-page-titles">
        <div className="md-headline">
          <h1 className="md-title">{title}</h1>
          {count !== undefined && (
            <span className="md-result-count tabular-nums" aria-live="polite">
              {count} 套
            </span>
          )}
        </div>
        {subtitle !== undefined && <p className="md-subtitle">{subtitle}</p>}
      </div>
      {actions !== undefined && <div className="md-page-actions">{actions}</div>}
    </header>
  );
}
