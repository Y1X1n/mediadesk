import { createContext, useContext, useRef, useEffect, type ReactNode } from 'react';
import { Glyph, type SymbolName } from './Symbol';
import type { Command, Desk, Result, Run, Source } from '../../shared/contracts/editorial';

export const pages = {
  today: '今日选题',
  topics: '选题库',
  editor: '编导工作台',
  scripts: '文案库',
  intel: '情报中心',
  works: '优秀作品',
  methods: '编导知识库',
  profile: '业务资料',
  flows: '工作流',
  options: '设置',
};
export type Page = keyof typeof pages;
export const stateName: Record<string, string> = {
  queued: '等待领取',
  running: '执行中',
  paused: '已暂停',
  failed: '执行失败',
  blocked: '待补齐',
  waiting_decision: '等待选择',
  completed: '已完成',
  cancelled: '已取消',
};
export const kinds: Record<string, string> = {
  news: '行业热点',
  works: '对标新作',
  popular: '爆款视频',
};
export const platforms: Record<string, string> = {
  own: '自有材料',
  douyin: '抖音',
  channels: '视频号',
  tiktok: 'TikTok',
  x: 'X',
};
export const api = window.mediadesk;
export const date = (v?: string) =>
  v
    ? new Date(v).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
export const who = (v: string) => ({ human: '我自己', writer: '在线模型' })[v] || v;
export const status = (r: Run) =>
  r.collecting ? '正在同步' : r.state === 'queued' && r.executor === 'human' ? '待手写' : r.state === 'queued' && (r.autoRun || r.executor === 'writer') ? '自动启动中' : stateName[r.state];
export const operations = {
  sync: api.editorial.sync,
  importFeed: api.editorial.importFeed,
  reject: api.editorial.reject,
  profile: api.editorial.profile,
  source: api.editorial.source,
  topic: api.editorial.topic,
  method: api.editorial.method,
  schedule: api.editorial.schedule,
  save: api.editorial.save,
  start: api.workflow.start,
  decide: api.workflow.decide,
  control: api.workflow.control,
  apply: api.script.applyVersion as (
    p: Command,
  ) => Promise<import('../../shared/contracts/core').IpcResult<Result>>,
  finalize: api.script.finalize,
  candidate: api.script.saveCandidate,
};
export type Operation = keyof typeof operations;
export type Pop = { title: string; node: ReactNode } | null;
export type Workspace = {
  desk: Desk;
  t: Desk['track'];
  page: Page;
  go: (page: Page, id?: string) => void;
  project: string;
  runId: string;
  methodId: string;
  topic: string;
  setTopic: (v: string) => void;
  setPop: (v: Pop) => void;
  reload: (key?: string) => Promise<void>;
  act: (op: Operation, p: Command) => Promise<Result | undefined>;
  submit: (r: Run, out: Command['output']) => Promise<Result | undefined>;
  showRun: (r: Run) => void;
  launch: (p: Command) => void;
  read: (m: Source) => void;
  evidence: Map<string, Source>;
  picks: string[];
  togglePick: (id: string) => void;
  clearPicks: () => void;
  intelTab: string;
  setIntelTab: (key:string) => void;
  busy: boolean;
};
export const WorkspaceContext = createContext<Workspace>(null!);
export const useDesk = () => useContext(WorkspaceContext);
export function Btn({
  children,
  icon,
  onClick,
  variant = '',
  disabled,
  title,
}: {
  children?: ReactNode;
  icon?: SymbolName;
  onClick?: () => void;
  variant?: string;
  disabled?: boolean;
  title?: string;
}) {
  const ctx = useDesk();
  return (
    <button
      type="button"
      title={title}
      className={'button ' + variant}
      onClick={onClick}
      disabled={disabled || ctx?.busy}
    >
      {icon && <Glyph name={icon} size={16} />}
      {children}
    </button>
  );
}
export function Tabs({
  items,
  active,
  onPick,
}: {
  items: string[];
  active: string;
  onPick: (s: string) => void;
}) {
  return (
    <div className="tabbar">
      {items.map((a) => (
        <button key={a} aria-pressed={active === a} onClick={() => onPick(a)}>
          {active === a ? <b>{a}</b> : a}
        </button>
      ))}
    </div>
  );
}
export function Modal({ pop, close }: { pop: NonNullable<Pop>; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={pop.title} onCancel={close}>
      <div className="row">
        <h2>{pop.title}</h2>
        <div className="stretch" />
        <button className="close" aria-label="关闭" onClick={close}>
          ×
        </button>
      </div>
      {pop.node}
    </dialog>
  );
}
export function Title({
  children,
  label,
  detail,
}: {
  children?: ReactNode;
  label?: string;
  detail?: string;
}) {
  const { page } = useDesk();
  return (
    <div className="pagehead">
      <h1>{label || pages[page]}</h1>
      {detail && <span>{detail}</span>}
      <div className="stretch" />
      {children}
    </div>
  );
}
export function materialKind(m: Source) {
  if (m.kind !== 'works') return kinds[m.kind];
  if (m.accountId?.startsWith('channel:')) return '自有作品';
  return m.accountId?.startsWith('creator:') ? '对标新作' : '作品';
}

export function Material({ m }: { m: Source }) {
  const { read } = useDesk();
  return (
    <button className="source" onClick={() => read(m)}>
      <i>
        <Glyph name={m.kind === 'news' ? 'radar' : 'play'} />
      </i>
      <span>
        {m.title}
        <small>
          {[platforms[m.platform], m.author, materialKind(m), m.metric, date(m.date)]
            .filter(Boolean)
            .join('　·　')}
        </small>
      </span>
      <Glyph name="right" size={15} />
    </button>
  );
}
export function Materials({ ids, snapshot, run }: { ids: string[]; snapshot?: Record<string,Source>; run?: Run }) {
  const { desk, t } = useDesk();
  const saved = snapshot ?? run?.snapshot ?? (run?.parentId ? t?.runs.find(v=>v.id===run.parentId)?.snapshot : undefined);
  return (
    <>
      {ids?.map((id) => {
        if (id.startsWith('comment:')) return null;
        const m = saved?.[id] ?? [...desk.sources, ...(t?.materials ?? [])].find((v) => v.id === id)
          ?? desk.research?.rows.find((v) => 'popular:' + v.id === id);
        return m ? (
          <Material key={id} m={m} />
        ) : (
          <p key={id} className="hint">
            材料已过期或移出研究范围
          </p>
        );
      })}
    </>
  );
}
export function toggle(list: string[], v: string) {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}
export function Checklist({
  items,
  selected,
  onChange,
}: {
  items: { id: string; name: string }[];
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <div className="checks">
      {items.map((m) => (
        <label key={m.id}>
          <input
            type="checkbox"
            checked={selected.includes(m.id)}
            onChange={() => onChange(toggle(selected, m.id))}
          />
          {m.name}
        </label>
      ))}
    </div>
  );
}
export function Empty({ title, children, detail }: { title: string; children?: ReactNode; detail?: string }) {
  return (
    <section className="blank">
      <div className="symbol">
        <Glyph name="edit" />
      </div>
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
      <div className="row wrap">{children}</div>
    </section>
  );
}
