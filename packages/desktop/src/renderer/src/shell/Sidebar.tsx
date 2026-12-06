import { SHELL_NAV, type ShellRoute } from './routes';

interface SidebarProps {
  route: ShellRoute;
  collapsed: boolean;
  onNavigate(route: ShellRoute): void;
  onToggleCollapsed(): void;
}

/**
 * 左侧分组导航：数据中心 / 拆解中心 / 文案中心 / 发布中心。
 * 当前项高亮 + aria-current；折叠态仅保留图标位与提示。
 */
export function Sidebar({ route, collapsed, onNavigate, onToggleCollapsed }: SidebarProps) {
  return (
    <aside
      className={`shell-sidebar${collapsed ? ' collapsed' : ''}`}
      data-testid="shell-sidebar"
      aria-label="主导航"
    >
      <div className="shell-sidebar-brand">
        <span className="shell-logo" aria-hidden="true">
          M
        </span>
        {!collapsed && (
          <span className="shell-brand-text">
            <strong>媒体编导台</strong>
            <small>编导工作流</small>
          </span>
        )}
      </div>

      <nav className="shell-nav" aria-label="分组导航">
        {SHELL_NAV.map((group) => (
          <div className="shell-nav-group" key={group.label} data-testid={`nav-group-${group.label}`}>
            {!collapsed && <div className="shell-nav-group-label">{group.label}</div>}
            <ul>
              {group.items.map((item) => {
                const active = item.route === route;
                return (
                  <li key={item.route}>
                    <button
                      type="button"
                      className={`shell-nav-item${active ? ' active' : ''}`}
                      data-testid={item.testId}
                      data-route={item.route}
                      aria-current={active ? 'page' : undefined}
                      aria-label={item.label}
                      title={collapsed ? item.label : undefined}
                      onClick={() => onNavigate(item.route)}
                    >
                      <span className="shell-nav-dot" aria-hidden="true" />
                      {!collapsed && <span className="shell-nav-label">{item.label}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <button
        type="button"
        className="shell-sidebar-toggle"
        data-testid="sidebar-toggle"
        aria-expanded={!collapsed}
        onClick={onToggleCollapsed}
      >
        {collapsed ? '展开导航' : '收起导航'}
      </button>
    </aside>
  );
}
