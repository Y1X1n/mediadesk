import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  kicker?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, actions }: PageHeaderProps): ReactNode {
  return (
    <header className="md-page-head">
      <div className="md-page-head-left">
        <div className="md-page-titles">
          <h1 className="md-title">{title}</h1>
          {subtitle === undefined ? null : <div className="md-subtitle">{subtitle}</div>}
        </div>
      </div>
      {actions === undefined ? null : <div className="md-page-actions">{actions}</div>}
    </header>
  );
}
