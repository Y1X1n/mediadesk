import type { ReactNode } from 'react';
import { useState } from 'react';
import { Icon } from './Icons';
import { useApp } from '../state/AppContext';
import { NAV_GROUPS, breadcrumb } from '../navigation';

export function Layout({
  children,
  copilot,
}: {
  children: ReactNode;
  copilot?: ReactNode;
}): ReactNode {
  const {
    page,
    setPage,
    accounts,
    activeAccountId,
    setActiveAccountId,
    catalog,
    copilotOpen,
    toggleCopilot,
  } = useApp();
  const [collapsed, setCollapsed] = useState(false);
  const anyConfigured = catalog?.providers.some((provider) => provider.configured) ?? false;
  const crumb = breadcrumb(page);
  const groupLabel = crumb.split(' / ')[1] ?? '工作空间';
  const pageLabel = crumb.split(' / ')[2] ?? page;

  return (
    <div className="app-shell">
      <aside className={`sidebar${collapsed ? ' is-collapsed' : ''}`} data-testid="shell-sidebar">
        <div className="sidebar-top">
          <div className="brand">
            <div className="brand-mark">
              <Icon name="spark" size={15} />
            </div>
            {collapsed ? null : (
              <div className="brand-text">
                <div className="brand-name">MediaDesk</div>
                <div className="brand-sub">发现 · 拆解 · 创作</div>
              </div>
            )}
            <button
              type="button"
              className="collapse-icon"
              title={collapsed ? '展开侧栏' : '收起侧栏'}
              onClick={() => setCollapsed((value) => !value)}
            >
              <Icon name={collapsed ? 'chevron-right' : 'chevron-left'} size={14} />
            </button>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div key={group.key} className="nav-group">
              {collapsed ? (
                <div className="nav-group-line" />
              ) : (
                <div className="nav-group-title">{group.label}</div>
              )}
              {group.entries.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  className={`nav-item${page === entry.key ? ' is-active' : ''}`}
                  data-testid={`nav-${entry.key}`}
                  title={entry.label}
                  onClick={() => setPage(entry.key)}
                >
                  <span className="nav-icon">
                    <Icon name={entry.icon} />
                  </span>
                  {collapsed ? null : <span className="nav-label">{entry.label}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className={`nav-item${page === 'accounts' ? ' is-active' : ''}`}
            data-testid="nav-accounts"
            title="账号与人设"
            onClick={() => setPage('accounts')}
          >
            <span className="nav-icon">
              <Icon name="users" />
            </span>
            {collapsed ? null : <span className="nav-label">账号与人设</span>}
          </button>
          <button
            type="button"
            className={`nav-item${page === 'settings' ? ' is-active' : ''}`}
            data-testid="nav-settings"
            title="设置"
            onClick={() => setPage('settings')}
          >
            <span className="nav-icon">
              <Icon name="settings" />
            </span>
            {collapsed ? null : <span className="nav-label">设置</span>}
          </button>
        </div>
      </aside>

      <main className="main-column">
        <header className="md-topbar">
          <div className="md-breadcrumb" data-testid="shell-breadcrumb">
            <span className="crumb-dim">工作空间</span>
            <span className="crumb-sep">/</span>
            <span className="crumb-dim">{groupLabel}</span>
            <span className="crumb-sep">/</span>
            <span className="crumb-now">{pageLabel}</span>
          </div>
          <div className="md-topbar-right">
            <select
              className="account-switcher topbar-account"
              data-testid="account-switcher"
              value={activeAccountId}
              onChange={(event) => {
                const value = event.target.value;
                setActiveAccountId(value === 'all' ? 'all' : value);
              }}
              aria-label="账号快速切换"
            >
              <option value="all">全部账号</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`model-capsule${anyConfigured ? ' is-on' : ''}`}
              data-testid="model-status"
              title={anyConfigured ? '模型已连接，点击打开设置' : '尚未配置模型，点击打开设置'}
              onClick={() => setPage('settings')}
            >
              <span className={`status-dot ${anyConfigured ? 'is-on' : 'is-off'}`} />
              {anyConfigured ? '模型已连接' : '未配置模型'}
            </button>
            <button
              type="button"
              data-testid="copilot-toggle"
              className={`btn btn-ghost btn-sm copilot-toggle${copilotOpen ? ' is-active' : ''}`}
              onClick={toggleCopilot}
              title="AI 副驾 (Ctrl+L)"
            >
              <Icon name="panel-right" size={14} />
              AI 副驾 (Ctrl+L)
            </button>
          </div>
        </header>
        <div className="main-body">{children}</div>
      </main>
      {copilot ?? null}
    </div>
  );
}
