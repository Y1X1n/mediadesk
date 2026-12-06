import type { ReactNode } from 'react';
import { routeGroup, routeTitle, type ShellRoute } from './routes';

interface TopbarProps {
  route: ShellRoute;
  workspace: string;
  version: string;
  fixture: boolean;
  onRefresh(): void;
  actions?: ReactNode;
}

/** 顶栏：面包屑（工作空间 / 分组 / 当前页）+ 离线徽标 + 刷新。 */
export function Topbar({ route, workspace, version, fixture, onRefresh, actions }: TopbarProps) {
  return (
    <header className="shell-topbar" data-testid="topbar">
      <nav className="shell-breadcrumb" aria-label="面包屑">
        <span className="crumb-workspace">工作空间</span>
        <span className="crumb-sep" aria-hidden="true">
          /
        </span>
        <span className="crumb-group" data-testid="breadcrumb-group">
          {routeGroup(route)}
        </span>
        <span className="crumb-sep" aria-hidden="true">
          /
        </span>
        <span className="crumb-current" data-testid="breadcrumb-current" aria-current="page">
          {routeTitle(route)}
        </span>
      </nav>
      <span className="shell-workspace-name" title={workspace}>
        <code>{workspace}</code>
        <span className="version">v{version}</span>
      </span>
      {fixture && (
        <span className="fixture-badge" data-testid="fixture-badge">
          验收夹具，非真实业务数据
        </span>
      )}
      <span className="offline-badge" data-testid="offline-badge">
        离线
      </span>
      <div className="shell-topbar-actions">
        {actions}
        <button type="button" className="secondary-button" data-testid="refresh-button" onClick={onRefresh}>
          刷新 <kbd>Ctrl+R</kbd>
        </button>
      </div>
    </header>
  );
}
