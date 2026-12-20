import { readingDialog, useReadings } from './Transcript';
import { Knowledge } from './Knowledge';
import { useState } from 'react';
import type { Profile, Source, Method, Schedule } from '../../shared/contracts/editorial';
import { useApp } from '../../state/AppContext';
import { unwrap, errorMessage } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { useDesk, Btn, Title, Checklist, Empty, Material, platforms, kinds, api, date, materialKind } from './shared';

const blank: Profile = {
  name: '',
  business: '',
  facts: '',
  keywords: '',
  platforms: [],
  accounts: [],
  hours: 48,
  id: '',
  allowMcp: false,
};
export function ProfileForm({ fresh = false, onSaved }: { fresh?: boolean; onSaved?: () => void }) {
  const { t, desk, act, go, setPop } = useDesk();
  const [p, set] = useState(fresh || !t ? blank : t.profile);
  const { accounts } = useApp();
  const field = (key: 'name' | 'business' | 'keywords', label: string, placeholder: string) => (
    <label>
      {label}
      <input
        value={p[key]}
        placeholder={placeholder}
        onChange={(e) => set({ ...p, [key]: e.target.value })}
      />
    </label>
  );
  const save = async () => {
    const res = await act('profile', { profile: p, ...(fresh ? { trackId: '', revision: 0 } : {}) });
    if (!res) return;
    if (onSaved) onSaved();
    else go('today');
  };
  return (
    <div className="stack form">
      {field('name', '赛道', '例如，烘焙门店经营')}
      {field('business', '具体业务', '为谁，提供什么服务或产品')}
      {field('keywords', '关注关键词', '用逗号分隔，可留空')}
      <div>
        <h4>研究来源</h4>
        <Checklist
          selected={p.platforms}
          onChange={(platforms) => set({ ...p, platforms })}
          items={Object.entries(platforms)
            .slice(1)
            .map(([id, name]) => ({ id, name }))}
        />
        <p className="hint">研究时只使用本赛道勾选的平台、账号和主动导入的材料。选中账号时也请勾选对应平台。</p>
      </div>
      {!!desk.accounts.length && (
        <div>
          {(['channel:', 'creator:'] as const).map((prefix) => {
            const group = desk.accounts.filter((a) => a.id.startsWith(prefix));
            return group.length > 0 && (
              <section key={prefix}>
                <h4>{prefix === 'channel:' ? '自有账号' : '对标账号'} · {group.length} 个可选</h4>
                <Checklist
                  items={group}
                  selected={p.accounts}
                  onChange={(accounts) => set({ ...p, accounts })}
                />
              </section>
            );
          })}
        </div>
      )}
      <details open={!fresh}>
        <summary>业务事实、研究时段与执行授权</summary>
        <div className="stack">
          {!!accounts.length && (
            <label>
              选用已有账号介绍
              <select
                defaultValue=""
                onChange={(e) => {
                  const a = accounts.find((v) => v.id === e.target.value);
                  if (a)
                    set({
                      ...p,
                      facts: [p.facts, a.roleDesc, a.audience, a.toneStyle].filter(Boolean).join('\n'),
                    });
                }}
              >
                <option value="">请选择</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            可用的业务事实
            <textarea
              rows={5}
              value={p.facts}
              placeholder="已确定的服务、经历、价格和可用材料"
              onChange={(e) => set({ ...p, facts: e.target.value })}
            />
          </label>
          <label>
            回看小时数
            <input
              type="number"
              min={1}
              max={2160}
              value={p.hours}
              onChange={(e) => set({ ...p, hours: Number(e.target.value) })}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={p.allowMcp}
              onChange={(e) => set({ ...p, allowMcp: e.target.checked })}
            />
            允许已授权的 MCP 客户端主动发起此赛道研究并读取所选资料
          </label>
        </div>
      </details>
      {!fresh && t?.schedule.enabled && <p>修改范围后需要重新授权定时研究。</p>}
      <Btn variant="primary" onClick={save}>
        {fresh ? '建立赛道' : '保存业务资料'}
      </Btn>
    </div>
  );
}

export function ImportForm({ kind, approved }: { kind: string; approved: boolean }) {
  const { act, setPop } = useDesk();
  const [source, set] = useState({
    kind,
    platform: 'own',
    title: '',
    author: '',
    text: '',
    url: '',
    approved,
  });
  const [matches, setMatches] = useState<Pick<Source, 'id' | 'title' | 'platform'>[]>([]);
  const [term, search] = useState('');
  const [queried, mark] = useState(false);
  const toast = useToast();
  const save = async (sourceId?: string) => {
    const v = await act(
      'source',
      sourceId ? { sourceId, action: 'library', kind: source.kind, confirmed: approved } : { source },
    );
    if (v) setPop(null);
  };
  return (
    <div className="stack">
      <div className="pair">
        <label>
          栏目
          <select value={source.kind} onChange={(e) => set({ ...source, kind: e.target.value })}>
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          来源
          <select value={source.platform} onChange={(e) => set({ ...source, platform: e.target.value })}>
            {Object.entries(platforms).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details>
        <summary>从现有素材库选取</summary>
        <div className="row">
          <input placeholder="标题关键词" value={term} onChange={(e) => search(e.target.value)} />
          <Btn
            onClick={async () => {
              try {
                setMatches(await unwrap(api.editorial.search({ text: term })));
                mark(true);
              } catch (e) {
                toast.notify(errorMessage(e), 'error');
              }
            }}
          >
            查找
          </Btn>
        </div>
        {matches.map((m) => (
          <button className="source" key={m.id} onClick={() => void save(m.id)}>
            {platforms[m.platform]} · {m.title}
          </button>
        ))}
        {queried && !matches.length && <p>未找到含可用正文的作品。</p>}
      </details>
      <label>
        标题
        <input value={source.title} onChange={(e) => set({ ...source, title: e.target.value })} />
      </label>
      {source.platform !== 'own' && (
        <label>
          原文链接
          <input type="url" value={source.url} onChange={(e) => set({ ...source, url: e.target.value })} />
        </label>
      )}
      <label>
        作者或上下文
        <input value={source.author} onChange={(e) => set({ ...source, author: e.target.value })} />
      </label>
      <label>
        原文
        <textarea rows={6} value={source.text} onChange={(e) => set({ ...source, text: e.target.value })} />
      </label>
      <input
        type="file"
        accept=".md,.txt,.csv"
        aria-label="读取文本文件"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > 200000) return toast.notify('文件过大，请选取需要的片段', 'error');
          set({ ...source, title: source.title || f.name, text: await f.text() });
        }}
      />
      <Btn variant="primary" onClick={() => void save()}>
        {approved ? '认可并入库' : '导入材料'}
      </Btn>
    </div>
  );
}

export function SourceDetails({ item: m }: { item: Source }) {
  const { desk, t, act, setPop } = useDesk();
  const { openRadarReference } = useApp();
  const [body, setBody] = useState('');
  const reference = desk.research?.references?.[m.id.replace(/^popular:/, "")];
  const available = desk.sources.some((s) => s.id === m.id) || t?.materials.some((s) => s.id === m.id);
  const counters = [
    ['播放', m.views], ['点赞', m.likes], ['评论', m.comments], ['分享', m.shares],
  ] as const;
  return (
    <div className="stack">
      <p className="hint">
        {[materialKind(m), m.author, platforms[m.platform], date(m.date), m.metric].filter(Boolean).join(' · ')}
      </p>
      {m.accountId && (
        <div className="intel-counters">
          {counters.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value == null ? '—' : value.toLocaleString('zh-CN')}</b></div>
          ))}
        </div>
      )}
      {m.collectedAt && <p className="hint">采集时间　{date(m.collectedAt)}</p>}
      {m.textOrigin && <small>{m.textOrigin}</small>}
      {!m.text && m.accountId && <details>
        <summary>补录这条视频的原稿</summary>
        <textarea aria-label="视频原稿" rows={7} value={body} onChange={e=>setBody(e.target.value)} />
        <Btn disabled={!body.trim()} onClick={async()=>{
          if (await act('source',{action:'transcript',sourceId:m.id,text:body,confirmed:true})) setPop(null);
        }}>保存原稿到当前赛道</Btn>
      </details>}
      {m.summary && <><h4>来源摘要</h4><p className="prose">{m.summary}</p></>}
      <p className="prose">{m.text || '暂无原文。'}</p>
      {m.url && (
        <a href={m.url} target="_blank" rel="noopener noreferrer">
          查看原始链接 ↗
        </a>
      )}
      {reference && (
        <Btn onClick={() => { setPop(null); openRadarReference(reference); }}>查看原稿、拆解与历史角度</Btn>
      )}
      {m.text && available && (
        <Btn
          onClick={async () => {
            if (await act('source', { action: m.approved ? 'remove' : 'approve', sourceId: m.id }))
              setPop(null);
          }}
        >
          {m.approved ? '移出优秀作品' : '认可这篇作品'}
        </Btn>
      )}
    </div>
  );
}
function BorrowMethod({ done }: { done: () => void }) {
  const { desk, t, act, setPop } = useDesk();
  const [source, setSource] = useState('');
  const [items, setItems] = useState<Method[]>([]);
  const toast = useToast();
  async function list(id: string) {
    setSource(id);
    setItems([]);
    try {
      if (id) setItems(await unwrap(api.methods.list({ trackId: id, action: 'borrow' })));
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    }
  }
  return (
    <div className="stack">
      <p>只带入你选择的方法文字。原作、原句和业务资料留在原赛道。</p>
      <select aria-label="方法来自哪个赛道" value={source} onChange={(e) => void list(e.target.value)}>
        <option value="">选择其他赛道</option>
        {desk.tracks
          .filter((a) => a.id !== t?.profile.id)
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
      </select>
      {source && !items.length && <p>这里暂无已启用的方法。</p>}
      {items.map((v) => (
        <section className="panel stack" key={v.id}>
          <h3>{v.title}</h3>
          <p className="prose">{v.text}</p>
          {v.fit && <p>适用场景　{v.fit}</p>}
          {v.avoid && <p>不适用　{v.avoid}</p>}
          <Btn
            onClick={async () => {
              if (
                await act('method', {
                  action: 'borrow',
                  methodId: v.id,
                  sourceId: source,
                  text: v.text,
                  confirmed: true,
                })
              ) {
                setPop(null);
                done();
              }
            }}
          >
            使用这个方法
          </Btn>
        </section>
      ))}
    </div>
  );
}
export function Library() {
  const { t, page, launch, setPop, go, showRun } = useDesk();
  const entries = useReadings();
  const items = (t?.materials ?? []).filter((m) => m.approved);
  const [selected, pick] = useState<string[]>([]);
  const add = () => setPop({ title: '添加优秀作品', node: <ImportForm kind="works" approved /> });
  if (page === 'methods')
    return (
      <Knowledge
        onBorrow={(done) => setPop({ title: '借用其他赛道的方法', node: <BorrowMethod done={done} /> })}
      />
    );
  return (
    <div className="content scroll">
      <Title>
        <Btn icon="plus" onClick={add}>
          添加作品
        </Btn>
        <Btn
          variant="primary"
          disabled={!selected.length}
          onClick={() => launch({ flowId: 'B', works: selected })}
        >
          {selected.length > 1 ? '对照学习' : '拆解作品'}
        </Btn>
      </Title>
      {items.map((m) => {
        const entry = entries.get(m.id);
        const study = t?.runs.find(
          (r) => r.flow.id === 'B' && r.state !== 'cancelled' && r.works.includes(m.id),
        );
        const method = t?.methods.find((v) => v.id === study?.learnedId || v.runId === study?.id);
        return (
          <div className="row work-entry" key={m.id}>
            <input
              type="checkbox"
              aria-label={'选择' + m.title}
              checked={selected.includes(m.id)}
              onChange={(e) =>
                pick(e.target.checked ? [...selected, m.id] : selected.filter((k) => k !== m.id))
              }
            />
            <Material m={m} />
            {entry && <Btn variant="flat" onClick={() => setPop(readingDialog(entry))}>逐段对读</Btn>}
            {study && method && (
              <Btn variant="flat" onClick={() => go('methods', method.id)}>
                {method.review === 'pending'
                  ? '待确认'
                  : method.enabled
                    ? '查看已采用方法'
                    : '查看已搁置方法'}
              </Btn>
            )}
            {study && !method && (!entry || study.works.length > 1 || study.state !== 'completed') && (
              <Btn
                variant="flat"
                onClick={() => (study.state === 'completed' ? showRun(study) : go('flows', study.id))}
              >
                {study.state === 'completed' ? '查看拆解' : '查看进度'}
              </Btn>
            )}
          </div>
        );
      })}
      {!items.length && (
        <Empty title="哪些作品值得反复读？" detail="添加一篇认可的作品，或勾选多篇对照开场、叙事与语气。">
          <Btn onClick={add}>添加优秀作品</Btn>
        </Empty>
      )}
    </div>
  );
}
function DataIsolation() {
  const {desk,t}=useDesk();
  const toast=useToast();
  const open = async () => {
    try { await unwrap(api.settings.openWorkspace()); }
    catch(e){toast.notify(errorMessage(e),'error');}
  };
  return <section className="form stack" aria-label="数据隔离区">
    <div className="row wrap">
      <h2>数据隔离区</h2>
      <div className="stretch" />
      <Btn onClick={open}>打开本地工作区</Btn>
    </div>
    <p>随软件提供 {desk.catalog.patterns.length} 条通用编导方法、{desk.catalog.foundation.approaches.length} 种写法和 {desk.catalog.pages.length} 条文案技巧。</p>
    <p>本机工作区 · {desk.tracks.length} 个赛道 · {desk.accounts.length} 个账号</p>
    <p>{desk.isolation.privateLibrary
      ? '已加载本地研读资料。书中方法、作品研读与案例仅从当前工作区读取。'
      : '未加载私人研读资料。可以直接创建赛道、添加作品和学习方法。'}</p>
    {desk.isolation.issue && <p role="alert">{desk.isolation.issue}</p>}
    <p>分享软件时只发送分发安装包。账号、文案、热点、作品、历史版本和授权信息保存在本机，工作区和备份都包含私人数据。</p>
    <p className="hint">外部执行服务{desk.mcp ? '已开启' : '未开启'}　·　当前赛道定时研究{t?.schedule.enabled ? '已授权' : '未开启'}</p>
    <p className="hint">在线模型或外部执行者可收到授权范围内的业务资料、所选原稿和步骤结果。仅需本机处理时，请选择手动执行。</p>
  </section>;
}

export function Options() {
  const { t, desk, act } = useDesk();
  const { setPage } = useApp();
  const toast = useToast();
  const [v, set] = useState<Schedule>(() => ({
    enabled: false,
    refresh: false,
    catchUp: false,
    day: '',
    status: '',
    ...t?.schedule,
    clock: t?.schedule.clock || '08:00',
    zone: t?.schedule.zone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    executor: t?.schedule.executor || 'writer',
    limit: t?.schedule.limit || 2,
    proof: desk.target?.proof || '',
  }));
  return (
    <div className="content scroll">
      <Title />
      <DataIsolation />
      <section className="form stack">
        <div className="row wrap">
          <Btn onClick={() => setPage('sources')}>数据源与授权</Btn>
          <Btn onClick={() => setPage('settings')}>模型服务与 MCP</Btn>
          <Btn onClick={() => setPage('accounts')}>账号与人设</Btn>
          <Btn onClick={() => setPage('system')}>系统与备份</Btn>
        </div>
        <p>
          本机 MCP 服务{desk.mcp ? '已开启，需客户端主动领取' : '未开启'}
          。抖音可在对标账号中同步，视频号使用自有账号或导入，TikTok 通过导入，X
          使用授权频道记录或导入。作品有正文时才能拆解。
        </p>
        <h2>本机自动执行</h2>
        <p>{desk.agents.length ? '已检测到 '+desk.agents.join('、') : '未检测到命令行客户端。可以手动编导，或在模型服务中配置在线模型。'}</p>
        <p className="hint">只需安装并登录一个客户端，即可分别发起写稿和独立审稿。通过 AGY 使用 Gemini Neon。安装后重启工作台以重新检测。检测结果不代表已登录或有剩余额度。</p>
        <h2>每日选题研究</h2>
        <p>
          {t?.schedule.day} {t?.schedule.status || '尚未开启'}　
          {v.executor !== 'writer' ? v.executor : desk.target
            ? desk.target.name + ' · ' + desk.target.model + ' · ' + desk.target.host
            : '尚未选择在线模型'}
        </p>
        <label>每日研究执行者
          <select disabled={t?.schedule.enabled} value={v.executor} onChange={e=>set({...v,executor:e.target.value,autoRun:desk.agents.includes(e.target.value)})}>
            <option value="writer">在线模型</option>
            <option>Codex</option><option>DSH</option>
            {desk.agents.includes('Gemini Neon') && <option>Gemini Neon</option>}
          </select>
        </label>
        {desk.agents.includes(v.executor) && <label className="check">
          <input type="checkbox" disabled={t?.schedule.enabled} checked={!!v.autoRun}
            onChange={e=>set({...v,autoRun:e.target.checked})} />由本机 {v.executor} 自动研究，无需 MCP
        </label>}
        <div className="pair">
          <label>
            执行时间
            <input type="time" value={v.clock} onChange={(e) => set({ ...v, clock: e.target.value })} />
          </label>
          <label>
            时区
            <input value={v.zone} onChange={(e) => set({ ...v, zone: e.target.value })} />
          </label>
        </div>
        {t?.profile.platforms.includes('douyin') && (
          <label className="check">
            <input
              type="checkbox"
              checked={v.refresh}
              onChange={(e) => set({
                ...v, refresh: e.target.checked,
              })}
            />
            每日研究前更新抖音热榜、已选抖音对标账号和已选抖音开放平台账号最近 30 条作品
          </label>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={v.catchUp}
            onChange={(e) => set({ ...v, catchUp: e.target.checked })}
          />
          错过时间后当日补跑
        </label>
        {v.executor === 'writer' || v.autoRun ? <>
          <label>每日模型调用上限（含生成选题）
            <input type="number" min={2} max={20} value={v.limit} disabled={t?.schedule.enabled}
              onChange={e=>set({...v, limit:Number(e.target.value)})} />
          </label>
          <p className="hint">每天至多发起一次。长稿分批研读，超过上限时暂停。发送本赛道业务和选中材料，可能计费。完成后等待定题。</p>
        </> : <p className="hint">
          每天派发一次，需保持服务运行并由 {v.executor} 通过 MCP 领取。工作台不会自动启动外部软件或调用在线模型。
          {!desk.mcp ? '本机未检测到可用的自动执行程序，请安装客户端或开启 MCP。' : !t?.profile.allowMcp && '请先到业务资料允许 MCP 客户端发起研究。'}
        </p>}
        <Btn
          disabled={!t?.schedule.enabled && (v.executor === 'writer' ? !desk.target : v.autoRun ? !desk.agents.includes(v.executor) : !t?.profile.allowMcp || !desk.mcp)}
          onClick={async () => {
            if (await act('schedule', { schedule: { ...v, enabled: !t?.schedule.enabled } }))
              toast.notify('定时安排已更新', 'success');
          }}
        >
          {t?.schedule.enabled ? '关闭定时研究' : '授权每日研究'}
        </Btn>
      </section>
    </div>
  );
}
