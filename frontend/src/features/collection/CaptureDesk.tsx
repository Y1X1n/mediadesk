import { useState, type ReactNode } from 'react';
import { useApp } from '../../state/AppContext';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/PageHeader';
import { Icon } from '../../components/Icons';
import { CollectionPanel } from '../editorial/CollectionPanel';
import { FeedImport } from '../editorial/FeedImport';
import { useDesk, date } from '../editorial/shared';
import { DouyinToolsPanel } from '../system/DouyinToolsPanel';
import '../../styles/system.css';


const tabs = { scope:'按来源抓取', douyin:'抖音采集工具', access:'数据源与授权' };
type Tab = keyof typeof tabs;

function CaptureScope() {
  const { desk, t, go } = useDesk();
  const { setPage } = useApp();
  const [query, search] = useState('');
  const [filter, show] = useState('all');
  const [ids, check] = useState<string[]>([]);
  const lines = desk.collection?.lines || [];
  const ready = lines.filter(l => !l.reason);
  const recent = lines.filter(l => l.lastSync).sort((a,b) => Date.parse(b.lastSync!) - Date.parse(a.lastSync!))[0];
  const items = lines.filter(l => (filter === 'all' || filter === l.role ||
    (filter === 'attention' && (l.reason || ['failed','interrupted'].includes(l.state || ''))))
    && l.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = items.filter(l => !l.reason && ids.includes(l.id)).map(l => l.id);
  const counts = (kind: string) => t ? desk.sources.filter(m => m.kind === kind).length : '—';
  return <div className="capture-scope">
    <div className="data-ribbon">
      <div><span>当前赛道</span><strong>{t?.profile.name || '未设置'}</strong>
        <small>{t ? '研究时段 · 近 ' + t.profile.hours + ' 小时' : '可先管理账号或检查授权'}</small></div>
      <div><span>可直接抓取</span><strong>{t ? ready.length + ' / ' + lines.length : '—'}</strong>
        <small>{recent ? '上次更新 ' + date(recent.lastSync) : '还没有同步记录'}</small></div>
      <div><span>行业热点</span><strong>{counts('news')}</strong><small>符合当前研究范围</small></div>
      <div><span>账号新作</span><strong>{counts('works')}</strong><small>已选爆款 {t ? desk.selectedCount : '—'} 条</small></div>
    </div>
    <div className="capture-layout">
      <div className="capture-list">
        <div className="capture-search">
          <label><Icon name="search"/><input type="search" value={query} aria-label="搜索采集来源"
            placeholder="搜索账号或榜单" onChange={e => {search(e.target.value);check([]);}} /></label>
          <select className="select" aria-label="筛选采集来源" value={filter} onChange={e => {show(e.target.value);check([]);}}>
            <option value="all">全部来源</option><option value="channel">自有账号</option>
            <option value="creator">对标账号</option><option value="news">公开热榜</option><option value="attention">需处理</option>
          </select>
        </div>
        {t && lines.length > 0 ?
          <div className="pine"><CollectionPanel expanded lines={items} checked={selected} select={check}/></div> :
          <section className="capture-empty">
            <Icon name="pulse" size={30}/>
            <h2>{t ? '选择要跟踪的账号' : '从一组研究来源开始'}</h2>
            <p>在业务资料里选择平台和账号，已授权的来源就会出现在这里。</p>
            <Button variant="primary" onClick={() => go('profile')}>{t ? '选择研究来源' : '设置赛道与来源'}</Button>
          </section>}
      </div>
      <div className="capture-guide">
        <h2>管理来源</h2>
        <button onClick={() => go('profile')}><Icon name="list"/>选择研究范围<Icon name="chevron-right"/></button>
        <button onClick={() => setPage('selfmedia')}><Icon name="profile"/>自有账号与作品<Icon name="chevron-right"/></button>
        <button onClick={() => setPage('creators')}><Icon name="users"/>对标账号主页<Icon name="chevron-right"/></button>
        <button onClick={() => setPage('news')}><Icon name="radar"/>热榜与订阅<Icon name="chevron-right"/></button>
        <h2>每日研究</h2>
        <p>{t?.schedule.enabled ? '每天 ' + t.schedule.clock + (t.schedule.refresh ? ' 先更新来源，再研究' : ' 使用已入库的材料') : '尚未开启定时研究'}</p>
        <button onClick={() => go('options')}><Icon name="clock"/>设置每日研究<Icon name="chevron-right"/></button>
        <button onClick={() => go('intel')}><Icon name="chart"/>查看情报中心<Icon name="chevron-right"/></button>
      </div>
    </div>
  </div>;
}

export function CaptureDesk({ children, refresh }: { children: ReactNode; refresh: () => Promise<void> }) {
  const { t, desk, reload, go, setPop } = useDesk();
  const { setPage } = useApp();
  const [tab, pick] = useState<Tab>('scope');
  const [tools, loadTools] = useState(false);
  return <div data-testid="page-sources" className="tasks-page capture-desk">
    <PageHeader title="数据抓取" actions={<>
      <Button size="sm" variant="ghost" onClick={() => void Promise.all([refresh(),reload()])}><Icon name="refresh"/>刷新</Button>
      <Button size="sm" onClick={() => setPage('tasks')}><Icon name="tasks"/>抓取记录{desk.collection?.running && ' · 进行中'}</Button>
      <Button size="sm" variant="primary" onClick={() => setPop({title:'导入上游清单',
        node:<FeedImport initial="works" trackId={t?.profile.id || ''} onDone={() => go('intel')}/>})}>
        <Icon name="plus"/>导入上游清单
      </Button>
    </>}/>
    <div className="desk-switch" role="group" aria-label="抓取方式">
      {(Object.keys(tabs) as Tab[]).map(key => <button key={key} aria-pressed={tab === key}
        onClick={() => { pick(key); if (key==='douyin') loadTools(true); }}>{tabs[key]}</button>)}
    </div>
    <div className="page-canvas tasks-canvas">
      <div hidden={tab!=='scope'}><CaptureScope key={t?.profile.id}/></div>
      <div hidden={tab!=='douyin'}>{tools && <DouyinToolsPanel compact/>}</div>
      <div hidden={tab!=='access'}>{children}</div>
    </div>
  </div>;
}
