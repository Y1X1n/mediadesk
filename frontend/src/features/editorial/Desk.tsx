import { activeSection, deskLink, ToolContent, ToolTitle, useWorkspaceControls, useWorkspaceRoute, WorkspaceFinder } from '../../components/Layout';
import { type ReactNode, useState, useEffect, useRef, useCallback } from 'react';
import { Icon } from '../../components/Icons';
import { pageMeta } from '../../navigation';
import { useApp } from '../../state/AppContext';
import { useToast } from '../../components/ui/Toast';
import { unwrap, errorMessage } from '../../lib/api';
import type { Desk as Snapshot, Result, Command, Run, Source } from '../../shared/contracts/editorial';
import {
  WorkspaceContext,
  pages,
  operations,
  api,
  type Page,
  type Pop,
  type Workspace,
  Modal,
  Btn,
  date,
} from './shared';
import { Glyph, type SymbolName } from './Symbol';
import { ProfileForm, Library, Options, SourceDetails } from './Library';
import { Intelligence } from './Intelligence';
import { exampleDialog } from './WorkedCase';
import { Topics, ScriptLibrary } from './Topics';
import { Launch, Flows, Log } from './Flows';
import { Editor } from './Editor';
import './base.css';
import './paper.css';
import './writing.css';
import './desk.css';
import './compact.css';
import './direction.css';
import './intelligence.css';

const icons: Record<Page, SymbolName> = {
  today: 'sun',
  topics: 'pin',
  editor: 'edit',
  scripts: 'file',
  intel: 'radar',
  works: 'star',
  methods: 'book',
  profile: 'folder',
  flows: 'workflow',
  options: 'settings',
};
export default function EditorialDesk({ children }: {children: ReactNode}) {
  const { page: tool, setPage, refreshProjects, setActiveProjectId } = useApp();
  const toast = useToast();
  const [desk, setDesk] = useState<Snapshot>();
  const [page, setView] = useState<Page>(() => {
    return deskLink()?.view ?? (['#knowledge', '#case', '#readings'].includes(window.location.hash)
      ? 'methods' : 'today');
  });
  const [intelVisit,visitIntel] = useState(0);
  const [intelTab,setIntelTab] = useState('accounts');
  const [picks,setPicks] = useState<string[]>([]);
  const [project, setProject] = useState('');
  const [methodId,setMethodId]=useState('');
  const [runId, setRunId] = useState('');
  const [topic, setTopic] = useState('');
  const [pop, setPop] = useState<Pop>(null);
  const openExample = useRef(window.location.hash === '#case');
  const [pendingTrack, setPendingTrack] = useState(false);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const controls = useWorkspaceControls(menu,setMenu);
  const active = activeSection(tool,page);
  const inTool = tool !== 'desk';
  useWorkspaceRoute(page,desk?.track?.profile.id || '',!!desk);
  const [error, setError] = useState('');
  const current = useRef(''),
    seq = useRef(0),
    pending = useRef(false);
  const leases = useRef(new Map<string, string>());
  const reload = useCallback(async (key = current.current) => {
    const n = ++seq.current;
    try {
      const d = await unwrap(api.editorial.view({ trackId: key }));
      if (n !== seq.current) return;
      if (current.current !== (d.track?.profile.id || '')) {
        setPicks([]);
        setIntelTab('accounts');
        if (current.current) setPop(null);
      }
      current.current = d.track?.profile.id || '';
      setDesk(d);
      if (openExample.current) {
        openExample.current=false;
        setPop(exampleDialog(d.catalog));
      }
      setError('');
    } catch (e) {
      if (n === seq.current) setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    const initial = deskLink();
    if (initial?.tool) setPage(initial.tool);
    void reload(initial?.track || '');
    const openLink = async () => {
      const target = deskLink();
      if (!target || pending.current) return;
      const sameTrack = !target.track || target.track === current.current;
      setPage(target.tool);
      await reload(target.track || current.current);
      if (target.track && target.track !== current.current) return;
      setMenu(false);
      setPop(null);
      if (!sameTrack) {
        setProject('');
        setTopic('');
        setRunId('');
      }
      setView(target.view);
    };
    window.addEventListener('hashchange', openLink);
    let timer: number;
    const off = api.workflow.onChange((e) => {
      if (e.trackId === current.current && !pending.current) {
        clearTimeout(timer);
        timer = window.setTimeout(() => void reload(), 120);
      }
    });
    const refresh = () => {
      if (!pending.current) void reload();
    };
    window.addEventListener('focus', refresh);
    const poll = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 30000);
    return () => {
      off();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('hashchange', openLink);
      clearTimeout(timer);
      clearInterval(poll);
    };
  }, [reload,setPage]);
  const t = desk?.track;
  const collecting = desk?.collection?.running;
  useEffect(() => {
    if (!collecting || !t?.profile.id) return;
    let stopped = false;
    const poll = async () => {
      if (!pending.current && !document.hidden) await reload();
      if (!stopped) timer = window.setTimeout(poll,2000);
    };
    let timer = window.setTimeout(poll,1500);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [collecting, t?.profile.id, reload]);
  const go: Workspace['go'] = (p, k) => {
    setMenu(false);
    setPop(null);
    if (inTool) {
      setPage('desk');
      void reload();
      if (p === page && !k) return;
    }
    setView(p);
    if (p==='methods') setMethodId(k||'');
    if (p === 'flows') setRunId(k || '');
    if (p === 'editor') {
      const key = k || project || t?.runs.find((r) => r.projectId)?.projectId || '';
      setProject(key);
      setActiveProjectId(key || null);
    }
    if (k && (p === 'today' || p === 'topics')) setTopic(k);
  };
  const switchTo = async (k: string) => {
    await reload(k);
    if (k !== current.current) return;
    if (inTool && ['sources','home','creators','selfmedia','tasks','accounts'].includes(tool)) {
      setPop(null);
      setMenu(false);
      setTopic('');
      setRunId('');
      setProject('');
      setView('intel');
      return;
    }
    const view = active === 'intel' ? 'intel' : 'today';
    history.replaceState(history.state, '', '#' + view + '?track=' + encodeURIComponent(k));
    setProject('');
    setTopic('');
    setRunId('');
    go(view);
  };
  const perform = async (action: () => Promise<Result>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const v = await action();
      await reload(v.trackId);
      if (v.projectId) await refreshProjects();
      return v;
    } catch (e) {
      setError(errorMessage(e));
      toast.notify(errorMessage(e), 'error');
      await reload();
      return;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const act: Workspace['act'] = async (op, input) => {
    if (!t && op !== 'profile') {
      setPendingTrack(true);
      return;
    }
    return perform(() =>
      unwrap(
        operations[op]({
          trackId: t?.profile.id,
          revision: t?.revision || 0,
          requestId: crypto.randomUUID(),
          ...input,
        }),
      ),
    );
  };
  const submit: Workspace['submit'] = (r, output) =>
    perform(async () => {
      const common = {
        trackId: t?.profile.id,
        runId: r.id,
        stepId: r.stepId,
        revision: r.revision,
        executor: 'human',
      };
      let leaseId = leases.current.get(r.id);
      if (r.state === 'queued') {
        const c = await unwrap(api.workflow.claim({ ...common, requestId: crypto.randomUUID() }));
        leaseId = c.leaseId!;
        leases.current.set(r.id, leaseId);
        common.revision = c.revision;
      }
      if (!leaseId) throw Error('请先在本窗口接手');
      const result = await unwrap(
        api.workflow.submit({ ...common, leaseId, requestId: crypto.randomUUID(), output }),
      );
      leases.current.delete(r.id);
      return result;
    });
  const showRun = (r: Run) => setPop({ title: r.flow.name, node: <Log runId={r.id} /> });
  const launch = (p: Command) =>
    setPop({
      title: desk?.flows.find((f) => f.id === p.flowId)?.name || '选择编导方式',
      node: <Launch input={p} />,
    });
  const read = (m: Source) => setPop({ title: m.title, node: <SourceDetails item={m} /> });
  if (!desk)
    return (
      <div className="desk-frame"><div className="pine">
        <div className="blank">
          {error || '正在打开工作区…'}
          {error && <button onClick={() => void reload('')}>重新打开</button>}
        </div>
      </div></div>
    );
  const evidence = new Map<string,Source>();
  for (const row of desk.sources) {
    const key=row.id.replace(/^popular:/,'');
    if (!evidence.has(key) || row.kind==='popular') evidence.set(key,row);
  }
  const ctx: Workspace = {
    intelTab,setIntelTab: key=>{
      if (inTool) visitIntel(value=>value+1);
      setIntelTab(key);
    },evidence,picks,
    togglePick: key => setPicks(prev => prev.includes(key) ? prev.filter(id=>id!==key) : [...prev,key]),
    clearPicks: () => setPicks([]),
    desk,
    t: desk.track,
    page,
    go,
    project,
    runId,
    methodId,
    topic,
    setTopic,
    setPop,
    reload,
    act,
    submit,
    showRun,
    launch,
    read,
    busy,
  };
  const report = t?.runs.find((r) => r.flow.id === 'A' && r.state !== 'cancelled' && r.outputs.topics);
  const nav = (k: Page) => (
    <button
      key={k}
      type="button"
      className={'nav ' + (active === k ? 'on' : '')}
      aria-current={active === k ? 'page' : undefined}
      title={pages[k]}
      data-testid={'desk-' + k}
      onClick={() => go(k)}
    >
      <Glyph name={icons[k]} />
      <span>{pages[k]}</span>
      {k==='methods'&&!!t?.methods.some(m=>m.review==='pending')&&<b>{t.methods.filter(m=>m.review==='pending').length}</b>}
      {k === 'today' && !!report?.outputs.topics.topics?.length && (
        <b>{report.outputs.topics.topics.length}</b>
      )}
    </button>
  );
  const panel = (key: 'home' | 'sources' | 'creators' | 'selfmedia') => {
    const item = pageMeta(key);
    return <button type="button" className={'nav' + (active === key ? ' on' : '')}
      data-testid={'nav-' + key} aria-current={active === key ? 'page' : undefined}
      title={item.label} aria-label={item.label} onClick={() => { setMenu(false); setPage(key); }}>
      <Icon name={({home:'chart',sources:'pulse',creators:'users',selfmedia:'profile'} as const)[key]} size={19} />
      <span>{item.label}</span>
      {key === 'sources' && desk.collection?.running && <b className="capture-dot" aria-label="采集中" />}
    </button>;
  };
  const chooseTrack = () =>
    setPop({
      title: '选择赛道',
      node: (
        <div className="stack">
          {desk.tracks.map((v) => (
            <Btn key={v.id} onClick={() => void switchTo(v.id)}>
              {v.name}
            </Btn>
          ))}
          <Btn icon="plus" onClick={() => setPop({ title: '新建赛道', node: <ProfileForm fresh /> })}>
            新建赛道
          </Btn>
        </div>
      ),
    });
  const finder = () => { setMenu(false); controls.show(true); };
  return (
    <WorkspaceContext.Provider value={ctx}>
      <div className="desk-frame">
        <div className={'pine ' + (menu ? 'menu-open' : '')}>
        {menu && <button className="veil" aria-label="收起菜单" onClick={() => setMenu(false)} />}
        <aside aria-label="工作台导航" data-testid="workspace-nav">
          <button className="brand" onClick={() => go('today')}>
            <svg width="30" height="30" viewBox="0 0 30 30">
              <path d="M1 25V8L9 3V20Z M11 25V8L19 3V20Z M21 25V8L29 3V20Z" fill="currentColor" />
            </svg>
            <span>MediaDesk</span>
          </button>
          <button className="team" title="切换赛道" onClick={chooseTrack}>
            <div className="symbol">
              <Glyph name="photo" />
            </div>
            <span>
              {t?.profile.name || '未设置赛道'}
              <small>{t?.profile.business || '可随时设置'}</small>
            </span>
            <Glyph name="down" size={16} />
          </button>
          <div className="label">工作区</div>
          {nav('today')}
          {nav('topics')}
          {nav('editor')}
          {nav('scripts')}
          <div className="label">数据与账号</div>
          {panel('home')}
          {panel('sources')}
          {panel('selfmedia')}
          {panel('creators')}
          {nav('intel')}
          <div className="label">资料与方法</div>
          {nav('works')}
          {nav('methods')}
          {nav('profile')}
          <div className="stretch" />
          {nav('flows')}
          <button type="button" title="全部工具" aria-label="全部工具" className="nav" onClick={finder}>
            <Glyph name="grid" /><span>全部工具</span><kbd>⌘ K</kbd>
          </button>
          <div className="settings-slot">
            {nav('options')}
            <details data-testid="auxiliary-nav">
              <summary title="账号与设置" aria-label="账号与设置">
                <Glyph name="down" size={16} />
              </summary>
              <div className="settings-menu">
                <Btn onClick={() => setPage('system')}>
                  <span data-testid="nav-system">系统</span>
                </Btn>
                <Btn onClick={() => setPage('accounts')}>账号与人设</Btn>
                <Btn onClick={() => setPage('settings')}>模型与设置</Btn>
                <Btn onClick={() => setPage('sources')}>数据源</Btn>
                <Btn onClick={() => controls.theme(!controls.dark)}>{controls.dark ? '浅色外观' : '深色外观'}</Btn>
              </div>
            </details>
          </div>
        </aside>
        </div>
        <main id="workspace-main" tabIndex={-1} inert={menu}>
          <div className="pine">
          <header>
            <div className="crumb">
              <button className="mobile-menu" aria-label="展开导航" onClick={() => setMenu(true)}>
                <Glyph name="lines" />
              </button>
              <button
                className="page-finder-trigger"
                aria-label="跳转页面"
                title="跳转页面 ⌘ K"
                onClick={finder}
              >
                <Glyph name="grid" size={16} />
              </button>
              <ToolTitle />
            </div>
            <div className="row" id="desk-actions" style={inTool ? {display:'none'} : undefined}>
              {!inTool && page === 'today' && (
                <>
                  {report && (
                    <span className="status">
                      <em />
                      {date(report.updatedAt)} 更新
                    </span>
                  )}
                  <Btn icon="hist" onClick={() => go('flows')}>
                    研究记录
                  </Btn>
                </>
              )}
            </div>
          </header>
          {error && (
            <div role="alert">
              {error}
              <Btn onClick={() => void reload()}>重试</Btn>
            </div>
          )}
          </div>
          <div className="pine" hidden={inTool}>
          <div className="surface">
            {page === 'today' || page === 'topics' ? (
              <Topics key={page} />
            ) : page === 'editor' ? (
              <Editor key={project} />
            ) : page === 'scripts' ? (
              <ScriptLibrary />
            ) : page === 'flows' ? (
              <Flows />
            ) : page === 'profile' ? (
              <div className="content scroll">
                <div className="pagehead">
                  <h1>业务资料</h1>
                </div>
                <ProfileForm key={t?.profile.id} fresh={!t} />
              </div>
            ) : page === 'options' ? (
              <Options />
            ) : page === 'intel' ? (
              <Intelligence key={[t?.profile.id,intelVisit].join('/')} />
            ) : (
              <Library key={[page, t?.profile.id, methodId].join('/')} />
            )}
          </div>
          </div>
          {inTool && <ToolContent>{children}</ToolContent>}
        </main>
        <WorkspaceFinder open={controls.finder} close={() => controls.show(false)} />
        <div className="pine">
        {pop && <Modal key={pop.title} pop={pop} close={() => setPop(null)} />}
        {pendingTrack && (
          <Modal
            close={() => setPendingTrack(false)}
            pop={{
              title: '设置业务归属',
              node: (
                <div className="stack">
                  <p>保存内容或执行工作流时需要指定赛道。设置后会回到这里，刚才填写的内容会保留。</p>
                  <ProfileForm fresh onSaved={() => setPendingTrack(false)} />
                </div>
              ),
            }}
          />
        )}
        </div>
      </div>
    </WorkspaceContext.Provider>
  );
}
