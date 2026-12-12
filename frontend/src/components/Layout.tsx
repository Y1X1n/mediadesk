import type { ReactNode } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrandMark, Icon } from './Icons';
import { PageFinder } from './PageFinder';
import { useApp } from '../state/AppContext';
import { NAV_GROUPS, SYSTEM_NAV, pageMeta, type NavEntry } from '../navigation';

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = (): void => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export function Layout({ children }: { children: ReactNode }): ReactNode {
  const { page, setPage, accounts, activeAccountId, setActiveAccountId, catalog } = useApp();
  const mobile = useMedia('(max-width: 740px)');
  const compact = useMedia('(max-width: 1050px)');
  const [pinned, setPinned] = useState<boolean | null>(null);
  const [menu, setMenu] = useState(false);
  const [finder, setFinder] = useState(false);
  const navToggle = useRef<HTMLButtonElement>(null);
  const closeMenu = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const returnFocus = useRef<(() => void) | null>(null);
  const menuOpen = mobile && menu;
  const collapsed = !mobile && !(pinned ?? !compact);
  const meta = pageMeta(page);
  const section = (
    { studio: 'workspace', works: 'selfmedia', breakdown: 'radar', wechat: 'publish' } as Record<
      string,
      string
    >
  )[page];
  useEffect(() => {
    const current = document.querySelector<HTMLElement>('.sidebar-nav [aria-current]');
    current?.scrollIntoView({ block: 'nearest' });
  }, [page, menuOpen]);
  const selected = catalog?.defaults?.chat;
  const configured =
    catalog?.providers.some(
      (provider) =>
        !provider.hidden &&
        provider.configured &&
        (selected
          ? provider.id === selected.provider
          : provider.authType === 'api_key' || provider.authType === 'oauth'),
    ) ?? false;
  const modelStatus = configured ? '模型已配置' : selected ? '检查模型设置' : '选择模型';

  useEffect(() => {
    if (!mobile) setMenu(false);
  }, [mobile]);

  useLayoutEffect(() => {
    if (menuOpen) closeMenu.current?.focus();
    else if (wasOpen.current) navToggle.current?.focus();
    wasOpen.current = menuOpen;
  }, [menuOpen]);

  const openFinder = useCallback(() => {
    // Capture before showing the native dialog: refocusing a text control alone
    // can move the caret to the beginning, even when its value is unchanged.
    const source = menuOpen ? navToggle.current : document.activeElement;
    const field = source instanceof HTMLTextAreaElement || source instanceof HTMLInputElement
      ? source : null;
    const start = field?.selectionStart;
    const end = field?.selectionEnd;
    const direction = field?.selectionDirection;
    const scroll = field && [field.scrollLeft, field.scrollTop];
    returnFocus.current = () => {
      if (!(source instanceof HTMLElement) || source === document.body || !source.isConnected ||
          source.closest('[inert]')) {
        navToggle.current?.focus({ preventScroll: true });
        return;
      }
      source.focus({ preventScroll: true });
      if (field && start != null && end != null && scroll) {
        field.setSelectionRange(start, end, direction ?? undefined);
        field.scrollTo(scroll[0], scroll[1]);
      }
    };
    setMenu(false);
    setFinder(true);
  }, [menuOpen]);

  const closeFinder = (destination?: NavEntry['key']): void => {
    const restore = returnFocus.current;
    returnFocus.current = null;
    const moving = destination !== undefined && destination !== page;
    setFinder(false);
    if (moving) setPage(destination);
    requestAnimationFrame(() => {
      if (document.querySelector('dialog[open], .prompter-overlay')) return;
      if (!moving) restore?.();
      // The destination may already have restored a more specific focus target.
      else if (!document.querySelector('#workspace-main .main-body :focus'))
        document.getElementById('workspace-main')?.focus({ preventScroll: true });
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (
        event.isComposing || event.keyCode === 229 ||
        event.defaultPrevented ||
        document.querySelector('dialog[open], .prompter-overlay')
      )
        return;
      if (menuOpen && event.key === 'Tab') {
        const first = closeMenu.current;
        const last = document.querySelector<HTMLButtonElement>('.sidebar-footer button:last-child');
        if (first && last && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
      if (menuOpen && event.key === 'Escape') {
        event.preventDefault();
        setMenu(false);
      }
      if (event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!event.repeat) openFinder();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, openFinder]);

  const navItem = (entry: NavEntry): ReactNode => (
    <button
      key={entry.key}
      type="button"
      className="nav-item"
      data-testid={'nav-' + entry.key}
      aria-label={entry.label}
      aria-current={page === entry.key ? 'page' : section === entry.key ? 'location' : undefined}
      title={entry.key === 'media' ? 'ChatCut · 剪辑与素材' : entry.label}
      onClick={() => {
        setPage(entry.key);
        setMenu(false);
      }}
    >
      <Icon name={entry.icon} size={18} />
      {!collapsed && <span className="nav-label">{entry.label}</span>}
      {!collapsed && entry.key === 'media' && <span className="nav-feature">ChatCut</span>}
    </button>
  );

  const navLabel = mobile ? '打开导航' : collapsed ? '展开侧栏' : '收起侧栏';
  return (
    <div className="app-shell">
      <button
        className="skip-to-page"
        type="button"
        onClick={() => document.getElementById('workspace-main')?.focus()}
        inert={menuOpen}
      >
        跳至主要内容
      </button>
      {menuOpen && (
        <div className="shell-scrim" aria-hidden="true" onClick={() => setMenu(false)} />
      )}
      <aside
        id="workspace-navigation"
        className={`sidebar${collapsed ? ' is-collapsed' : ''}${menuOpen ? ' is-open' : ''}`}
        data-testid="shell-sidebar"
        inert={mobile && !menuOpen}
        role={menuOpen ? 'dialog' : undefined}
        aria-modal={menuOpen || undefined}
        aria-label="工作台导航"
      >
        <div className="brand">
          <BrandMark />
          {!collapsed && <span className="brand-name">MediaDesk</span>}
          {mobile && (
            <button
              type="button"
              className="icon-btn"
              aria-label="关闭导航"
              ref={closeMenu}
              onClick={() => setMenu(false)}
            >
              <Icon name="x" size={19} />
            </button>
          )}
        </div>
        <button
          type="button"
          className="page-finder-trigger"
          title="跳转页面 (Ctrl+K)"
          aria-label="跳转页面"
          aria-keyshortcuts="Control+k Meta+k"
          aria-haspopup="dialog"
          onClick={openFinder}
        >
          <Icon name="search" size={17} />
          {!collapsed && (
            <>
              <span>跳转页面</span>
              <kbd>Ctrl K</kbd>
            </>
          )}
        </button>
        <nav className="sidebar-nav" aria-label="工作空间">
          {NAV_GROUPS.map((group) => (
            <div key={group.key} className="nav-group" role="group" aria-label={group.label}>
              {!collapsed && <div className="nav-group-title">{group.label}</div>}
              {group.entries.map(navItem)}
            </div>
          ))}
          <div className="sidebar-footer" role="group" aria-label="账号与设置">
            {SYSTEM_NAV.entries.map(navItem)}
          </div>
        </nav>
      </aside>
      <main className="main-column" id="workspace-main" tabIndex={-1} inert={menuOpen}>
        <header className="md-topbar">
          <button
            type="button"
            className="icon-btn"
            title={navLabel}
            aria-label={navLabel}
            aria-controls="workspace-navigation"
            aria-expanded={mobile ? menuOpen : !collapsed}
            ref={navToggle}
            data-testid="sidebar-toggle"
            onClick={() => (mobile ? setMenu(true) : setPinned(collapsed))}
          >
            <Icon name={mobile ? 'menu' : 'panel-left'} size={19} />
          </button>
          <div className="md-breadcrumb" data-testid="shell-breadcrumb">
            <span>{meta.group}</span>
            <Icon name="chevron-right" size={13} />
            <span className="crumb-now">{meta.label}</span>
          </div>
          <div className="md-topbar-right">
            <select
              className="account-switcher"
              data-testid="account-switcher"
              value={activeAccountId}
              onChange={(event) => setActiveAccountId(event.target.value)}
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
              className="model-capsule"
              data-testid="model-status"
              aria-label={modelStatus + '，打开设置'}
              title={modelStatus + '，点击打开设置'}
              onClick={() => setPage('settings')}
            >
              <span className={`status-dot ${configured ? 'is-on' : 'is-off'}`} />
              <span>{modelStatus}</span>
            </button>
          </div>
        </header>
        <div className="main-body">{children}</div>
      </main>
      {finder && <PageFinder onClose={closeFinder} />}
    </div>
  );
}
