import { ReviewRecord } from './EditorialReview';
import { BriefFields, Direction, Findings, PartNotes, RecordFindings, ReviewNotes } from './Direction';
import { useReadings } from './Transcript';
import { Guidance, ReadingPlan } from './Guidance';
import { MatchReview } from './MethodMatch';
import { useState } from 'react';
import { useApp } from '../../state/AppContext';
import type { Brief, Command, Finding, Run, Topic } from '../../shared/contracts/editorial';
import { useDesk, Btn, Title, date, who, status, Materials, Checklist, stateName, Empty } from './shared';
import { Glyph } from './Symbol';

const clientNames = ['Codex','DSH','Gemini Neon'];

function useExecution(initial: string, initialMode?: boolean) {
  const {desk} = useDesk();
  const [executor, select] = useState(initial);
  const [direct, toggle] = useState(initialMode ?? true);
  const installed = desk.agents.includes(executor);
  const autoRun = direct && installed;
  const pick = (value: string) => {select(value); toggle(true);};
  const unavailable = !autoRun && !desk.mcp && !['human','writer'].includes(executor);
  return {executor, pick, installed, direct, toggle, autoRun, unavailable};
}

function Executor({mode}: {mode: ReturnType<typeof useExecution>}) {
  const { desk, t } = useDesk();
  const {executor:value,pick,autoRun,installed,toggle}=mode;
  const options = ['human', ...clientNames, 'writer'];
  return (
    <div className="stack tight">
      <label>执行者
        <select value={options.includes(value) ? value : 'other'}
          onChange={e => pick(e.target.value === 'other' ? 'MCP' : e.target.value)}>
          {options.map(v => (
            <option key={v} value={v} disabled={v === 'writer' ? !desk.target : clientNames.includes(v) && !desk.agents.includes(v) && !desk.mcp}>
              {who(v)}{clientNames.includes(v) && !desk.agents.includes(v) && (desk.mcp ? ' · MCP' : ' · 未检测到')}
            </option>
          ))}
          <option value="other" disabled={!desk.mcp}>其他 MCP 客户端</option>
        </select>
      </label>
      {!options.includes(value) && <input value={value} aria-label="执行器名称" onChange={e=>pick(e.target.value)}/>}
      {installed && desk.mcp && <label className="check">
        <input type="checkbox" checked={autoRun} onChange={e=>toggle(e.target.checked)}/>本机自动执行
      </label>}
      {value !== 'human' && (
        <p className="hint">
          {value === 'writer'
            ? desk.target?.name + ' · ' + desk.target?.model + ' · ' + desk.target?.host
            : autoRun ? '由本机 ' + value + ' 逐步执行，无需开启 MCP。'
            : desk.mcp ? '通过 MCP 派发，需客户端主动领取。' : '未检测到可用客户端，请切换执行者。'}{' '}
          将共享{t ? '「' + t.profile.name + '」的' : ''}业务资料、本步材料与已有成果，写稿时包含原稿。每步独立调用，可能计费。
        </p>
      )}
    </div>
  );
}

function Reviewer({value,assign,executor,autoRun}:{value:string;assign:(v:string)=>void;executor:string;autoRun:boolean}) {
  const {desk}=useDesk();
  return <label>审稿人<select value={value} onChange={e=>assign(e.target.value)}>
    <option value="">{autoRun ? executor+' · 新会话独立审稿' : '同一执行者单独领取审稿'}</option>
    <option value="human">我来审稿</option>
    {(autoRun ? desk.agents : clientNames).filter(v=>v!==executor).map(v=><option key={v}>{v}</option>)}
  </select></label>;
}
function CallBudget({value,change}:{value:number;change:(n:number)=>void}){
  return <label>本次研究调用上限（含生成选题）
    <input type="number" min={2} max={20} value={value} onChange={e=>change(Number(e.target.value))}/>
    <small>长稿自动分批，预计超过上限会在调用前暂停。</small>
  </label>;
}
export function Launch({ input }: { input: Command }) {
  const { desk, t, act, go } = useDesk();
  const topic = t?.topics.find((v) => v.id === input.topicId);
  const inherited = t?.runs.find(
    (r) => input.projectId && r.projectId === input.projectId && r.commission,
  )?.commission;
  const [brief, editBrief] = useState<Brief>(topic?.brief || inherited?.brief || {});
  const [facts, setFacts] = useState('');
  const [flow, choose] = useState(input.flowId || 'C');
  const mode = useExecution('human');
  const {executor,autoRun} = mode;
  const [reviewer,assign] = useState('');
  const [limit, setLimit] = useState(2);
  const [refresh, update] = useState(!!input.refresh);
  const [stop, until] = useState('');
  const [text, set] = useState(input.text || '');
  const [works, select] = useState(input.works || []);
  const entries = useReadings();
  const [chosen, adopt] = useState<string[]>();
  const [includeShared, share] = useState(true);
  const [automatic, match] = useState<boolean>();
  const linked = topic ?? t?.topics.find((item) => input.projectId && item.projectId === input.projectId);
  const sources = new Set(flow === 'A' ? input.researchIds ?? desk.sources.map((s) => s.id) : linked?.sources);
  if (flow === 'D') works.forEach((id) => sources.add(id));
  const available = t?.methods.filter((m) => m.enabled) ?? [];
  const evidence = new Set([...sources].flatMap((id) => entries.get(id)?.related ?? []));
  const related = available.filter((m) => evidence.has(m) || m.quotes.some((q) => sources.has(q.id)));
  const defaults = related.length || flow === 'A' ? related : available;
  const methods = chosen ?? defaults.slice(0, desk.catalog.methodLimit).map((m) => m.id);
  const selected = available.filter((m) => methods.includes(m.id));
  const [bookOff, disableBook] = useState(!desk.catalog.pages.length || !!t?.bookOff);
  const [plan, setPlan] = useState<Record<string, string[]>>({});
  const definition = desk.flows.find((f) => f.id === flow)!;
  const writing = ['C', 'D', 'E'].includes(flow);
  const usesMethods = writing || flow === 'A';
  const chosenReviewer = reviewer === executor || (autoRun && reviewer !== 'human' && !desk.agents.includes(reviewer)) ? '' : reviewer;
  const canMatch = writing && executor !== 'human';
  const autoMatch = canMatch && (automatic ?? (chosen === undefined && (desk.catalog.patterns.length > 0 || available.length > 0 || desk.sharedCount > 0)));
  const methodsOver = usesMethods && !autoMatch && methods.length > desk.catalog.methodLimit;
  const researchNotes = flow === 'A' && definition.version < 4 ? selected.map((m) => {
    const action = m.text.split('\n').find((line) => line.startsWith('选题　')) ?? m.text;
    return [m.title, action, m.fit && '适用　' + m.fit, m.avoid && '不适用　' + m.avoid].filter(Boolean).join('\n');
  }) : [];
  const refs = (t?.materials ?? []).filter((v) => v.approved).map((v) => ({ id: v.id, name: v.title }));
  const start = async () => {
    const v = await act(input.topicId ? 'decide' : 'start', {
      ...input,
      brief: topic && !topic.projectId ? brief : undefined,
      confirmedFacts: topic && !topic.projectId ? facts : undefined,
      executor, autoRun,
      flowId: flow,
      callLimit: (executor === 'writer' || autoRun) && flow === 'A' ? limit : undefined,
      refresh: flow === 'A' && refresh,
      proof: executor === 'writer' ? desk.target?.proof : '',
      confirmed: true,
      stop,
      text: researchNotes.length ? [text, '本次选题参考方法', ...researchNotes].filter(Boolean).join('\n\n') : text,
      works,
      reviewer: canMatch && executor!=='writer' ? chosenReviewer : undefined,
      autoMatch,
      includePatterns: autoMatch,
      includeShared: autoMatch && includeShared,
      methods: autoMatch ? undefined : usesMethods ? methods : [],
      bookOff,
      guides: plan,
    });
    if (v) go(v.projectId ? 'editor' : 'flows', v.projectId || v.runId);
  };
  return (
    <div className="stack">
      {input.topicId && (
        <>
          <h3>{topic?.title}</h3>
          {(topic?.alternate || topic?.angle) && <p className="hint">{topic.alternate || topic.angle}</p>}
          {brief.gap && <p className="hint">待核实　{brief.gap}</p>}
          <label>
            本题补充事实（选填）
            <textarea
              rows={2}
              value={facts}
              onChange={(e) => setFacts(e.target.value)}
              maxLength={2000}
              placeholder="你亲自确认的情况、原话或限制，只用于这个题目"
            />
          </label>
          <details className="guidance">
            <summary>定题内容 · 可直接修改</summary>
            <BriefFields value={brief} change={editBrief} />
          </details>
          <div className="pair">
            {['C', 'D'].map((k) => (
              <Btn
                key={k}
                variant={k === flow ? 'chosen' : ''}
                onClick={() => {
                  choose(k);
                  setPlan({});
                }}
              >
                {k === 'C' ? '原创编导' : '参考再创作'}
              </Btn>
            ))}
          </div>
        </>
      )}
      {flow === 'A' && input.researchIds && <div className="scope-review">
        <strong>仅研究以下 {input.researchIds.length} 条材料</strong>
        <ol>{input.researchIds.map(id => <li key={id}>{desk.sources.find(m=>m.id===id)?.title || '材料已失效'}</li>)}</ol>
        <p>使用本次入库数据，完成后等待你确认选题。</p>
      </div>}
      {flow === 'A' && !input.researchIds && t?.profile.platforms.includes('douyin') && (
        <label className="check">
          <input type="checkbox" checked={refresh} onChange={(e) => {
            update(e.target.checked);
          }} />
          先同步
          {input.syncIds?.length
            ? '勾选来源「' + input.syncIds.map(id => desk.collection?.lines.find(l => l.id === id)?.name || '来源已变更').join('、') + '」'
            : input.sourceId
            ? '当前账号「' + (desk.collection?.lines.find(l => l.id === input.sourceId)?.name || '来源已变更') + '」'
            : input.kind === 'news'
            ? '抖音热榜'
            : input.kind
              ? '已选抖音对标账号及开放平台账号'
              : '抖音热榜和可同步的已选抖音账号'}
          ，使用已授权的同步器
        </label>
      )}
      {flow === 'A' && refresh && (
        <p className="hint">{(input.kind || input.sourceId || input.syncIds?.length) && "只更新选中来源，研究仍使用全赛道的可用材料。"}{input.kind !== 'news' && '已绑定抖音开放平台的自有账号将读取最近 30 条作品。手动采集账号和视频号只读取已入库记录。'}</p>
      )}
      {flow === 'A' && !input.researchIds && (
        <div className="intel-caption">
          {desk.research?.accounts.map(a => <span key={a.id}>{a.name} · 已选 {a.selected.length} 条爆款</span>)}
        </div>
      )}
      {flow === 'A' && !input.researchIds && (
        <p>
          {t
            ? '结合「' +
              t.profile.business +
              '」，读取近 ' +
              t.profile.hours +
              ' 小时已入库的 ' +
              desk.sampleCount +
              ' 条情报。'
            : '按业务范围梳理行业热点、对标新作、所选爆款视频。'}
          热点和账号新作各取最多 15 条，爆款全部研读。已选爆款 {desk.selectedCount} 条，其中 {desk.transcriptCount} 条有正文。页面筛选只影响查看。完成后等待定题。
        </p>
      )}
      {['B', 'D'].includes(flow) && (
        <div>
          <h4>指定认可作品</h4>
          <Checklist items={refs} selected={works} onChange={select} />
          {!refs.length && <Btn onClick={() => go('works')}>先添加认可作品</Btn>}
        </div>
      )}
      {writing && <Executor mode={mode} />}
      {canMatch&&<div className="audit-card">
        <strong>研读 → 确定主问题 → 写稿 → 盲读 → 核实</strong>
        <p className="hint">初读只看正文，提交听感后再拿原稿和定题复核。可退回删改，通过后保存新候选。连续两次退回会暂停。</p>
        {executor!=='writer'&&<Reviewer value={chosenReviewer} assign={assign} executor={executor} autoRun={autoRun}/>}
      </div>}
      {usesMethods && (
        <>
          {canMatch && (
            <div className="method-choice">
              <label className="check">
                <input type="checkbox" checked={autoMatch} onChange={(e) => match(e.target.checked)} />
                根据选题自动匹配编导方法
              </label>
              {autoMatch && desk.sharedCount > 0 && (
                <label className="check">
                  <input type="checkbox" checked={includeShared} onChange={e => share(e.target.checked)} />
                  同时匹配其他赛道已采用的 {desk.sharedCount} 条表达方法，仅提供方法和适用条件
                </label>
              )}
              {autoMatch && (
                <p className="hint">
                  {who(executor)} 在确定判断与形式后再匹配，比较当前赛道 {available.length} 条已启用方法、
                  {desk.catalog.patterns.length} 条通用编导方法、{desk.catalog.foundation.approaches.length} 种写法
                  {!bookOff && desk.catalog.pages.length>0 && '和 ' + desk.catalog.pages.length + ' 条文案技巧'}。
                  作品方法最多选 {desk.catalog.methodLimit} 条，保留你已指定的写法和文案技巧。
                  其他作品只提供方法文字，不附原稿。
                </p>
              )}
            </div>
          )}
          {!autoMatch && !!available.length && (
            <div>
              <h4>本次作品方法 · 最多 {desk.catalog.methodLimit} 条</h4>
              <Checklist
                items={available.map((m) => ({ id: m.id, name: m.title }))}
                selected={methods}
                onChange={adopt}
              />
              {selected.map((m) => (
                <details className="guidance" key={m.id}>
                  <summary>{m.title}{related.includes(m) ? ' · 关联原稿' : ''}</summary>
                  <p className="prose">{m.text}</p>
                  {m.fit && <p>适用　{m.fit}</p>}
                  {m.avoid && <p>不适用　{m.avoid}</p>}
                </details>
              ))}
            </div>
          )}
          {methodsOver && <p role="alert">请减少勾选的作品方法</p>}
          {writing && flow !== 'E' && (
            <label>
              写到哪里
              <select value={stop} onChange={(e) => until(e.target.value)}>
                <option value="">交付候选稿</option>
                <option value="idea">先给我看构思</option>
                <option value="outline">大纲完成后暂停</option>
              </select>
            </label>
          )}
        </>
      )}
      <ReadingPlan
        autoMatch={autoMatch}
        approach={brief.approach}
        flow={definition}
        plan={plan}
        change={setPlan}
        disabled={bookOff}
        disable={disableBook}
      />
      <label>
        {flow === 'E' ? '本次修改要求' : '本次要求'}
        <textarea
          rows={3}
          placeholder={flow === 'D' ? '写明每篇作品希望借鉴的部分' : '可说明重点、想法和希望保留的表达'}
          value={text}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      {!writing && <Executor mode={mode} />}
      {flow === 'A' && (executor === 'writer' || autoRun) && <CallBudget value={limit} change={setLimit} />}
      <Btn variant="primary" disabled={methodsOver || mode.unavailable} onClick={start}>
        {executor === 'human'
          ? input.topicId
            ? '确认并进入编导'
            : '手动开始'
          : executor === 'writer'
            ? '授权并运行'
            : autoRun ? '授权 ' + executor + ' 自动执行' : '交给 ' + executor + ' 领取'}
      </Btn>
    </div>
  );
}
export function Controls(props: { r: Run; choice?: number }) {
  const {r}=props;
  return <StepControls key={r.id+r.stepId+r.executor+r.revision} {...props}/>;
}
function StepControls({ r, choice }: { r: Run; choice?: number }) {
  const { act, desk, go, setPop } = useDesk();
  const mode = useExecution(r.executor, r.autoRun || r.state === 'queued' || !desk.mcp);
  const {executor,autoRun} = mode;
  const [includeShared, share] = useState(true);
  const [limit, setLimit] = useState(r.callLimit || 2);
  const [reviewer, assign] = useState(r.reviewer && r.reviewer !== r.author ? r.reviewer : '');
  const chosenReviewer = reviewer === executor || (autoRun && reviewer !== 'human' && !desk.agents.includes(reviewer)) ? '' : reviewer;
  const canReview = ['C','D','E'].includes(r.flow.id) && !['listen','audit'].includes(r.stepId) && !['writer','human'].includes(executor);
  const upgrading = !r.reviewer && ['C','D','E'].includes(r.flow.id) && executor !== 'human';
  const command = async (action: string) => {
    const forward = ['continue', 'resume', 'transfer'].includes(action);
    const res = await act('control', {
      action,
      revision: r.revision,
      runId: r.id,
      choice: choice ?? r.outputs.idea?.choice ?? 0,
      ...(forward
        ? { executor, autoRun, reviewer: canReview ? chosenReviewer || executor : undefined, callLimit: (executor === 'writer' || autoRun) && r.flow.id === 'A' ? limit : undefined, includePatterns: upgrading, includeShared: upgrading && includeShared, confirmed: true, proof: executor === 'writer' ? desk.target?.proof : '' }
        : {}),
    });
    if (res) {
      setPop(null);
      if (res.projectId) go('editor', res.projectId);
    }
  };
  if (!r.actions.length) return null;
  return (
    <div className="stack tight">
      {(r.autoRun || r.executor === 'writer') && !r.collecting && (
        <div className="stack tight" role="status">
          <b>{r.index+1} / {r.flow.steps.length}　{r.flow.steps[r.index].name}</b>
          <progress style={{width:'100%',height:6,accentColor:'var(--accent, #167565)'}}
            aria-label="已完成步骤" value={r.index} max={r.flow.steps.length}/>
          {r.state === 'failed' && <p className="hint">已保留前面步骤的结果。重试会再次调用当前执行者。</p>}
        </div>
      )}
      {r.actions.includes('decide') ? (
        <Btn variant="primary" onClick={() => go('today')}>
          回到选题
        </Btn>
      ) : (
        <Executor mode={mode} />
      )}
      <div className="row wrap">
        {(executor === 'writer' || autoRun) && r.flow.id === 'A' && <CallBudget value={limit} change={setLimit} />}
        {upgrading && <p className="hint">转交后保留人工构思，从研读材料开始，写完单独盲读与复核。</p>}
        {canReview && <Reviewer value={chosenReviewer} assign={assign} executor={executor} autoRun={autoRun}/>}
        {upgrading && !r.methods?.length && desk.sharedCount > 0 && <label className="check">
          <input type="checkbox" checked={includeShared} onChange={e=>share(e.target.checked)} />
          同时匹配其他赛道已采用的表达方法
        </label>}
        {r.actions.includes('pause') && <Btn onClick={() => void command('pause')}>暂停</Btn>}
        {r.actions.includes('resume') && (
          <Btn variant="primary" disabled={mode.unavailable} onClick={() => void command('resume')}>
            {r.state === 'failed' ? '重试当前步骤' : '恢复运行'}
          </Btn>
        )}
        {r.actions.includes('transfer') && (
          <Btn disabled={mode.unavailable || (r.state==='running' && executor===r.executor && autoRun)} onClick={() => void command('transfer')}>
            {executor === 'human' ? '人工接手' : autoRun ? (r.state==='running' && executor===r.executor ? '正在自动执行' : '由 '+executor+' 自动执行') : '转交 ' + who(executor)}
          </Btn>
        )}
        {r.actions.includes('continue') && (
          <Btn variant="primary" disabled={mode.unavailable} onClick={() => void command('continue')}>
            继续编导 <Glyph name="arrow" />
          </Btn>
        )}
        {r.actions.includes('cancel') && (
          <Btn variant="flat" onClick={() => void command('cancel')}>
            结束运行
          </Btn>
        )}
      </div>
    </div>
  );
}
export function Log({ runId }: { runId: string }) {
  const { t } = useDesk();
  const r = t?.runs.find((v) => v.id === runId);
  if (!r) return null;
  if(r.actions.length&&['listen','audit'].includes(r.stepId))return <div className="stack"><b>{r.flow.steps[r.index].name}</b><p>审稿阶段隐藏写作过程。</p><Controls r={r}/></div>;
  return (
    <div className="stack">
      <p className="prose">{r.request}</p>
      {r.stepId!=='audit'||!r.actions.length?<ReviewRecord run={r}/>:null}
      <Direction
        value={r.commission?.brief}
        facts={r.commission?.facts}
        angle={r.commission?.angle}
        label="确认的选题"
      />
      <Findings run={r} rows={r.commission?.findings} />
      <MatchReview run={r} />
      <Guidance run={r} all />
      {Object.entries(r.outputs).map(([k, v]) => (
        <div key={k}>
          <h4>{r.flow.steps.find((s) => s.id === k)?.name}</h4>
          <p className="prose">
            {v.skipReason ||
              v.text ||
              v.check ||
              v.topics?.map((i) => i.title).join('\n') ||
              [...(v.ideas || v.parts || [])].map((m) => m.title + ' · ' + m.detail).join('\n')}
          </p>
          <Findings run={r} rows={v.findings} />
          <ReviewNotes review={v.review} />
          {(v.ideas || v.parts)?.map((part, n) => <PartNotes key={n} item={part} />)}
        </div>
      ))}
      {r.log.map((e, i) => (
        <p key={i} className="hint">
          {date(e.at)}　{who(e.executor)} · {r.flow.steps.find((s) => s.id === e.stepId)?.name} ·{' '}
          {stateName[e.state]}　{e.note}{' '}
          {e.executor !== 'human' && e.state === 'completed' ? '用量 ' + (e.usage || '未知') : ''}
        </p>
      ))}
      <Controls r={r} />
    </div>
  );
}
function ManualStudy({ r }: { r: Run }) {
  const { t, desk, submit, go } = useDesk();
  const [text, set] = useState(''),
    [title, name] = useState('');
  const [skip, skipMethod] = useState(false);
  const [reason, explain] = useState('');
  const [fit, setFit] = useState('');
  const [avoid, setAvoid] = useState('');
  const [focus,setFocus]=useState('');
  const [cases,setCases]=useState<Record<string,string>>({});
  const [quotes, quote] = useState<Record<string, string>>({});
  const [items, change] = useState<Topic[]>([]);
  const [findings, updateFindings] = useState<Finding[]>([]);
  const add = () =>
    change([
      ...items,
      {
        id: '',
        title: '',
        business: '',
        angle: '',
        reason: '',
        sources: [],
        report: '',
        projectId: '',
        saved: false,
        alternate: '',
        createdAt: '',
      },
    ]);
  const save = async () => {
    const v = await submit(
      r,
      skip
        ? { skipReason: reason }
        : {
            title,
            text,
            topics: items,
            findings,
            fit,
            avoid,
            study: focus.trim()&&r.stepId==='method'?{focus,cases}:undefined,
            quotes: r.works.map((id) => ({ id, text: quotes[id] || '' })),
          },
    );
    if (v && v.state === 'waiting_decision') go('today');
    if (v && v.state === 'completed')
      go(r.flow.id === 'B' ? (skip ? 'works' : 'methods') : 'today', v.learnedId);
  };
  return (
    <div className="stack">
      {r.stepId === 'method' && (
        <label className="check">
          <input type="checkbox" checked={skip} onChange={(e) => skipMethod(e.target.checked)} />
          本次只保留拆解
        </label>
      )}
      {skip ? (
        <label>
          不提炼的原因
          <textarea rows={3} value={reason} onChange={(e) => explain(e.target.value)} />
        </label>
      ) : (
        <label>
          {r.stepId === 'topics' ? '研究结论' : '本步内容'}
          <textarea rows={5} value={text} onChange={(e) => set(e.target.value)} />
        </label>
      )}
      {r.stepId === 'research' && r.practice && (
        <RecordFindings run={r} rows={findings} change={updateFindings} />
      )}
      {!skip && r.stepId === 'method' && (
        <>
          <label>
            方法名
            <input value={title} onChange={(e) => name(e.target.value)} />
          </label>
          {r.flow.version >= 2 && (
            <>
              <label>
                适用场景
                <input
                  value={fit}
                  onChange={(e) => setFit(e.target.value)}
                  placeholder="什么题目、在什么条件下能用"
                />
              </label>
              <label>
                不适用的情况
                <input
                  value={avoid}
                  onChange={(e) => setAvoid(e.target.value)}
                  placeholder="缺了什么就不该照搬"
                />
              </label>
            </>
          )}
          <label>编导判断（选填）<input value={focus} placeholder="这组作品帮助编导做什么决定" onChange={e=>setFocus(e.target.value)}/></label>
          {r.works.map((k) => (
            <label key={k}>
              {t?.materials.find((v) => v.id === k)?.title} · 原句
              <textarea
                value={quotes[k] || ''}
                onChange={(e) => quote({ ...quotes, [k]: e.target.value })}
              />
              {focus.trim()&&<textarea value={cases[k]||''} placeholder="删掉哪处会影响判断，什么条件下不能照搬" onChange={e=>setCases({...cases,[k]:e.target.value})}/>}
            </label>
          ))}
        </>
      )}
      {r.stepId === 'topics' && (
        <>
          <Findings run={r} rows={r.outputs.research?.findings} />
          {items.map((m, i) => {
            const edit = (p: Partial<Topic>) =>
              change(items.map((v, j) => (i === j ? { ...v, ...p } : v)));
            return (
              <div key={i} className="panel stack">
                {(['title', 'reason', 'business', 'angle'] as const).map((k, index) => (
                  <label key={k}>
                    {['题目', '推荐理由', '业务结合', '切入点'][index]}
                    <input value={m[k]} onChange={(e) => edit({ [k]: e.target.value })} />
                  </label>
                ))}
                {r.practice && (
                  <details className="guidance">
                    <summary>听众、判断与写法</summary>
                    <BriefFields value={m.brief || {}} change={(brief) => edit({ brief })} />
                  </details>
                )}
                <Checklist
                  items={(r.snapshot ? Object.values(r.snapshot) : desk.sources)
                    .filter((v) => r.sources.includes(v.id))
                    .map((v) => ({ id: v.id, name: v.title }))}
                  selected={m.sources}
                  onChange={(sources) => edit({ sources })}
                />
                <Btn onClick={() => change(items.filter((_, j) => i !== j))}>移除</Btn>
              </div>
            );
          })}
          <Btn icon="plus" onClick={add}>
            增加题目
          </Btn>
        </>
      )}
      <Btn variant="primary" onClick={save}>
        {r.stepId === 'topics' ? '完成研究' : '提交本步'}
      </Btn>
    </div>
  );
}
export function Flows() {
  const { setPage } = useApp();
  const { desk, t, runId, go, launch, showRun } = useDesk();
  const r = t?.runs.find((v) => v.id === runId) || t?.runs[0];
  return (
    <div className="content scroll">
      <Title>
        <Btn onClick={() => setPage('tasks')}>采集任务</Btn>
      </Title>
      <div className="actions">
        {desk.flows.map((f) => (
          <Btn
            key={f.id}
            title={f.steps.map((s) => s.name).join(' → ')}
            onClick={() =>
              f.id === 'A' || f.id === 'B'
                ? launch({ flowId: f.id })
                : go(f.id === 'E' ? 'scripts' : 'topics')
            }
          >
            {f.id}　{f.name}
          </Btn>
        ))}
      </div>
      {!t || !r ? (
        <Empty title="尚未发起工作流" detail="选择上方流程，或从已有的题目与文案开始。" />
      ) : (
        <div className="columns runs">
          <section className="choices scroll">
            {t.runs.map((m) => (
              <button
                key={m.id}
                className={'choice ' + (m === r ? 'active' : '')}
                onClick={() => go('flows', m.id)}
              >
                <div>
                  <strong>{m.flow.name}</strong>
                  <div>{t?.topics.find((v) => v.id === m.topicId)?.title}</div>
                  <div className="sub">
                    {date(m.createdAt)}　{who(m.executor)} · {status(m)}
                  </div>
                </div>
              </button>
            ))}
          </section>
          <section className="panel scroll">
            <div className="stack">
              <div className="row wrap">
                <h2>{r.flow.steps[r.index].name}</h2>
                <Btn icon="hist" onClick={() => showRun(r)}>
                  查看记录
                </Btn>
              </div>
              <p>{r.flow.steps[r.index].instruction}</p>
              {r.outputs.research?.text && <p className="specific">{r.outputs.research.text}</p>}
              <Guidance run={r} />
              {r.outputs.method?.skipReason && (
                <p className="hint">仅保留拆解 · {r.outputs.method.skipReason}</p>
              )}
              {r.learnedId && <Btn onClick={() => go('methods', r.learnedId)}>查看提炼的方法</Btn>}
              {r.issues.map((v) => (
                <p className="hint" key={v}>
                  {v}
                </p>
              ))}
              {r.flow.id === 'A' && <Btn onClick={() => go('intel')}>查看情报</Btn>}
              <details>
                <summary>本次资料与上一步成果</summary>
                <p className="prose">
                  {r.profile.business}　{r.request}
                </p>
                <p className="prose">{r.outputs.research?.text || r.outputs.analysis?.text}</p>
                <Materials run={r} ids={[...r.sources, ...r.works]} />
              </details>
              {r.projectId ? (
                <Btn variant="primary" onClick={() => go('editor', r.projectId)}>
                  打开编导工作台
                </Btn>
              ) : !r.collecting && r.executor === 'human' && ['queued', 'running'].includes(r.state) ? (
                <ManualStudy r={r} key={r.id + r.stepId} />
              ) : null}
              {r.state === 'queued' && !r.autoRun && !desk.agents.includes(r.executor) && r.executor !== 'human' && r.executor !== 'writer' && (
                <p>
                  在 {r.executor} 中执行「领取我的 MediaDesk 工作流并按步骤继续」。
                  {!desk.mcp && '请先在设置开启 MCP。'}
                </p>
              )}
              <Controls key={r.id+r.stepId+r.executor} r={r} />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
