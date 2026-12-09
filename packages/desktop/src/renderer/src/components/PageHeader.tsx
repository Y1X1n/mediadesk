import type { ReactNode } from 'react';
import { Icon } from './Icons';
import { useApp } from '../state/AppContext';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, actions }: PageHeaderProps): ReactNode {
  const { copilotOpen, toggleCopilot } = useApp();
  return (
    <header className="page-header">
      <div className="page-header-left">
        <div className="page-title">{title}</div>
        {subtitle === undefined ? null : <div className="page-subtitle">{subtitle}</div>}
      </div>
      <div className="page-header-actions">
        {actions}
        <button
          type="button"
          data-testid="copilot-toggle"
          className={`btn btn-ghost btn-sm copilot-toggle${copilotOpen ? ' is-active' : ''}`}
          onClick={toggleCopilot}
          title="AI 副驾 (Ctrl+L)"
        >
          <Icon name="panel-right" />
          AI 副驾
        </button>
      </div>
    </header>
  );
}
