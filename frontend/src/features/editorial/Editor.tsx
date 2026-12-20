import { ManualStage, ReviewDesk, ReviewRecord, OldDraft } from './EditorialReview';
import { Direction, Findings, PartFields, PartNotes, ReviewNotes } from './Direction';
import { Guidance } from './Guidance';
import { ManualMatch, MatchReview } from './MethodMatch';
import { useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Run, Topic, Part } from '../../shared/contracts/editorial';
import type { ScriptReadDto } from '../../shared/contracts/core';
import { useApp } from '../../state/AppContext';
import { useToast } from '../../components/ui/Toast';
import { rememberScript, recoverScript } from '../../lib/scriptDraft';
import { unwrap, errorMessage } from '../../lib/api';
import { ManuscriptInput } from '../drafts/ManuscriptInput';
import { useDesk, api, Btn, Tabs, Empty, status, who, Materials, date, Checklist } from './shared';
import { Controls } from './Flows';
import { Compare, History, useCandidatePreview } from './Versions';
import { Glyph } from './Symbol';

function Arranger({ r }: { r: Run }) {
  const { t, desk, submit } = useDesk();
  const [text, write] = useState('');
  const blank = () => ({ title: '', detail: '', sources: [] as string[] });
  const [items, set] = useState<Part[]>([blank()]);
  const [choice, pick] = useState(0);
  const idea = r.stepId === 'idea',
    outline = r.stepId === 'outline';
  const snapshot = t?.runs.find(run => run.id === r.parentId)?.snapshot;
  const refs = [...(snapshot ? Object.values(snapshot) : desk.sources), ...(t?.materials ?? [])]
    .filter((m) => r.works.includes(m.id) || r.sources?.includes(m.id))
    .map((m) => ({ id: m.id, name: m.title }));
  return (
    <div className="stack">
      <p>{r.flow.steps[r.index].instruction}</p>
      <Guidance run={r} />
      {r.reviewer && idea && <label>比较两种构思的取舍<textarea value={text} onChange={e=>write(e.target.value)}/></label>}
      {idea || outline ? (
        <>
          {items.map((v, i) => {
            const change = (value: Partial<Part>) =>
              set(items.map((a, n) => (n === i ? { ...a, ...value } : a)));
            return (
              <section className={'panel stack tight ' + (choice === i && idea ? 'chosen' : '')} key={i}>
                <div className="row">
                  {idea ? (
                    <label className="check">
                      <input type="radio" name="idea" checked={choice === i} onChange={() => pick(i)} />
                      构思 {String.fromCharCode(65 + i)}
                    </label>
                  ) : (
                    <b>第 {i + 1} 段</b>
                  )}
                  <div className="stretch" />
                  {i > 0 && outline && (
                    <Btn
                      onClick={() => {
                        const copy = [...items];
                        [copy[i], copy[i - 1]] = [copy[i - 1], copy[i]];
                        set(copy);
                      }}
                    >
                      上移
                    </Btn>
                  )}
                  {items.length > 1 && (
                    <Btn
                      onClick={() => {
                        pick(0);
                        set(items.filter((_, n) => n !== i));
                      }}
                    >
                      移除
                    </Btn>
                  )}
                </div>
                <input
                  placeholder={idea ? '具体切口' : '段落作用'}
                  value={v.title}
                  onChange={(e) => change({ title: e.target.value })}
                />
                <textarea
                  rows={3}
                  placeholder={idea ? '内容主线与选择理由' : '这一段写什么，怎样推进'}
                  value={v.detail}
                  onChange={(e) => change({ detail: e.target.value })}
                />
                <PartFields value={v} change={change} practice={r.practice?.[r.stepId]} idea={idea} />
                {!!refs.length && (
                  <details>
                    <summary>选用材料</summary>
                    <Checklist
                      items={refs}
                      selected={v.sources}
                      onChange={(sources) => change({ sources })}
                    />
                  </details>
                )}
              </section>
            );
          })}
          <Btn icon="plus" onClick={() => set([...items, blank()])}>
            {idea ? '再写一个构思' : '增加段落'}
          </Btn>
        </>
      ) : (
        <label>
          借鉴方式
          <textarea rows={6} value={text} onChange={(e) => write(e.target.value)} />
        </label>
      )}
      <Btn
        variant="primary"
        onClick={() =>
          void submit(r, idea ? { ideas: items, choice, check:text } : outline ? { parts: items } : { text })
        }
      >
        {idea ? '提交构思' : outline ? '进入文案' : '进入构思'}
      </Btn>
    </div>
  );
}
function Brief({ topic, r, direct }: { topic: Topic; r: Run; direct: () => void }) {
  const { t, desk, showRun } = useDesk();
  const [choice, pick] = useState(r.outputs.idea?.choice || 0);
  const [tab, select] = useState('本次编导');
  const report = t?.runs.find((v) => v.id === topic.report);
  const pending = r.state === 'waiting_decision';
  const reviewing=['listen','audit'].includes(r.stepId);
  if(reviewing)return <>
    <article className="paper briefs"><div className="scroll grow"><div className="briefbody">
      <h2>{r.stepId==='listen'?'只读正文':'对照原稿复核'}</h2>
      <ReviewDesk key={r.stepId} run={r}/>
    </div></div></article>
    <section className="context scroll"><div className="rightbody">
      <b>{who(r.executor)} · {status(r)}</b><p>{r.issues.join("　") || r.flow.steps[r.index].instruction}</p>
      <Controls r={r}/>
    </div></section></>;
  const items = r.stepId === 'idea' ? r.outputs.idea?.ideas : r.outputs.outline?.parts;
  return (
    <>
      <article className="paper briefs">
        <div className="scroll grow">
          <div className="brieftop">
            <div className="eyebrow">
              <i />
              已确认选题<span>/</span>
              {t?.profile.name}
            </div>
            <h2>{topic.title}</h2>
          </div>
          <div className="briefbody">
            <div className="briefhead">
              <b>{pending && r.stepId === 'idea' ? '选择创意切口' : r.flow.steps[r.index].name}</b>
              <div className="stretch" />
              <Btn icon="edit" variant="flat" onClick={direct}>直接写稿</Btn>
            </div>
            {r.commission &&
            (r.commission.angle ||
              r.commission.facts ||
              Object.values(r.commission.brief).some(Boolean) ||
              r.commission.findings?.length) ? (
              <details className="guidance" open={!pending && r.stepId === 'idea'}>
                <summary>确认的选题与材料依据</summary>
                <Direction
                  value={r.commission.brief}
                  facts={r.commission.facts}
                  angle={r.commission.angle}
                  label="本题要回答什么"
                />
                <Findings run={r} rows={r.commission.findings} />
              </details>
            ) : null}
            {r.stepId === 'outline' && r.outputs.idea?.ideas && (
              <div className="specific">
                {r.outputs.idea.ideas[r.outputs.idea.choice].detail}
                <PartNotes item={r.outputs.idea.ideas[r.outputs.idea.choice]} />
              </div>
            )}
            <ReviewRecord run={r}/><MatchReview run={r} compact />
            {pending ? (
              items?.map((v, i) => (
                <button
                  key={i}
                  className={'angle ' + (i === choice && r.stepId === 'idea' ? 'chosen' : '')}
                  onClick={() => pick(i)}
                >
                  {r.stepId === 'idea' && <div className="selector" />}
                  <div>
                    <div className="code">
                      {r.stepId === 'idea'
                        ? '构思 ' + String.fromCharCode(65 + i)
                        : '第 ' + (i + 1) + ' 段'}
                    </div>
                    <h3>{v.title}</h3>
                    <p>{v.detail}</p>
                    <PartNotes item={v} />
                    {!!r.methods.length && (
                      <div className="methodline">
                        <Glyph name="book" size={15} />
                        {r.methods.map((m) => m.title).join(' · ')}
                      </div>
                    )}
                  </div>
                </button>
              ))
            ) : r.executor === 'human' && ['running', 'queued'].includes(r.state) ? (
              ['evidence','judgment','form','draft','revise'].includes(r.stepId)?<ManualStage run={r}/>:r.stepId === 'match' ? <ManualMatch run={r} /> : <Arranger r={r} key={r.stepId} />
            ) : (
              <Empty
                title={who(r.executor) + ' · ' + status(r)}
                detail={r.issues.join('　') || (r.state==='queued' && !r.autoRun && desk.agents.includes(r.executor)
                  ? '这条任务尚未启动。可在「本次编导」里授权 '+r.executor+' 自动执行，继续当前步骤。'
                  : r.flow.steps[r.index].instruction)}
              />
            )}
          </div>
        </div>
        <footer>
          <Btn icon="hist" variant="flat" onClick={() => showRun(r)}>运行记录</Btn>
          <div className="stretch" />
          {pending && <span>在本次编导中选择下一位执行者</span>}
        </footer>
      </article>
      <section className="context scroll">
        <Tabs items={['本次编导', '项目资料']} active={tab} onPick={select} />
        <div className="rightbody">
          {tab === '本次编导' ? (
            <>
              <div className="eyebrow">
                <i />
                执行记录
              </div>
              <div className="events">
                {report && (
                  <div>
                    <i>
                      <Glyph name="check" size={12} />
                    </i>
                    <section>
                      {who(report.executor)} 完成选题研究<small>{date(report.createdAt)}</small>
                    </section>
                  </div>
                )}
                <div>
                  <i>
                    <Glyph name="check" size={12} />
                  </i>
                  <section>
                    已确认选题
                    <small>
                      {date(r.createdAt)}　{r.flow.name}
                    </small>
                  </section>
                </div>
                {r.flow.steps
                  .filter((s) => r.outputs[s.id])
                  .map((s) => (
                    <div key={s.id}>
                      <i>
                        <Glyph name="check" size={12} />
                      </i>
                      <section>
                        {s.name}
                        <small>{r.outputs[s.id].text || '已完成'}</small>
                      </section>
                    </div>
                  ))}
                <div className="waiting">
                  <i />
                  <section>
                    {status(r)}
                    <small>
                      {who(r.executor)}　{date(r.updatedAt)}
                    </small>
                  </section>
                </div>
              </div>
              <Controls r={r} choice={choice} />
            </>
          ) : (
            <>
              <h3>{topic.alternate || topic.angle}</h3>
              <p>{r.request}</p>
              <p>{r.profile.business}</p>
              <p className="prose">{r.profile.facts}</p>
            </>
          )}
          <Guidance run={r} all />
          <div className="method">本次使用的材料</div>
          <Materials run={r} ids={[...r.works, ...(r.sources || [])]} />
          {r.methods.map((v) => (
            <details key={v.id}>
              <summary>{v.title}</summary>
              {v.text}
            </details>
          ))}
        </div>
      </section>
    </>
  );
}

export function Editor() {
  const { t, project, go, showRun, launch, setPop, act, submit, busy } = useDesk();
  const { scriptDrafts } = useApp();
  const toast = useToast();
  const topic = t?.topics.find((v) => v.projectId === project && project);
  const r = t?.runs.find((v) => v.projectId === project && project);
  const [disk, base] = useState<ScriptReadDto>();
  const [text, set] = useState('');
  const [previous, keep] = useState<string[]>([]);
  const [hiddenPreview, hidePreview] = useState('');
  const preview = !!(
    r?.candidate &&
    !r.disposition &&
    disk &&
    !disk.content &&
    !text &&
    !previous.length &&
    hiddenPreview !== r.id
  );
  const candidate = useCandidatePreview(t?.profile.id, project, preview ? r?.candidate : undefined);
  const [direct, write] = useState(false);
  const [again, unlock] = useState(false);
  const [tab, select] = useState('编导思路');
  const [range, mark] = useState({ start: 0, end: 0 });
  const [request, setRequest] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const actions = document.getElementById('desk-actions');
  const load = async (fresh = false) => {
    try {
      const m = await unwrap(api.script.read(project));
      const rec = recoverScript(scriptDrafts.current.get(project), m);
      base(m);
      set(fresh ? m.content : rec.content);
      keep(fresh ? [] : rec.previous);
      if (fresh) {
        rememberScript(scriptDrafts.current, project, m.content, m.content, m.updatedAt, [], true);
        unlock(false);
        mark({ start: 0, end: 0 });
      }
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    }
  };
  useEffect(() => {
    if (project) void load();
  }, [project]);
  if (!t || !topic || !r)
    return (
      <Empty title="从一个题目开始" detail="先确定想写的题目，或打开已有稿件。">
        <Btn onClick={() => go('scripts')}>打开文案库</Btn>
        <Btn variant="primary" onClick={() => go('topics')}>
          选择题目
        </Btn>
      </Empty>
    );
  const dirty = !!disk && text !== disk.content;
  const final =
    !!t.final[project] && !again && !dirty && !r.actions.length && !(r.candidate && !r.disposition);
  const waiting = r.state === 'waiting_decision';
  const brief =
    !direct &&
    !dirty &&
    !final &&
    (['match', 'idea', 'reference', 'outline','evidence','judgment','form'].includes(r.stepId) || !!r.reviewer&&!!r.actions.length&&['draft','revise','listen','audit'].includes(r.stepId)) &&
    r.state !== 'cancelled';
  const selection = text.slice(range.start, range.end);
  const para =
    text.slice(0, range.start).split(/\n+/).filter(Boolean).length -
    (range.start && !text.slice(0, range.start).endsWith('\n') ? 1 : 0);
  const steps =
    r.outputs.outline?.parts ||
    t.runs.find((v) => v.projectId === project && v.outputs.outline)?.outputs.outline.parts ||
    [];
  const pending = r.candidate && !r.disposition;
  const edit = (v: string) => {
    set(v);
    if (disk)
      rememberScript(scriptDrafts.current, project, v, disk.content, disk.updatedAt, previous, true);
  };
  const saved = () => {
    setPop(null);
    void load(true);
  };
  const save = async (finish = false) => {
    if (!disk || busy) return;
    const res = await act(finish ? 'finalize' : 'save', {
      projectId: project,
      base: disk.revision,
      content: text,
      confirmed: true,
    });
    if (res) {
      saved();
      toast.notify(finish ? '已定稿入库' : '已保存主稿', 'success');
    } else {
      await load();
      toast.notify('保存失败，请核对主稿。输入已保留在当前窗口。', 'error');
    }
  };
  const compare = () =>
    setPop({ title: '比较候选稿', node: <Compare path={r.candidate!} run={r} saved={saved} /> });
  const revise = () =>
    launch({
      flowId: 'E',
      projectId: project,
      base: disk?.revision,
      text: request,
      action: 'restart',
      start: selection ? Array.from(text.slice(0, range.start)).length : 0,
      end: selection ? Array.from(text.slice(0, range.end)).length : 0,
    });
  const reviseManual =
    r.flow.id === 'E' && r.executor === 'human' && ['queued', 'running'].includes(r.state);
  const step = ['audit','listen'].includes(r.stepId) ? 3 : r.stepId==='outline'?1:brief && !['draft','revise'].includes(r.stepId)?0:2;
  return (
    <div className="editor">
      {actions &&
        createPortal(
          <>
            <span className="status">
              {final
                ? '已定稿'
                : dirty
                  ? '尚未保存'
                  : brief
                    ? status(r)
                    : pending
                      ? '有候选稿'
                      : disk?.content
                        ? '已保存'
                        : '待写稿'}
            </span>
            {brief ? (
              <Btn icon="hist" onClick={() => showRun(r)}>
                运行记录
              </Btn>
            ) : (
              <>
                <Btn
                  icon="hist"
                  disabled={dirty}
                  onClick={() => setPop({ title: '历史版本', node: <History saved={saved} /> })}
                >
                  历史版本
                </Btn>
                {final ? (
                  <Btn variant="primary" onClick={() => unlock(true)}>
                    基于此稿再改
                  </Btn>
                ) : dirty ? (
                  <Btn variant="primary" onClick={() => void save()}>
                    保存主稿
                  </Btn>
                ) : pending ? (
                  <Btn variant="primary" onClick={compare}>
                    比较候选稿
                  </Btn>
                ) : (
                  <Btn variant="primary" disabled={!disk?.content} onClick={() => void save(true)}>
                    定稿入库
                  </Btn>
                )}
              </>
            )}
          </>,
          actions,
        )}
      <div className="progress">
        {(r.reviewer?['构思','结构','文案','审稿']:['构思', '结构', '文案']).map((v, i) => (
          <div className={'step ' + (step === i ? 'now' : '')} key={v}>
            {i > 0 && <i />}
            {i < step && <Glyph name="check" size={15} />}
            {v}
          </div>
        ))}
        <div className="stretch" />
        <button className="actor" onClick={() => showRun(r)}>
          <Glyph name="workflow" size={16} />
          {r.flow.name} · {who(r.executor)}
          <Glyph name="down" size={14} />
        </button>
      </div>
      {brief ? (
        <Brief key={r.id + r.stepId + waiting} r={r} topic={topic} direct={() => write(true)} />
      ) : (
        <>
          <article className="paper">
            <div className="toolbar">
              <OldDraft run={r} />
              <b>{preview ? '候选稿' : final ? '定稿' : '主稿'}</b>
              <i />
              <Btn variant="flat" icon="folder" onClick={() => go('scripts')}>
                文案库
              </Btn>
              {preview && (
                <Btn variant="flat" onClick={() => hidePreview(r.id)}>
                  自己写主稿
                </Btn>
              )}
              {selection && !final && !dirty && <Btn onClick={revise}>只改选区</Btn>}
              <div className="stretch" />
              <Btn
                variant="flat"
                disabled={!text && !candidate?.text}
                onClick={() => {
                  const el = document.createElement('a');
                  el.download = topic.title + '.txt';
                  el.href = URL.createObjectURL(
                    new Blob([preview ? candidate?.text || '' : text], {
                      type: 'text/plain;charset=utf-8',
                    }),
                  );
                  el.click();
                  setTimeout(() => URL.revokeObjectURL(el.href), 1000);
                }}
              >
                导出正文
              </Btn>
            </div>
            {pending && !dirty && (
              <button className="notice" onClick={compare}>
                候选稿已保存 · 查看差异与应用 →
              </button>
            )}
            {previous.map((v, i) => (
              <details key={i}>
                <summary>查看未合并的输入</summary>
                <p className="prose">{v}</p>
                <Btn onClick={() => edit(v)}>载入编辑区</Btn>
              </details>
            ))}
            <div className="writing">
              <div className="kicker">
                {t.profile.name}
                <span>/</span>
                {preview ? '候选稿预览' : final ? '已定稿' : '文案'}
              </div>
              <h2>{topic.title}</h2>
              {preview ? (
                <textarea
                  readOnly
                  aria-label="候选稿正文"
                  value={candidate?.text || ''}
                  placeholder={candidate?.error || '正在读取候选稿…'}
                />
              ) : (
                <ManuscriptInput
                  ref={input}
                  value={text}
                  disabled={!disk || busy}
                  readOnly={final}
                  placeholder="从这里开始写正文…"
                  onChange={(e) => edit(e.target.value)}
                  onSelect={(e) =>
                    mark({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd })
                  }
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                      e.preventDefault();
                      if (dirty) void save();
                    }
                  }}
                />
              )}
            </div>
            <div className="under">
              {Array.from(preview ? candidate?.text || '' : text).length} 字　
              {selection ? '已选 ' + Array.from(selection).length + ' 字' : ''}
              <div className="stretch" />
              {date(disk?.updatedAt || '')}
            </div>
          </article>
          <section className="context scroll">
            <Tabs items={['编导思路', '作品方法', '业务资料']} active={tab} onPick={select} />
            <div className="rightbody stack">
              {tab === '业务资料' ? (
                <>
                  <h3>{r.profile.business}</h3>
                  <p className="prose">{r.profile.facts}</p>
                  <Materials run={r} ids={topic.sources} />
                </>
              ) : tab === '作品方法' ? (
                <>
                  <MatchReview run={r} />
                  <Guidance run={r} all />
                  <Materials run={r} ids={r.works} />
                  {!r.outputs.match && r.methods.map((v) => (
                    <div key={v.id}>
                      <h3>{v.title}</h3>
                      <p>{v.text}</p>
                      {v.fit && <p>适用场景　{v.fit}</p>}
                      {v.avoid && <p>不适用　{v.avoid}</p>}
                      {v.quotes.map((q) => (
                        <p className="comment" key={q.id}>
                          {q.text}
                        </p>
                      ))}
                    </div>
                  ))}
                  <Btn
                    disabled={dirty}
                    onClick={() =>
                      launch({ topicId: undefined, flowId: 'D', projectId: project, action: 'restart' })
                    }
                  >
                    指定参考再创作
                  </Btn>
                </>
              ) : (
                <>
                  <div>
                    <div className="eyebrow">
                      <i />
                      本次立意
                    </div>
                    <h3>
                      {r.outputs.idea?.ideas?.[r.outputs.idea.choice]?.title ||
                        topic.alternate ||
                        topic.angle ||
                        topic.title}
                    </h3>
                  </div>
                  <MatchReview run={r} compact />
                  <PartNotes item={r.outputs.idea?.ideas?.[r.outputs.idea.choice]} />
                  <ReviewRecord run={r}/><ReviewNotes review={r.outputs[r.stepId]?.review} />
                  <Direction value={r.commission?.brief} facts={r.commission?.facts} label="确认的选题" />
                  <Findings run={r} rows={r.commission?.findings} />
                  {!!steps.length && (
                    <>
                      <div className="outline">
                        {steps.map((v, i) => (
                          <div className={i === para ? 'picked' : ''} key={i}>
                            <i />
                            {v.title}
                          </div>
                        ))}
                      </div>
                      {steps[para] && (
                        <div className="specific">
                          <div className="note">
                            <h4>第 {para + 1} 段</h4>
                            <p>{steps[para].detail}</p>
                            <PartNotes item={steps[para]} />
                            <Materials run={r} ids={steps[para].sources || []} />
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  {r.outputs[r.stepId]?.check && <p>{r.outputs[r.stepId].check}</p>}
                  {reviseManual ? (
                    <ManualRevision
                      r={r}
                      original={Array.from(disk?.content || '')
                        .slice(r.start, r.end)
                        .join('')}
                    />
                  ) : (
                    !final && (
                      <div className="request stack">
                        <label>
                          {selection ? '修改选区' : '整篇改稿'}
                          <textarea
                            rows={3}
                            placeholder="告诉编导想改哪里，保留什么"
                            value={request}
                            onChange={(e) => setRequest(e.target.value)}
                          />
                        </label>
                        <Btn icon="edit" disabled={dirty || !disk?.content} onClick={revise}>
                          {dirty ? '请先保存主稿' : selection ? '仅修改选区' : '修改全文'}
                        </Btn>
                      </div>
                    )
                  )}
                  {r.actions.length > 0 && !final && (
                    <>
                      <p>
                        {who(r.executor)} · {status(r)}　{r.issues.join(' ')}
                      </p>
                      <Controls r={r} />
                    </>
                  )}
                  {!final && (
                    <Btn
                      disabled={dirty}
                      onClick={() => {
                        write(false);
                        launch({ flowId: 'C', projectId: project, action: 'restart' });
                      }}
                    >
                      重新构思
                    </Btn>
                  )}
                </>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
function ManualRevision({ r, original }: { r: Run; original: string }) {
  const { submit } = useDesk();
  const [value, set] = useState(original);
  return (
    <div className="stack">
      <label>
        {r.request}
        <textarea rows={6} value={value} onChange={(e) => set(e.target.value)} />
      </label>
      <Btn
        variant="primary"
        disabled={!value.trim() || value === original}
        onClick={() => void submit(r, { text: value })}
      >
        保存修改建议
      </Btn>
    </div>
  );
}
