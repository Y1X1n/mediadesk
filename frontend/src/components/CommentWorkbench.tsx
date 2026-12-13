import '../styles/comment-workbench.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CommentDeskDto } from '../shared/types';
import { ApiError, errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

type CommentProps = { referenceId: string; visible: boolean; blocked: boolean };
type Generation = 'analyze' | 'draft' | 'manual';
type Dialog = Generation | 'project' | 'reload';
const lengthOf = (text: string) => Array.from(text).length;

export function CommentWorkbench({ referenceId, visible, blocked }: CommentProps): ReactNode {
  const { openStudio, recordProjectMutation, refreshProjects } = useApp();
  const toast = useToast();
  const [desk, setDesk] = useState<CommentDeskDto | null>(null);
  const [input, setInput] = useState('');
  const [excluded, setExcluded] = useState<number[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [script, setScript] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadRequired, setReloadRequired] = useState(false);
  const active = useRef(true);
  const running = useRef(false);
  const loaded = useRef(false);
  const pane = useRef<HTMLElement>(null);
  const issue = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!error || !visible) return;
    issue.current?.focus({ preventScroll: true });
    issue.current?.scrollIntoView({ block: 'center' });
  }, [error, visible]);
  const draft = desk?.candidate;
  const dirty = Boolean(draft && (title !== draft.title || script !== draft.script));
  const lines = input.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const included = lines.filter((_, i) => !excluded.includes(i));
  const text = included.join('\n');
  const disabled = blocked || Boolean(busy);
  const ready = !disabled && !reloadRequired && Boolean(desk);
  const valid = Boolean(title.trim() && script.trim()) && lengthOf(title.trim()) <= 100 && lengthOf(script) <= 8000;

  const apply = (result: CommentDeskDto) => {
    setDesk(result);
    setTitle(result.candidate?.title || '');
    setScript(result.candidate?.script || '');
    setSelected(result.candidate?.keys ?? []);
    setReloadRequired(false);
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(key);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (err) {
      if (!active.current) return;
      setDialog(null);
      setError(errorMessage(err));
      if ((err instanceof ApiError && err.code === 'ERR_CONFLICT') || key === 'project') setReloadRequired(true);
    } finally {
      running.current = false;
      if (active.current) setBusy('');
    }
  };

  const read = () => unwrap(window.mediadesk.breakdown.commentDesk({ action: 'read', referenceId }));
  const reload = () => run('read', async () => {
    setDialog(null);
    const next = await read();
    if (active.current) apply(next);
  });

  // One component per reference; the report tab merely hides this panel so
  // changing tabs preserves selections without replaying an AI call.
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!visible || loaded.current) return;
    loaded.current = true;
    void reload();
  }, [visible]);

  const generate = (kind: Generation) => run(kind, async () => {
    if (!desk) return;
    setDialog(null);
    const input = { referenceId, expectedVersion: desk.version, replacePreview: true };
    if (kind === 'analyze') {
      const result = await unwrap(window.mediadesk.breakdown.analyzeComments({ ...input, text }));
      if (!active.current) return;
      if (!result.stored) throw new Error('未收到保存回执，请重载核对上次分析。');
      try {
        const next = await read();
        if (!active.current) return;
        apply(next);
        setNotice('已保存本次分析。选中想回应的线索，再起一篇口播稿。');
      } catch {
        setReloadRequired(true);
        setError('分析已保存，但回读失败。请重载，不用重新分析。');
      }
      return;
    }
    const next = await unwrap(window.mediadesk.breakdown.commentDesk({
      ...input, action: 'prepare', manual: kind === 'manual', keys: selected,
    }));
    if (!active.current) return;
    apply(next);
    setNotice('候选已保留，还未创建项目。确认前可修改标题和正文。');
    requestAnimationFrame(() => pane.current?.focus({ preventScroll: false }));
  });

  const chooseAction = (kind: Generation) => {
    if (draft && !draft.projectId) setDialog(kind);
    else void generate(kind);
  };

  const addTopic = (choice: CommentDeskDto['choices'][number]) => run('library', async () => {
    await unwrap(window.mediadesk.radar.importText({ title: choice.title, text: choice.detail || choice.title }));
    if (!active.current) return;
    setAdded((prev) => [...prev, choice.key]);
    setNotice('已加入选题素材库。可在「选题与拆解」中按标题查找。');
  });

  const confirm = () => run('project', async () => {
    if (!desk || !draft || draft.projectId || !valid || desk.stale || reloadRequired) return;
    const result = await unwrap(window.mediadesk.breakdown.commentDesk({
      action: 'confirm', confirmed: true, referenceId, candidateId: draft.id,
      expectedVersion: desk.version, title: title.trim(), script,
    }));
    const project = result.project;
    recordProjectMutation(project);
    void refreshProjects().catch(() => toast.notify('项目已建，列表暂未刷新，无需重复创建。', 'error'));
    if (!active.current) return;
    setDialog(null);
    if (!result.saved) {
      const link = { id: project.id, title: project.title };
      setDesk({ ...desk, projectState: 'check', candidate: { ...draft, projectId: project.id },
        projects: [link, ...desk.projects.filter((p) => p.id !== project.id)] });
      setReloadRequired(true);
      setError(result.existing ? '这个候选已立项。没有重复创建或改写主稿，请打开原项目。'
        : '项目已创建，但主稿有变化或写入未确认。请先复制当前候选，再打开已建项目核对，不要重复立项。');
      return;
    }
    toast.notify('已创建项目并保存口播稿。', 'success');
    openStudio(project.id);
  });

  const reloadButton = (
    <Button variant="secondary" size="sm" disabled={disabled} onClick={() => {
      if (dirty && draft) setDialog('reload');
      else void reload();
    }}>{busy === 'read' ? '读取中…' : '重载记录'}</Button>
  );

  return (
    <section className="comment-lab" hidden={!visible} aria-label="评论到文案" data-testid="comment-desk">
      <div className="comment-head">
        <div>
          <h2>从评论里找下一条选题</h2>
          <p className="text-xs muted">只处理你提供的内容。分析和 AI 起稿会分别调用已配置的模型，请先去掉个人信息。</p>
        </div>
        {reloadButton}
      </div>
      {error && <div role="alert" className="comment-warn" tabIndex={-1} ref={issue}>{error}</div>}
      {notice && <div role="status" className="comment-note">{notice}</div>}
      {desk && <>
        {desk.projects.length > 0 && (
          <div className="comment-projects" aria-label="这条参考的已建项目">
            {desk.projects.map((p) => <button key={p.id} type="button" disabled={disabled}
              onClick={() => openStudio(p.id)}>打开已建项目：{p.title}</button>)}
          </div>
        )}
        <details className="comment-panel comment-samples" open={!desk.choices.length || Boolean(input)}>
          <summary>评论样本 · {desk.sampleCount ? `上次分析 ${desk.sampleCount} 条，粘贴新样本` : '每行一条'}</summary>
          <textarea className="textarea" rows={4} aria-label="待分析评论" readOnly={disabled} value={input}
            placeholder="从平台复制评论，粘贴到这里。只会分析勾选的行。"
            onChange={(event) => {
              const next = event.target.value;
              // After a deliberate deselection, edited/new lines require consent.
              // Never silently re-select excluded material while the user types.
              if (excluded.length) {
                const allowed = new Map<string, number>();
                included.forEach((line) => allowed.set(line, (allowed.get(line) ?? 0) + 1));
                const omitted: number[] = [];
                next.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((line, idx) => {
                  const left = allowed.get(line) ?? 0;
                  if (left > 0) allowed.set(line, left - 1);
                  else omitted.push(idx);
                });
                setExcluded(omitted);
              }
              setInput(next);
            }} />
          {lines.length > 0 && <>
            <div className="comment-actions">
              <span>选中 {included.length} / {lines.length} 条 · {lengthOf(text)} / 8000 字</span>
              <Button size="sm" variant="ghost" disabled={disabled} onClick={() =>
                setExcluded(included.length ? lines.map((_, i) => i) : [])}>
                {included.length ? '取消全选' : '全选样本'}
              </Button>
            </div>
            <div className="comment-options">
              {lines.map((line, i) => (
                <label key={i}><input type="checkbox" aria-label={`样本 ${i + 1}：${line}`}
                  disabled={disabled} checked={!excluded.includes(i)}
                  onChange={(event) => setExcluded(event.target.checked
                    ? excluded.filter((n) => n !== i) : [...excluded, i])} />
                  <span>{line}</span></label>
              ))}
            </div>
            {(included.length > 200 || lengthOf(text) > 8000) && <p className="text-xs">最多 200 条、8000 字，请取消部分勾选。</p>}
          </>}
          <Button size="sm" variant="primary" disabled={!ready || !text || included.length > 200 || lengthOf(text) > 8000}
            onClick={() => chooseAction('analyze')}>{busy === 'analyze' ? '分析中…' : 'AI 分析所选评论'}</Button>
        </details>
        {desk.invalid && <p role="alert" className="comment-warn">上次分析没有可用线索，请选择新的评论后重新分析。</p>}
        {desk.discarded > 0 && <p className="text-xs muted">已略过 {desk.discarded} 条重复或不完整的线索，其余仍可使用。</p>}
        {desk.choices.length > 0 && <div className="comment-grid">
          <section className="comment-panel">
            <div className="comment-head">
              <h3>选择线索 · {selected.length} / 5</h3>
              <Button variant="ghost" size="sm" disabled={disabled || !selected.length} onClick={() => setSelected([])}>清空选择</Button>
            </div>
            <div className="comment-options" data-testid="comment-choices">
              {desk.choices.map((choice) => {
                const checked = selected.includes(choice.key);
                return (
                  <div className="comment-choice" data-checked={checked} key={choice.key}>
                    <label><input type="checkbox" checked={checked} aria-label={`${choice.kind}：${choice.title}`}
                      disabled={!ready || (!checked && selected.length >= 5)}
                      onChange={() => setSelected(checked ? selected.filter((key) => key !== choice.key) : [...selected, choice.key])} />
                      <span><span className="text-xs muted">{choice.kind}</span><strong>{choice.title}</strong>
                        {choice.detail && <span className="text-xs muted">{choice.detail}</span>}</span>
                    </label>
                    {choice.kind === '推荐选题' && <Button size="sm" variant="ghost" data-testid="comment-topic-save"
                      disabled={!ready || added.includes(choice.key)} onClick={() => void addTopic(choice)}>
                      {added.includes(choice.key) ? '已加入选题库' : '加入选题库'}
                    </Button>}
                  </div>
                );
              })}
            </div>
            <div className="comment-actions">
              <Button variant="primary" disabled={!ready || !selected.length} onClick={() => chooseAction('draft')}>
                {busy === 'draft' ? '起稿中…' : '生成口播候选'}</Button>
              <Button variant="secondary" disabled={!ready || !selected.length} onClick={() => chooseAction('manual')}>手动起稿</Button>
            </div>
            <span className="text-xs muted">AI 只接收选中线索。手动起稿会将所选内容排入草稿，不调用模型。</span>
          </section>
          <section className="comment-panel comment-editor" ref={pane} tabIndex={-1} aria-label="口播候选">
            <div className="comment-head"><h3>{draft?.projectId ? '已立项的候选' : '待确认口播稿'}</h3>
              {draft && <span className="badge">{draft.manual ? '手动整理' : 'AI 起稿'}</span>}
            </div>
            {draft ? <>
              <p className="text-xs muted">本稿依据：{draft.keys.map((key) =>
                desk.choices.find((item) => item.key === key)?.title).filter(Boolean).join('、')}</p>
              {desk.projectState === 'check' && <p className="comment-warn">项目已建，主稿为空或尚未核实，请复制正文后进入创作室检查。</p>}
              {desk.projectState === 'changed' && <p className="comment-note">项目主稿已另行编辑，此处仅展示当时的候选。</p>}
              {desk.projectState === 'missing' && <p className="comment-warn">原项目已移除。候选仍可复制或重新起稿。</p>}
              {desk.stale && !draft.projectId && <p className="comment-warn" role="alert">原稿已变化。可复制旧候选，重新生成后才能立项。</p>}
              <label>项目标题
                <input className="input" aria-label="候选项目标题" value={title} readOnly={disabled || Boolean(draft.projectId)}
                  onChange={(event) => setTitle(event.target.value)} />
              </label>
              <label>口播正文 · {lengthOf(script)} 字
                <textarea className="textarea" rows={9} aria-label="口播候选正文" value={script}
                  readOnly={disabled || Boolean(draft.projectId)} onChange={(event) => setScript(event.target.value)} />
              </label>
              {!valid && <p className="comment-warn">请填写标题（最多 100 字）和正文（最多 8000 字）。</p>}
              <div className="comment-actions">
                {draft.projectId ? (
                  <Button variant="primary" disabled={disabled || !desk.projects.some((p) => p.id === draft.projectId)}
                    onClick={() => openStudio(draft.projectId!)}>去创作室核对</Button>
                ) : (
                  <Button variant="primary" disabled={!ready || !valid || desk.stale}
                    onClick={() => setDialog('project')}>预览并立项</Button>
                )}
                <Button variant="secondary" disabled={disabled || !script.trim()} onClick={() =>
                  void run('copy', async () => { await navigator.clipboard.writeText(script); setNotice('已复制当前候选正文。'); })}>
                  复制正文
                </Button>
              </div>
              <p className="text-xs muted">{draft.projectId ? '这里保留的是候选，不会覆盖已建项目的最新主稿。'
                : dirty ? '你改过这份候选。确认立项才会保存修改；重载前请先复制。'
                : '候选已在本地保留。立项确认前不会创建项目或写入主稿。'}</p>
            </> : <div className="comment-empty">
              <strong>先选择想回应的问题</strong>
              <p>选中 1 到 5 条线索，查看候选后再决定是否创建项目。</p>
            </div>}
          </section>
        </div>}
      </>}
      {dialog && <Modal
        testId="comment-confirm"
        title={dialog === 'project' ? '创建项目并写入主稿？' : dialog === 'reload' ? '重载会放弃本次修改' : '替换上一次候选？'}
        onClose={() => { if (!busy) setDialog(null); }}
        footer={<>
          <Button variant="ghost" disabled={disabled} onClick={() => setDialog(null)}>取消</Button>
          <Button variant="primary" disabled={disabled}
            onClick={() => {
              if (dialog === 'project') void confirm();
              else if (dialog === 'reload') void reload();
              else void generate(dialog);
            }}>
            {busy === 'project' ? '正在立项…' : dialog === 'project' ? '确认立项' : dialog === 'reload' ? '放弃修改并重载' : '确认替换'}
          </Button>
        </>}>
        {dialog === 'project' ? <>
          <strong className="comment-preview-title">{title.trim()}</strong>
          <div className="comment-preview">{script}</div>
          <p className="text-xs muted">只会新建一个项目并写入上面的正文，不改原视频稿件，不自动发布。</p>
        </> : (
          <p className="text-sm">{dialog === 'reload' ? '重载会恢复已保留的候选，编辑中的文字不会保存。'
            : dialog === 'analyze' ? '重新分析成功后会替换现有分析和候选，已建项目不受影响。请先复制需要保留的正文。'
            : '生成成功后会替换当前候选，已建项目不受影响。请先复制需要保留的正文。'}</p>
        )}
      </Modal>}
    </section>
  );
}
