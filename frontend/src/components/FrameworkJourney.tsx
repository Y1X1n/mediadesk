import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { CopyFrameworkDto, FrameworkGenerateResultDto, ProjectDto } from '../shared/types';
import { useApp } from '../state/AppContext';
import { ApiError, errorMessage, unwrap } from '../lib/api';
import { beginScriptWrite, pendingScriptWrite } from '../lib/scriptDraft';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { ScriptRhythm } from './ScriptRhythm';

type Work = {
  account: string;
  facts: Record<string, string>;
  preview?: FrameworkGenerateResultDto;
  choice: number;
};
type Memory = {
  items: Map<string, Work>;
  last: Map<string, { project: string; active: string | null }>;
};
const windows = new WeakMap<object, Memory>();
const blank = (): Work => ({ account: '', facts: {}, choice: 0 });

// Never cache facts under a template alone. A project, its owning account,
// the workspace and the exact version of its template must all match.
function cacheKey(root: string, f: CopyFrameworkDto, p: ProjectDto) {
  return JSON.stringify([root, p.id, p.accountId, p.createdAt, f.id, f.updatedAt]);
}

export function FrameworkJourney({
  framework,
  onClose,
  onApplied,
}: {
  framework: CopyFrameworkDto;
  onClose: () => void;
  onApplied: () => Promise<void>;
}): ReactNode {
  const {
    accounts,
    projects,
    scriptDrafts,
    activeProjectId,
    openShortCopy,
    refreshProjects,
    markScriptChanged,
    info,
    setPage,
    setNewProjectOpen,
  } = useApp();
  const root = info?.engine.workspaceRoot ?? '';
  const drafts = scriptDrafts.current;
  const [memory] = useState<Memory>(() => {
    const cache = windows.get(drafts) ?? { items: new Map(), last: new Map() };
    windows.set(drafts, cache);
    return cache;
  });
  const [projectId, setProjectId] = useState(() => {
    const last = memory.last.get(framework.id);
    const target = last && last.active === activeProjectId ? last.project : activeProjectId;
    return projects.find((p) => p.id === target)?.id ?? '';
  });
  const project = projects.find((p) => p.id === projectId);
  const cache = project ? cacheKey(root, framework, project) : '';
  const restore = (target?: ProjectDto): Work => {
    if (!target) return blank();
    const saved = memory.items.get(cacheKey(root, framework, target));
    if (saved) return saved;
    const facts = Object.fromEntries(
      framework.requiredFacts.map((fact) => {
        const value =
          target.frameworkId === framework.id ? target.factInputs?.[fact.key] : undefined;
        return [fact.key, typeof value === 'string' ? value : ''];
      }),
    );
    return { ...blank(), facts };
  };
  const [work, setWork] = useState<Work>(() => restore(project));
  const [stage, setStage] = useState<'facts' | 'review' | 'candidates' | 'approve' | 'done'>(() =>
    work.preview ? 'candidates' : 'facts',
  );
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [failure, setFailure] = useState('');
  const [receipt, setReceipt] = useState('');
  const [expired, setExpired] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const preview = work.preview;
  const selected = preview?.versions[work.choice];
  const persona = accounts.find((a) => a.id === (work.account || project?.accountId));
  const personaMissing = !!(work.account || project?.accountId) && !persona;
  const isBlocked = (id: string) => drafts.has(id) || !!pendingScriptWrite(drafts, id);
  const blocked = !busy && !!projectId && isBlocked(projectId);
  const missing = framework.requiredFacts.filter((f) => f.required && !work.facts[f.key]?.trim());
  const ready = !!project && !blocked && !personaMissing && !missing.length;
  const update = (next: Work): void => {
    if (cache) memory.items.set(cache, next);
    setWork(next);
  };
  const switchProject = (id: string) => {
    const next = restore(projects.find((p) => p.id === id));
    setProjectId(id);
    setFailure('');
    setWork(next);
    if (next.preview) setStage('candidates');
  };
  useEffect(() => {
    if (projectId) memory.last.set(framework.id, { project: projectId, active: activeProjectId });
  }, [memory, framework.id, projectId, activeProjectId]);
  useEffect(() => {
    if (stage === 'facts') return;
    const h = heading.current;
    h?.focus({ preventScroll: true });
    h?.closest('.modal-body')?.scrollTo(0, 0);
  }, [stage]);
  useEffect(() => {
    if (!preview) {
      setExpired(false);
      return;
    }
    const left = Date.parse(preview.expiresAt) - Date.now();
    setExpired(!(left > 0));
    if (left > 0) {
      const timer = window.setTimeout(() => setExpired(true), left);
      return () => window.clearTimeout(timer);
    }
  }, [preview]);
  const close = () => {
    if (pending.current) return;
    if (stage === 'approve') {
      setStage('candidates');
      return;
    }
    if (stage === 'review') {
      setStage('facts');
      return;
    }
    onClose();
  };
  const recover = (error: unknown) => {
    if (error instanceof ApiError && error.code === 'ERR_CONFLICT') setExpired(true);
    setFailure(errorMessage(error));
  };
  const generate = async () => {
    if (!project || stage !== 'review' || !ready || pending.current || isBlocked(projectId)) return;
    pending.current = true;
    setBusy(true);
    setFailure('');
    try {
      const result = await unwrap(
        window.mediadesk.frameworks.generate({
          projectId,
          frameworkId: framework.id,
          ...(work.account ? { accountId: work.account } : {}),
          facts: Object.fromEntries(
            framework.requiredFacts.map((f) => [f.key, work.facts[f.key]?.trim() ?? '']),
          ),
        }),
      );
      if (
        result.projectId !== projectId ||
        result.frameworkId !== framework.id ||
        result.versions.length !== 3 ||
        !result.previewId
      )
        throw Error('候选与项目不匹配，请重新核对。');
      update({ ...work, preview: result, choice: 0 });
      setStage('candidates');
    } catch (error) {
      recover(error);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const apply = async () => {
    if (
      !preview ||
      !project ||
      !selected ||
      stage !== 'approve' ||
      pending.current ||
      isBlocked(projectId) ||
      preview.projectId !== projectId ||
      preview.frameworkId !== framework.id ||
      !ready ||
      expired
    )
      return;
    const unlock = beginScriptWrite(drafts, projectId);
    if (!unlock) return;
    pending.current = true;
    setBusy(true);
    setFailure('');
    try {
      const saved = await unwrap(
        window.mediadesk.frameworks.apply({
          projectId,
          frameworkId: framework.id,
          previewId: preview.previewId,
          choice: work.choice,
          confirmed: true,
        }),
      );
      if (!saved.saved || saved.projectId !== projectId || saved.choice !== work.choice)
        throw Error('无法核对保存结果，请先检查主稿。');
      setReceipt(
        '第 ' +
          (work.choice + 1) +
          ' 版已设为「' +
          project.title +
          '」的主稿。三个版本已保留。' +
          (saved.backup ? '原稿可从创作室的版本记录找回。' : ''),
      );
      // Retain the project's own facts and role, but never replay a spent approval.
      update({ ...work, preview: undefined });
      setStage('done');
      markScriptChanged();
      const refreshed = await Promise.allSettled([refreshProjects(), onApplied()]);
      if (refreshed.some((r) => r.status === 'rejected'))
        setFailure('主稿已经保存，项目列表刷新失败，请稍后刷新。');
    } catch (error) {
      recover(error);
      setStage('candidates');
    } finally {
      unlock();
      pending.current = false;
      setBusy(false);
    }
  };
  const editing = stage === 'facts';
  const reviewing = stage === 'review';
  const confirming = stage === 'approve';
  const done = stage === 'done';
  const backToFacts = () => {
    setFailure('');
    setStage('facts');
  };
  const personaText = persona?.name ?? (personaMissing ? '人设不可用' : '未关联 · 使用通用口吻');
  const roleScope = work.account ? '仅本次使用，不改项目归属' : '随项目';
  const title = done
    ? '已写入主稿'
    : editing
      ? '填写事实'
      : reviewing
        ? '核对生成内容'
        : confirming
          ? '确认写入主稿'
          : '选择候选版本';
  const newProject = () => {
    setPage('workspace');
    setNewProjectOpen(true);
  };
  return (
    <Modal
      testId="framework-generator"
      title={title + ' · ' + framework.name}
      onClose={close}
      footer={
        <>
          {done ? (
            <>
              <Button onClick={onClose} disabled={busy}>
                返回框架库
              </Button>
              <Button
                id="open-generated"
                variant="primary"
                disabled={busy}
                onClick={() => openShortCopy(projectId)}
              >
                打开生成的主稿
              </Button>
            </>
          ) : !projects.length ? (
            <Button variant="primary" onClick={newProject}>
              去新建项目
            </Button>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={close}>
                {confirming ? '返回选稿' : reviewing ? '返回修改' : '稍后继续'}
              </Button>
              {blocked ? (
                <Button variant="primary" disabled={busy} onClick={() => openShortCopy(projectId)}>
                  先处理未保存的稿件
                </Button>
              ) : editing ? (
                <>
                  {preview && (
                    <Button disabled={busy} onClick={() => setStage('candidates')}>
                      查看上次候选
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    disabled={busy || !ready}
                    onClick={() => {
                      setFailure('');
                      setStage('review');
                    }}
                  >
                    核对后生成
                  </Button>
                </>
              ) : reviewing ? (
                <Button variant="primary" disabled={busy || !ready} onClick={() => void generate()}>
                  {busy ? '正在生成…' : '确认生成 3 版候选'}
                </Button>
              ) : confirming ? (
                <Button
                  variant="primary"
                  disabled={busy || expired || !ready}
                  onClick={() => void apply()}
                >
                  {busy ? '写入中…' : '确认写入第 ' + (work.choice + 1) + ' 版'}
                </Button>
              ) : (
                <>
                  <Button disabled={busy} onClick={backToFacts}>
                    修改事实
                  </Button>
                  <Button
                    variant="primary"
                    disabled={busy || expired || !ready}
                    onClick={() => {
                      setFailure('');
                      setStage('approve');
                    }}
                  >
                    采用第 {work.choice + 1} 版
                  </Button>
                </>
              )}
            </>
          )}
        </>
      }
    >
      <div className="framework-composer">
        <h3 ref={heading} tabIndex={-1} className="fw-flow-title">
          {done
            ? '主稿与版本记录已更新'
            : editing
              ? '1 / 3　选择目标，填写真实素材'
              : reviewing
                ? '2 / 3　确认本次模型输入'
                : confirming
                  ? '3 / 3　写入前最后核对'
                  : '3 / 3　比较三版，决定是否写入'}
        </h3>
        {failure && (
          <p className="fw-failure" role="alert">
            {failure}
          </p>
        )}
        {done ? (
          <p role="status">{receipt}</p>
        ) : !projects.length ? (
          <p>先新建一个项目，再回到这套框架。不会自动生成文案。</p>
        ) : (
          <>
            {editing ? (
              <>
                <ScriptRhythm slots={framework.slots} />
                <div className="form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor="framework-project">
                      目标项目
                    </label>
                    <select
                      id="framework-project"
                      className="select"
                      required
                      value={projectId}
                      onChange={(e) => switchProject(e.target.value)}
                    >
                      <option value="">请选择项目</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="framework-persona">
                      本次写作人设
                    </label>
                    <select
                      id="framework-persona"
                      className="select"
                      disabled={!project}
                      value={work.account}
                      onChange={(e) =>
                        update({ ...work, account: e.target.value, preview: undefined })
                      }
                    >
                      <option value="">
                        {project?.accountId
                          ? '项目人设 · ' +
                            (accounts.find((a) => a.id === project.accountId)?.name ?? '已失效')
                          : '通用口吻 · 未关联'}
                      </option>
                      {accounts
                        .filter((a) => a.id !== project?.accountId)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
                <p className="framework-meta-line">
                  {personaText} · {roleScope}
                  {persona?.roleDesc ? ' · ' + persona.roleDesc : ''}
                </p>
              </>
            ) : (
              <div className="fw-summary">
                <strong>{project?.title ?? '目标已不可用'}</strong>
                <span>
                  {personaText} · {roleScope}
                </span>
              </div>
            )}
            {blocked ? (
              <p className="framework-note" role="alert">
                「{project?.title}
                」有未保存的修改或待处理的旧稿，请先回到创作台处理。本页不会覆盖它。
              </p>
            ) : personaMissing ? (
              <p className="framework-note">人设已不可用。请重新选择。</p>
            ) : null}
            {editing && (
              <>
                <p className="text-sm muted" role="status">
                  {!project
                    ? '先选项目。切换项目时，事实与人设会分别保留。'
                    : missing.length
                      ? '还需填写 ' + missing.length + ' 项必填事实。'
                      : '必填事实已齐，可核对后生成。'}{' '}
                  关闭窗口前请妥善留存，候选仅在本次会话中保留。
                </p>
                <div className="framework-facts">
                  {framework.requiredFacts.map((fact, i) => (
                    <div className="field" key={fact.key}>
                      <label className="field-label" htmlFor={'source-fact-' + i}>
                        {fact.label}
                        {fact.required ? ' · 必填' : ' · 可选'}
                      </label>
                      <textarea
                        id={'source-fact-' + i}
                        className="textarea"
                        rows={2}
                        disabled={!project}
                        required={fact.required}
                        placeholder={fact.placeholder}
                        value={work.facts[fact.key] ?? ''}
                        onChange={(e) =>
                          update({
                            ...work,
                            preview: undefined,
                            facts: { ...work.facts, [fact.key]: e.target.value },
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {reviewing && (
              <>
                <p className="framework-note">
                  将向当前模型发送框架、项目标题与目标、所选人设和以下事实。生成仅供选稿，不会更改主稿。
                </p>
                <dl className="fw-review">
                  {framework.requiredFacts.map((f) => (
                    <div key={f.key}>
                      <dt>{f.label}</dt>
                      <dd>{work.facts[f.key]?.trim() || '未填写'}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            {!reviewing && !editing && preview && selected && (
              <>
                {expired ? (
                  <p className="fw-failure" role="alert">
                    候选已失效。可先复制正文，再修改事实并重新生成。
                  </p>
                ) : confirming ? (
                  <p className="framework-note" role="alert">
                    确认后，第 {work.choice + 1} 版将
                    {preview.hadScript ? '替换当前主稿，原稿会先备份' : '写入空白主稿'}
                    。三版均会存入版本记录。
                  </p>
                ) : (
                  <p className="framework-meta-line">
                    主稿尚未改动。候选在本窗口保留至{' '}
                    {new Date(preview.expiresAt).toLocaleTimeString()}。
                  </p>
                )}
                {!confirming && (
                  <div className="fw-choices" role="group" aria-label="候选版本">
                    {preview.versions.map((v, i) => (
                      <button
                        type="button"
                        aria-pressed={work.choice === i}
                        key={i}
                        onClick={() => update({ ...work, choice: i })}
                      >
                        <b>
                          第 {i + 1} 版 · {v.label}
                        </b>
                        <span>{v.charCount} 字</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="fw-candidate" role="region" aria-label="候选正文" tabIndex={0}>
                  {selected.fullText}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
