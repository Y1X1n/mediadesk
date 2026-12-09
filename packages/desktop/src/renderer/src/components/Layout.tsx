import type { ReactNode } from 'react';
import { useState } from 'react';
import { Icon, type IconName } from './Icons';
import { useApp } from '../state/AppContext';

interface NavEntry {
  key: 'workspace' | 'studio' | 'radar' | 'media' | 'publish' | 'accounts';
  label: string;
  icon: IconName;
}

const NAV_ENTRIES: ReadonlyArray<NavEntry> = [
  { key: 'workspace', label: '工作台', icon: 'grid' },
  { key: 'studio', label: '创作室', icon: 'pen' },
  { key: 'radar', label: '选题与拆解', icon: 'radar' },
  { key: 'media', label: '剪辑与素材', icon: 'film' },
  { key: 'publish', label: '发布与复盘', icon: 'share' },
  { key: 'accounts', label: '账号与人设', icon: 'users' },
];

export function Layout({ children }: { children: ReactNode }): ReactNode {
  const { page, setPage, accounts, activeAccountId, setActiveAccountId, catalog, setCopilotOpen } =
    useApp();
  const [collapsed, setCollapsed] = useState(false);
  const anyConfigured = catalog?.providers.some((provider) => provider.configured) ?? false;

  return (
    <div className="app-shell">
      <aside className={`sidebar${collapsed ? ' is-collapsed' : ''}`} data-testid="shell-sidebar">
        <div className="sidebar-top">
          <div className="brand">
            <div className="brand-mark">
              <Icon name="spark" size={15} />
            </div>
            {collapsed ? null : <div className="brand-name">MediaDesk</div>}
          </div>
          {collapsed ? null : (
            <select
              className="account-switcher"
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
          )}
        </div>

        <nav className="sidebar-nav">
          {NAV_ENTRIES.map((entry) => (
            <button
              key={entry.key}
              type="button"
              className={`nav-item${page === entry.key ? ' is-active' : ''}`}
              data-testid={`nav-${entry.key}`}
              title={entry.label}
              onClick={() => {
                setPage(entry.key);
              }}
            >
              <span className="nav-icon">
                <Icon name={entry.icon} />
              </span>
              {collapsed ? null : <span>{entry.label}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className={`model-status${anyConfigured ? ' is-on' : ''}`}
            data-testid="model-status"
            title={anyConfigured ? '主力模型已连接，点击打开设置' : '尚未配置模型，点击打开设置'}
            onClick={() => {
              setPage('settings');
            }}
          >
            <span className={`status-dot ${anyConfigured ? 'is-on' : 'is-off'}`} />
            {collapsed ? null : <span>{anyConfigured ? '主力模型已连接' : '尚未配置模型'}</span>}
          </button>
          <button
            type="button"
            className={`nav-item${page === 'settings' ? ' is-active' : ''}`}
            data-testid="nav-settings"
            title="设置"
            onClick={() => {
              setPage('settings');
            }}
          >
            <span className="nav-icon">
              <Icon name="settings" />
            </span>
            {collapsed ? null : <span>设置</span>}
          </button>
          <button
            type="button"
            className="collapse-btn"
            data-testid="sidebar-collapse"
            onClick={() => {
              setCollapsed((value) => !value);
            }}
            title={collapsed ? '展开侧栏' : '收起侧栏'}
          >
            <Icon name={collapsed ? 'chevron-right' : 'chevron-left'} />
            {collapsed ? null : <span>收起侧栏</span>}
          </button>
          {collapsed ? (
            <button
              type="button"
              className="collapse-btn"
              onClick={() => {
                setCopilotOpen((open) => !open);
              }}
              title="AI 副驾 (Ctrl+L)"
            >
              <Icon name="panel-right" />
            </button>
          ) : null}
        </div>
      </aside>

      {children}
    </div>
  );
}
