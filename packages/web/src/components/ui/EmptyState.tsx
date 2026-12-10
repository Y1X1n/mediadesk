import type { ReactNode } from 'react';
import { Icon, type IconName } from '../Icons';

interface EmptyStateProps {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
  testId?: string;
}

export function EmptyState({ icon = 'file', title, description, action, testId }: EmptyStateProps) {
  return (
    <div className="empty-state" data-testid={testId}>
      <div className="empty-state-icon">
        <Icon name={icon} size={20} />
      </div>
      <div className="empty-state-title">{title}</div>
      {description === undefined ? null : <div className="empty-state-desc">{description}</div>}
      {action}
    </div>
  );
}
