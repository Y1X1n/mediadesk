import type { ReactNode } from 'react';
import { Content } from './Content';
import { PageHeader } from './PageHeader';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import type { ShellRoute } from './routes';

interface AppShellProps {
  route: ShellRoute;
  collapsed: boolean;
  workspace: string;
  fixture: boolean;
  context?: string;
  onNavigate(route: ShellRoute): void;
  onToggleCollapsed(): void;
  onRefresh(): void;
  topbarActions?: ReactNode;
  children: ReactNode;
}

/** 三区外壳：Sidebar + Topbar + (PageHeader + Content)。 */
export function AppShell({
  route,
  collapsed,
  workspace,
  fixture,
  context,
  onNavigate,
  onToggleCollapsed,
  onRefresh,
  topbarActions,
  children,
}: AppShellProps) {
  return (
    <div className={`shell${collapsed ? ' sidebar-collapsed' : ''}`} data-testid="app-shell">
      <Sidebar route={route} collapsed={collapsed} onNavigate={onNavigate} onToggleCollapsed={onToggleCollapsed} />
      <div className="shell-main">
        <Topbar route={route} workspace={workspace} fixture={fixture} onRefresh={onRefresh} actions={topbarActions} />
        <Content>
          <PageHeader route={route} {...(context === undefined ? {} : { context })} />
          {children}
        </Content>
      </div>
    </div>
  );
}
