import { ResearchBar } from '../features/editorial/ResearchBar';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useApp, type PageKey } from '../state/AppContext';
import { pages, useDesk, type Page } from '../features/editorial/shared';
import { pageMeta, NAV_PAGES } from '../navigation';
import { CitationBasketDock } from '../features/scripts/CitationBasket';
import { PageFinder, type FinderKey } from './PageFinder';
import { Glyph } from '../features/editorial/Symbol';
import './workspace.css';
import './operations.css';
import './surfaces.css';
import '../features/collection/collection.css';

const groups: Partial<Record<PageKey, Page>> = {
  creators: 'intel', discover: 'intel', news: 'intel', research: 'intel', radar: 'intel',
  home: 'intel', breakdown: 'intel', sourcing: 'intel', tasks: 'flows', assets: 'works',
  accounts: 'options', settings: 'options', system: 'options', sources: 'options',
  topics: 'topics', inbox: 'topics', workspace: 'editor', studio: 'editor', shortcopy: 'editor',
};

export function activeSection(tool: PageKey, page: Page) {
  if (tool === 'desk') return page;
  if (tool === 'selfmedia' || tool === 'works' || tool === 'accounts') return 'selfmedia';
  if (tool === 'home' || tool === 'creators') return tool;
  if (tool === 'sources' || tool === 'tasks') return 'sources';
  return groups[tool] ?? page;
}

export function deskLink() {
  const [view, query] = location.hash.slice(1).split('?');
  if (!Object.hasOwn(pages, view)) return;
  const params = new URLSearchParams(query);
  const tool = NAV_PAGES.find(p => p.key === params.get('tool'))?.key ?? 'desk';
  return { view: view as Page, track: params.get('track') || '', tool };
}

function route(view: Page, track: string, tool: PageKey) {
  const query = new URLSearchParams();
  if (track) query.set('track', track);
  if (tool !== 'desk') query.set('tool',tool);
  return '#' + view + (query.size ? '?' + query : '');
}

export function useWorkspaceRoute(page: Page, track: string, ready: boolean) {
  const { page: tool } = useApp();
  const prev = useRef(tool);
  useLayoutEffect(() => {
    if (!ready) return;
    const from = prev.current;
    prev.current = tool;
    if (tool === 'desk' && from === 'desk') return;
    const url = route(page, track, tool);
    if (location.hash === url) return;
    if (from === 'desk' && tool !== 'desk') {
      history.replaceState(history.state, '', route(page,track,'desk'));
      history.pushState(null,'',url);
    } else {
      history.replaceState(history.state,'',url);
    }
  }, [page, track, tool, ready]);
}

export function WorkspaceFinder({ open, close }: { open: boolean; close: () => void }) {
  const { setPage } = useApp();
  const { go } = useDesk();
  const choose = (key?: FinderKey) => {
    close();
    if (!key) return;
    if (key === 'desk') go('today');
    else if (key.startsWith('desk-')) go(key.slice(5) as Page);
    else setPage(key as PageKey);
    requestAnimationFrame(() => {
      if (!document.querySelector('dialog[open], #workspace-main :focus'))
        document.getElementById('workspace-main')?.focus({preventScroll:true});
    });
  };
  return open ? <PageFinder onClose={choose} /> : null;
}

export function useWorkspaceControls(menu: boolean, setMenu: (value: boolean) => void) {
  const {page} = useApp();
  const [finder, show] = useState(false);
  const [dark, theme] = useState(() => {
    try { return localStorage.getItem('mediadesk.theme') === 'amber-dark'; }
    catch { return false; }
  });
  useLayoutEffect(() => {
    const key = dark ? 'amber-dark' : 'amber-light';
    document.documentElement.dataset.theme = document.body.dataset.theme = key;
    try { localStorage.setItem('mediadesk.theme', key); } catch { /* optional */ }
  }, [dark]);
  useEffect(() => {
    setMenu(false);
    document.querySelector<HTMLDetailsElement>('.settings-slot details')?.removeAttribute('open');
  }, [page, setMenu]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open], .prompter-overlay')) return;
      if (menu && event.key === 'Escape') setMenu(false);
      if (event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!event.repeat) { setMenu(false); show(true); }
      }
    };
    const screen = matchMedia('(max-width:740px)');
    const reset = () => setMenu(false);
    screen.addEventListener('change',reset);
    window.addEventListener('keydown',shortcut);
    return () => {
      screen.removeEventListener('change',reset);
      window.removeEventListener('keydown',shortcut);
    };
  }, [menu,setMenu]);
  return { finder, show, dark, theme };
}

export function ToolTitle() {
  const {page:tool} = useApp();
  const {page, go} = useDesk();
  if (tool === 'desk') return <><span>工作区</span><Glyph name="right" size={13}/><b>{pages[page]}</b></>;
  return <>
    <button className="tool-back" aria-label={'返回' + pages[page]} onClick={() => go(page)}>
      <Glyph name="left" size={15}/>{pages[page]}
    </button>
    <Glyph name="right" size={13}/><b>{pageMeta(tool).label}</b>
  </>;
}

export function ToolContent({children}: {children: ReactNode}) {
  const { page, accounts, activeAccountId, setActiveAccountId } = useApp();
  const hasAccount = ['home','workspace','studio','shortcopy','playbook','assets','publish','cards','wechat','accounts'].includes(page);
  const basket = ['scripts','assets','sourcing','playbook','workspace','studio','shortcopy'].includes(page);
  return <section className="workspace-tool" data-tool={page} aria-label={pageMeta(page).label}>
    {(hasAccount && accounts.length > 0 || basket) && <div className="tool-filters">
      {basket && <CitationBasketDock />}
      {hasAccount && accounts.length > 0 && <select className="account-switcher" data-testid="account-switcher"
        value={activeAccountId} aria-label="账号快速切换" onChange={e => setActiveAccountId(e.target.value)}>
        <option value="all">全部账号</option>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>}
    </div>}
    {['home','sources','tasks','selfmedia','creators','works','news','discover','research'].includes(page) &&
      <ResearchBar active={page} />}
    <div className="main-body">{children}</div>
  </section>;
}
