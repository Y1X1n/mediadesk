import type { ReactNode } from 'react';
import { useCallback, useEffect, useState, useRef } from 'react';
import type { ComplianceHitDto, ViralScoreDto } from '../shared/types';
import { STAGE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Icon } from '../components/Icons';
import { PreviousDrafts } from '../components/PreviousDrafts';
import {
  recoverScript,
  rememberScript,
  sameScript,
  scriptSaveDecision,
  finishSave,
  pendingScriptWrite,
  beginScriptWrite,
} from '../lib/scriptDraft';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { TeleprompterModal } from '../components/TeleprompterModal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

const STEPS = [
  { key: 'input', label: '输入' },
  { key: 'rewrite', label: '改写' },
  { key: 'compliance', label: '合规' },
  { key: 'score', label: '打分' },
  { key: 'final', label: '定稿' },
] as const;

function Radar({ score }: { score: ViralScoreDto }): ReactNode {
  const dims = [
    { label: '钩子', value: score.dimensions.hookPower.score },
    { label: '密度', value: score.dimensions.infoDensity.score },
    { label: '情绪', value: score.dimensions.emotionArc.score },
    { label: '口语', value: score.dimensions.oralFluency.score },
    { label: '转化', value: score.dimensions.conversionCta.score },
  ];
  const center = 150;
  const radius = 110;
  const point = (index: number, value: number): [number, number] => {
    const angle = (Math.PI * 2 * index) / 5 - Math.PI / 2;
    const r = (value / 100) * radius;
    return [center + Math.cos(angle) * r, center + Math.sin(angle) * r];
  };
  const polygon = dims.map((dim, index) => point(index, dim.value * 5).join(',')).join(' ');
  return (
    <svg
      viewBox="0 0 300 300"
      role="img"
      aria-label={'五维评分，单项满分 20：' + dims.map((d) => d.label + ' ' + d.value).join('，')}
      width="300"
      height="300"
      data-testid="viral-radar"
    >
      {[0.25, 0.5, 0.75, 1].map((ratio) => (
        <polygon
          key={ratio}
          points={dims.map((_, index) => point(index, ratio * 100).join(',')).join(' ')}
          fill="none"
          stroke="rgba(15,23,42,0.1)"
        />
      ))}
      {dims.map((dim, index) => {
        const [x, y] = point(index, 100);
        return (
          <line key={dim.label} x1={center} y1={center} x2={x} y2={y} stroke="rgba(15,23,42,0.1)" />
        );
      })}
      <polygon
        points={polygon}
        fill="rgba(67,151,96,0.16)"
        stroke="var(--md-spark)"
        strokeWidth="2"
      />
      {dims.map((dim, index) => {
        const [x, y] = point(index, 118);
        return (
          <text
            key={dim.label}
            x={x}
            y={y}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize="11"
            fill="#475569"
          >
            {dim.label} {dim.value}
          </text>
        );
      })}
    </svg>
  );
}

export function ShortVideoCopyPage(): ReactNode {
  const { activeAccountId, info } = useApp();
  // A late response for a different filter must not update the next editor.
  return <CopyEditor key={JSON.stringify([info?.engine.workspaceRoot, activeAccountId])} />;
}

function CopyEditor(): ReactNode {
  const {
    visibleProjects: projects,
    activeAccountId,
    refreshProjects,
    setPage,
    setActiveProjectId,
    activeProjectId,
    scriptRevision,
    scriptDrafts,
    openStudio,
  } = useApp();
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const project = projects.find((item) => item.id === selectedId) ?? null;
  const [savedContent, setSavedContent] = useState('');
  const [previousDrafts, setPreviousDrafts] = useState<string[]>([]);
  const [backupReady, setBackupReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const loadSequence = useRef(0);
  const [content, setContent] = useState('');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [step, setStep] = useState<(typeof STEPS)[number]['key']>('input');
  const [hits, setHits] = useState<ComplianceHitDto[]>([]);
  const [scannedContent, setScannedContent] = useState('');
  const [reviewHits, setReviewHits] = useState<ComplianceHitDto[] | null>(null);
  const [undoPath, setUndoPath] = useState<string | null>(null);
  const directFixes = hits.filter((hit) => !hit.manualOnly).map((hit) => hit.id);
  const [viral, setViral] = useState<ViralScoreDto | null>(null);
  const [prep, setPrep] = useState<{ teleprompter: string; shotList: string } | null>(null);
  const [showPrompter, setShowPrompter] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<'cards' | 'table'>('cards');

  const loadProject = useCallback(
    async (id: string) => {
      const seq = ++loadSequence.current;
      setShowPrompter(false);
      setBusy('load');
      setFailed(false);
      setSelectedId(null);
      try {
        const pending = pendingScriptWrite(scriptDrafts.current, id);
        if (pending) await pending;
        if (seq !== loadSequence.current) return;
        const [script, state, existingPrep] = await Promise.all([
          unwrap(window.mediadesk.script.read(id)),
          unwrap(window.mediadesk.copy.state(id)),
          unwrap(window.mediadesk.writing.readPrepDocs(id)),
        ]);
        if (seq !== loadSequence.current) return;
        const draft = recoverScript(scriptDrafts.current.get(id), script);
        const dirty = draft.content !== script.content;
        setContent(draft.content);
        setPreviousDrafts(draft.previous);
        setSavedContent(script.content);
        setUpdatedAt(script.updatedAt);
        setConflict(false);
        setSelectedId(id);
        setStep(dirty ? 'input' : state.step);
        setViral(dirty ? null : state.viralScore);
        setHits(dirty ? [] : (state.compliance?.hits ?? []));
        setScannedContent(!dirty && state.compliance ? script.content : '');
        setReviewHits(null);
        setUndoPath(null);
        setPrep(!dirty && existingPrep?.current ? existingPrep : null);
        setActiveProjectId(id);
      } catch (error) {
        if (seq === loadSequence.current) {
          setFailed(true);
          toast.notify(errorMessage(error), 'error');
        }
      } finally {
        if (seq === loadSequence.current) setBusy(null);
      }
    },
    [toast, scriptDrafts, setActiveProjectId],
  );

  const createProject = async (): Promise<void> => {
    setBusy('new');
    try {
      const created = await unwrap(
        window.mediadesk.projects.create({
          title: '短视频文案 ' + new Date().toLocaleDateString('zh-CN'),
          accountId: activeAccountId === 'all' ? null : activeAccountId,
        }),
      );
      await refreshProjects();
      setActiveProjectId(created.id);
      toast.notify('已新建短视频文案项目。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const targetId = projects.find((p) => p.id === activeProjectId)?.id ?? projects[0]?.id;
  useEffect(() => {
    if (targetId) void loadProject(targetId);
    return () => {
      loadSequence.current++;
    };
  }, [targetId, scriptRevision, loadProject]);

  useEffect(() => {
    if (!selectedId) return;
    const ready = rememberScript(
      scriptDrafts.current,
      selectedId,
      content,
      savedContent,
      updatedAt,
      previousDrafts,
      true,
    );
    setBackupReady(ready);
  }, [selectedId, content, savedContent, updatedAt, previousDrafts, scriptDrafts]);
  const changed = content !== savedContent;
  const requireSaved = (): boolean => {
    if (!changed && !conflict) return true;
    toast.notify(
      conflict ? '主稿已在其他地方更新，请先处理冲突。' : '请先保存主稿，避免使用旧版本。',
      'info',
    );
    document.getElementById('writer-save')?.focus();
    return false;
  };
  const editDraft = (value: string): void => {
    setContent(value);
    setUndoPath(null);
    setReviewHits(null);
    setViral(null);
    setPrep(null);
    setHits([]);
    setScannedContent('');
  };
  const reportConflict = (): void => {
    setViral(null);
    setPrep(null);
    setReviewHits(null);
    setUndoPath(null);
    setHits([]);
    setScannedContent('');
    setConflict(true);
    toast.notify('主稿已在别处更新。请重新读取后继续。', 'error');
  };
  const matchesDisk = async (id: string): Promise<boolean> => {
    const disk = await unwrap(window.mediadesk.script.read(id));
    if (!sameScript(disk, savedContent, updatedAt)) {
      reportConflict();
      return false;
    }
    return true;
  };
  const reportAnalysisError = async (id: string, error: unknown): Promise<void> => {
    // A model may finish after another editor has changed the manuscript.
    // Turn that into a visible reload action, not just a transient toast.
    if (await matchesDisk(id).catch(() => true)) toast.notify(errorMessage(error), 'error');
  };
  const syncScript = async (id: string): Promise<string> => {
    const disk = await unwrap(window.mediadesk.script.read(id));
    setUpdatedAt(disk.updatedAt);
    setSavedContent(disk.content);
    editDraft(disk.content);
    setConflict(false);
    return disk.content;
  };
  const save = async (nextStep?: (typeof STEPS)[number]['key']): Promise<boolean> => {
    if (!project || busy) return false;
    const done = beginScriptWrite(scriptDrafts.current, project.id);
    if (!done) return false;
    setBusy('save');
    try {
      const disk = await unwrap(window.mediadesk.script.read(project.id));
      const decision = scriptSaveDecision(disk, content, savedContent, updatedAt);
      if (decision === 'conflict') {
        reportConflict();
        return false;
      }
      let writtenAt = disk.updatedAt;
      if (decision === 'write') {
        const result = await unwrap(
          window.mediadesk.script.save({
            projectId: project.id,
            content,
            expectedUpdatedAt: updatedAt,
            origin: 'human',
            label: '人工保存',
          }),
        );
        if (!result.saved) {
          reportConflict();
          return false;
        }
        writtenAt = result.updatedAt;
      }
      finishSave(scriptDrafts.current, project.id, content, writtenAt, savedContent);
      done(); // Do not register our persisted text as a new edit during the project refresh.
      setUpdatedAt(writtenAt);
      setSavedContent(content);
      setConflict(false);
      if (nextStep) {
        const state = await unwrap(window.mediadesk.copy.setStep(project.id, nextStep, content));
        setStep(state.step);
        if (nextStep === 'compliance') {
          const checked = await unwrap(
            window.mediadesk.copy.scan({ projectId: project.id, text: content, useAi: false }),
          );
          setScannedContent(checked.content);
          setHits(checked.hits ?? []);
        }
      }
      await refreshProjects();
      if (decision === 'matched' && (changed || !nextStep)) {
        toast.notify('已核对磁盘，主稿与当前文案一致，没有重复写入。', 'success');
      } else if (!nextStep) {
        toast.notify('主稿已保存。', 'success');
      }
      return true;
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      return false;
    } finally {
      done();
      setBusy(null);
    }
  };

  const rewrite = async (): Promise<void> => {
    if (project === null || !content.trim()) return;
    setBusy('rewrite');
    try {
      const result = await unwrap(window.mediadesk.writing.deaiRewrite(project.id, content));
      editDraft(result.text);
      const state = await unwrap(window.mediadesk.copy.setStep(project.id, 'rewrite'));
      setStep(state.step);
      toast.notify(`已生成改写版本「${result.version.label}」，确认后可继续。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const scan = async (useAi: boolean, review = false): Promise<void> => {
    if (!project || busy) return;
    if (!content.trim()) {
      toast.notify('主稿还是空的，请先写入口播文案。', 'info');
      return;
    }
    if (review && !requireSaved()) return;
    setBusy('scan');
    try {
      if (!changed && !(await matchesDisk(project.id))) return;
      const result = await unwrap(
        window.mediadesk.copy.scan({ projectId: project.id, text: content, useAi }),
      );
      if (result.content !== content || (!changed && !(await matchesDisk(project.id)))) return;
      const found = result.hits ?? [];
      setHits(found);
      setScannedContent(content);
      if (review) {
        setReviewHits(found);
        return;
      }
      if (!changed) await unwrap(window.mediadesk.copy.setStep(project.id, 'compliance', content));
      setStep('compliance');
      if (useAi && !result.aiUsed && found.length) {
        toast.notify('AI 复核不可用，已保留本地扫描结果。', 'info');
      } else {
        toast.notify(
          found.length ? `命中 ${found.length} 处${result.aiUsed ? '（含 AI 语境复核）' : ''}。` : '本次扫描未命中风险项。',
          found.length ? 'info' : 'success',
        );
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const repair = async (fixIds: string[], undo = false): Promise<void> => {
    if (!project || !requireSaved() || (!undo && (!fixIds.length || scannedContent !== content))) return;
    const done = beginScriptWrite(scriptDrafts.current, project.id);
    if (!done) return;
    setBusy('fix');
    try {
      if (!(await matchesDisk(project.id))) return;
      let message: string;
      let backup: string | null = null;
      let repaired: string | null = null;
      if (undo) {
        if (!undoPath) return;
        const result = await unwrap(window.mediadesk.script.applyVersion(project.id, undoPath, content));
        if (!result.saved) return reportConflict();
        message = '已恢复本次修复前的主稿。';
      } else {
        const result = await unwrap(
          window.mediadesk.copy.applyFixes({ projectId: project.id, content, fixIds }),
        );
        if (!result.saved) return reportConflict();
        backup = result.backupRelPath;
        repaired = result.content;
        message = `已处理 ${result.applied} 处，修复前的主稿已保留在历史版本。`;
      }
      done();
      const latest = await syncScript(project.id);
      if (repaired !== null && repaired !== latest) return reportConflict();
      setUndoPath(backup);
      const checked = await unwrap(
        window.mediadesk.copy.scan({ projectId: project.id, text: latest, useAi: false }),
      );
      await unwrap(window.mediadesk.copy.setStep(project.id, 'compliance', latest));
      setScannedContent(checked.content);
      setHits(checked.hits ?? []);
      await refreshProjects();
      toast.notify(message, 'success');
    } catch (error) {
      await reportAnalysisError(project.id, error);
    } finally {
      done();
      setBusy(null);
    }
  };

  const score = async (): Promise<void> => {
    if (!project || !requireSaved()) return;
    setBusy('score');
    setViral(null);
    try {
      if (!(await matchesDisk(project.id))) return;
      const result = await unwrap(window.mediadesk.copy.score(project.id, content));
      if (!(await matchesDisk(project.id))) return;
      await unwrap(window.mediadesk.copy.setStep(project.id, 'score', content));
      setViral(result);
      setStep('score');
      toast.notify(`爆款分 ${result.totalScore} · ${result.gradeLabel}`, 'success');
    } catch (error) {
      await reportAnalysisError(project.id, error);
    } finally {
      setBusy(null);
    }
  };

  const optimize = async (): Promise<void> => {
    if (!project || !requireSaved()) return;
    const done = beginScriptWrite(scriptDrafts.current, project.id);
    if (!done) return;
    setBusy('optimize');
    try {
      if (!(await matchesDisk(project.id))) return;
      const result = await unwrap(window.mediadesk.copy.optimize(project.id, content));
      done();
      if ((await syncScript(project.id)) !== result.text) return reportConflict();
      await unwrap(window.mediadesk.copy.setStep(project.id, 'score', result.text));
      setViral(result.score);
      await refreshProjects();
      if (result.score) toast.notify(`优化版本已保存：${result.version.label}。`, 'success');
      else toast.notify('优化稿已保存，但重新评分未成功。请再试一次打分。', 'info');
    } catch (error) {
      setViral(null);
      await reportAnalysisError(project.id, error);
    } finally {
      done();
      setBusy(null);
    }
  };

  const prepDocs = async (): Promise<void> => {
    if (!project || !requireSaved()) return;
    setBusy('prep');
    try {
      if (!(await matchesDisk(project.id))) return;
      const result = await unwrap(window.mediadesk.writing.prepDocs(project.id, content));
      if (!(await matchesDisk(project.id))) return;
      setPrep(result);
      toast.notify('提词稿与拍摄清单已生成。', 'success');
    } catch (error) {
      setPrep(null);
      await reportAnalysisError(project.id, error);
    } finally {
      setBusy(null);
    }
  };

  const openPrompter = async (): Promise<void> => {
    if (!project || !requireSaved()) return;
    const seq = loadSequence.current;
    try {
      const [docs, disk] = await Promise.all([
        unwrap(window.mediadesk.writing.readPrepDocs(project.id)),
        unwrap(window.mediadesk.script.read(project.id)),
      ]);
      if (seq !== loadSequence.current) return;
      if (!sameScript(disk, savedContent, updatedAt)) return reportConflict();
      if (!docs.current || !docs.teleprompter.trim()) {
        setPrep(null);
        toast.notify('提词稿与当前主稿不匹配，请重新生成。', 'info');
        return;
      }
      setPrep(docs);
      setShowPrompter(true);
    } catch (error) {
      if (seq === loadSequence.current) toast.notify(errorMessage(error), 'error');
    }
  };

  const highlightSegments = (): ReactNode[] => {
    if (scannedContent.length === 0 || hits.length === 0) {
      return [<span key="plain">{content}</span>];
    }
    // Go returns rune (Unicode code point) offsets rather than UTF-16 indexes.
    const runes = Array.from(scannedContent);
    const sorted = [...hits].sort((a, b) => a.start - b.start);
    const nodes: ReactNode[] = [];
    let cursor = 0;
    sorted.forEach((hit) => {
      if (hit.start > cursor)
        nodes.push(<span key={`t-${cursor}`}>{runes.slice(cursor, hit.start).join('')}</span>);
      nodes.push(
        <mark
          key={hit.id}
          className={hit.severity === 'high' ? 'compliance-high' : 'compliance-medium'}
          title={`${hit.category}：${hit.reason}`}
        >
          {runes.slice(hit.start, hit.end).join('')}
        </mark>,
      );
      cursor = hit.end;
    });
    if (cursor < runes.length) nodes.push(<span key="tail">{runes.slice(cursor).join('')}</span>);
    return nodes;
  };

  const sendTo = async (target: 'media' | 'publish' | 'wechat'): Promise<void> => {
    if (!project || !requireSaved()) return;
    const seq = loadSequence.current;
    try {
      if (!(await matchesDisk(project.id)) || seq !== loadSequence.current) return;
      setActiveProjectId(project.id);
      setPage(target);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const switchProject = (id: string): void => {
    if (id === targetId && !selectedId) void loadProject(id);
    else setActiveProjectId(id);
  };

  useEffect(() => {
    if (selectedId && !busy && document.activeElement === document.body) {
      (document.getElementById('script-draft') ?? document.getElementById('workspace-main'))?.focus(
        { preventScroll: true },
      );
    }
  }, [selectedId, busy]);
  return (
    <div data-testid="page-shortcopy" className="writer-page">
      <PageHeader
        title="短视频创作台"
        subtitle="从口播初稿到拍摄清单，随时切换创作步骤。"
        actions={
          <Button
            variant="primary"
            data-testid="shortcopy-new-project"
            disabled={busy !== null}
            onClick={() => void createProject()}
          >
            <Icon name="plus" size={17} /> 新建短视频项目
          </Button>
        }
      />
      <div className="page-canvas writer-layout">
        <aside className="creator-list" aria-label="文案项目">
          <div className="writer-projects-head">
            <h2>
              文案项目 <span className="tabular-nums">{projects.length}</span>
            </h2>
            <div className="view-toggle" role="group" aria-label="项目显示方式">
              {(['cards', 'table'] as const).map((mode) => (
                <button
                  type="button"
                  key={mode}
                  className={view === mode ? 'is-active' : ''}
                  aria-label={mode === 'cards' ? '项目卡片' : '项目表格'}
                  title={mode === 'cards' ? '卡片' : '表格'}
                  aria-pressed={view === mode}
                  onClick={() => setView(mode)}
                >
                  <Icon name={mode === 'cards' ? 'grid' : 'list'} size={15} />
                </button>
              ))}
            </div>
          </div>
          {projects.length === 0 ? (
            <div className="writer-projects-empty">新建的文案会出现在这里。</div>
          ) : view === 'cards' ? (
            projects.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`creator-item${item.id === selectedId ? ' is-active' : ''}`}
                aria-current={item.id === selectedId ? 'true' : undefined}
                disabled={busy !== null && busy !== 'load'}
                onClick={() => switchProject(item.id)}
              >
                <span className="creator-item-main">
                  <span className="creator-name">{item.title}</span>
                  <span className="creator-meta">
                    <span>{STAGE_LABELS[item.stage]}</span> {item.charCount} 字
                  </span>
                  <span className="creator-meta">{formatDateTime(item.updatedAt)}</span>
                </span>
              </button>
            ))
          ) : (
            <table className="writer-table">
              <thead>
                <tr>
                  <th scope="col">项目</th>
                  <th scope="col">字数</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <button
                        type="button"
                        aria-current={item.id === selectedId ? 'true' : undefined}
                        disabled={busy !== null && busy !== 'load'}
                        onClick={() => switchProject(item.id)}
                      >
                        {item.title}
                      </button>
                    </td>
                    <td>{item.charCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </aside>
        <section className="creator-detail" aria-label="文案编辑" aria-busy={busy !== null}>
          {failed && targetId ? (
            <EmptyState
              icon="alert"
              title="暂时无法读取这个项目"
              action={<Button onClick={() => void loadProject(targetId)}>重新读取</Button>}
            />
          ) : busy === 'load' && project === null ? (
            <div role="status">正在读取主稿…</div>
          ) : project === null ? (
            <EmptyState
              icon="pen"
              title={projects.length ? '选择一个文案项目' : '从哪儿开始写？'}
              description="先新建一个项目，再从文案框架库选择合适的叙事结构。"
              action={
                <Button variant="primary" onClick={() => setPage('frameworks')}>
                  <Icon name="library" /> 浏览文案框架
                </Button>
              }
            />
          ) : (
            <fieldset className="writer-sheet" disabled={busy !== null}>
              <div className="writer-document-head">
                <div>
                  <h2>{project.title}</h2>
                  <div className="writer-file-state" role="status">
                    <span className={changed ? 'is-changed' : ''}>
                      {changed ? <Icon name="pen" size={13} /> : <Icon name="check" size={14} />}
                      {busy === 'save' ? '正在保存…' : changed ? '有未保存的修改' : '已保存'}
                    </span>
                    {updatedAt && <span>{formatDateTime(updatedAt)}</span>}
                    {(changed || previousDrafts.length > 0) && (
                      <span>
                        {backupReady
                          ? '本窗口刷新可恢复，关闭前请保存'
                          : '草稿仅在内存中，请先保存或复制，勿刷新或关闭'}
                      </span>
                    )}
                  </div>
                </div>
                <div className="writer-open-studio">
                  <Button variant="ghost" size="sm" onClick={() => openStudio(project.id)}>
                    创作室与历史版本
                  </Button>
                  <Button
                    id="writer-save"
                    variant={changed ? 'primary' : 'secondary'}
                    onClick={() => void save()}
                  >
                    保存主稿
                  </Button>
                </div>
              </div>
              {conflict && (
                <div className="conflict-banner" role="alert">
                  <span>{changed ? '主稿在别处更新，未保存的内容仍在本次会话中。' : '主稿已更新，请重新读取。'}</span>
                  <Button size="sm" onClick={() => void loadProject(project.id)}>
                    重新读取并保留旧稿
                  </Button>
                </div>
              )}
              <PreviousDrafts
                items={previousDrafts}
                discard={(i) =>
                  setPreviousDrafts((items) => items.filter((_, index) => index !== i))
                }
              />
              <div className="step-bar" role="group" aria-label="创作步骤">
                {STEPS.map((entry, index) => {
                  const activeIndex = STEPS.findIndex((s) => s.key === step);
                  return (
                    <button
                      key={entry.key}
                      aria-current={step === entry.key ? 'step' : undefined}
                      type="button"
                      className={`step-pill${step === entry.key ? ' is-active' : ''}${index < activeIndex ? ' is-done' : ''}`}
                      onClick={() => {
                        if ((entry.key === 'score' || entry.key === 'final') && !requireSaved())
                          return;
                        if (entry.key === 'compliance') void scan(false);
                        else if (entry.key === 'final') void scan(false, true);
                        else setStep(entry.key);
                      }}
                    >
                      <span>{index + 1}</span> {entry.label}
                    </button>
                  );
                })}
              </div>

              {step === 'input' || step === 'rewrite' ? (
                <div className="compliance-layout">
                  <div className="framework-context">
                    <Icon name="library" size={18} />
                    <span className="text-xs muted">
                      从真实素材出发，按框架生成不同角度的脚本。
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="shortcopy-framework"
                      onClick={() => setPage('frameworks')}
                    >
                      前往文案框架库 <Icon name="arrow-right" size={14} />
                    </Button>
                  </div>
                  <div className="writer-draft">
                    <div className="row-between">
                      <label htmlFor="script-draft">口播文案</label>
                      <span className="text-xs muted tabular-nums">
                        {Array.from(content).length} 字 · 约{' '}
                        {content ? Math.max(1, Math.floor(Array.from(content).length / 5)) : 0} 秒
                      </span>
                    </div>
                    <textarea
                      id="script-draft"
                      className="textarea"
                      rows={10}
                      placeholder="写下第一句想对观众说的话，或粘贴已有文案…"
                      value={content}
                      onChange={(event) => editDraft(event.target.value)}
                    />
                  </div>
                  <div className="row writer-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy === 'rewrite' || !content.trim()}
                      onClick={() => void rewrite()}
                    >
                      <Icon name="spark" /> {busy === 'rewrite' ? '改写中…' : 'AI 改写 / 去 AI 味'}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!content.trim()}
                      onClick={() => void save('compliance')}
                    >
                      保存并进入合规扫描 <Icon name="arrow-right" />
                    </Button>
                  </div>
                </div>
              ) : null}

              {step === 'compliance' ? (
                <div className="compliance-layout">
                  <div className="row">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy === 'scan'}
                      onClick={() => void scan(false)}
                    >
                      本地扫描
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy === 'scan'}
                      onClick={() => void scan(true)}
                    >
                      AI 深度语境扫描
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!directFixes.length || scannedContent !== content}
                      onClick={() => void repair(directFixes)}
                    >
                      处理可替换项（{directFixes.length}）
                    </Button>
                    {undoPath && (
                      <Button variant="secondary" size="sm" onClick={() => void repair([], true)}>
                        撤销本次修复
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => void save('score')}>
                      进入爆款打分
                    </Button>
                  </div>
                  <div className="compliance-preview" data-testid="compliance-preview">
                    {highlightSegments()}
                  </div>
                  {scannedContent !== content || !scannedContent ? (
                    <div className="text-xs muted">
                      当前主稿还没有扫描结果。请先选择本地扫描或 AI 深度语境扫描。
                    </div>
                  ) : hits.length === 0 ? (
                    <div className="text-xs muted">
                      本次检查未命中风险项，请继续人工核对事实和表述。
                    </div>
                  ) : (
                    <div className="deai-hits">
                      {hits.map((hit) => (
                        <div key={hit.id} className="deai-hit">
                          <span
                            className={`badge${hit.severity === 'high' ? ' is-danger' : ' is-warning'}`}
                          >
                            {hit.category}
                          </span>
                          <span className="text-sm">{hit.matchedText}</span>
                          <span className="text-xs muted">
                            {hit.reason} →{' '}
                            {hit.safeReplacement.length === 0 ? '删除' : hit.safeReplacement}
                          </span>
                          {hit.manualOnly ? (
                            <Button variant="ghost" size="sm" onClick={() => setStep('input')}>
                              手动修改
                            </Button>
                          ) : (
                            <Button variant="ghost" size="sm" onClick={() => void repair([hit.id])}>
                              {hit.safeReplacement ? '替换' : '删除'}
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {step === 'score' ? (
                <div className="compliance-layout">
                  <div className="row">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy === 'score'}
                      onClick={() => void score()}
                    >
                      {busy === 'score' ? '评分中…' : '5 维爆款打分'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy === 'optimize' || viral === null}
                      onClick={() => void optimize()}
                    >
                      {busy === 'optimize' ? '优化中…' : '优化并写入主稿'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void scan(false, true)}>
                      进入定稿
                    </Button>
                  </div>
                  {viral === null ? (
                    <div className="trend-empty">
                      点击「5 维爆款打分」，调用已配置的模型评估钩子、密度、情绪、口语与转化。
                    </div>
                  ) : (
                    <div className="score-layout">
                      <div className="kpi-card">
                        <span className="kpi-label">{viral.gradeLabel}</span>
                        <span className="kpi-value tabular-nums">{viral.totalScore}</span>
                        <span className="kpi-hint">{viral.estimatedSec} 秒 · 约 5 字/秒</span>
                      </div>
                      <Radar score={viral} />
                      <div className="analysis-panel">
                        {(viral.actionableFixes ?? []).map((fix) => (
                          <div key={`${fix.dimension}-${fix.issue}`} className="text-xs">
                            · {fix.dimension}：{fix.issue} → {fix.suggestion}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : null}

              {step === 'final' ? (
                <div className="compliance-layout">
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy === 'prep'}
                      onClick={() => void prepDocs()}
                    >
                      {busy === 'prep' ? '生成中…' : '生成提词稿 / 拍摄清单'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={prep === null}
                      onClick={() => void openPrompter()}
                    >
                      全屏提词器
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => sendTo('media')}>
                      前往 ChatCut 剪辑
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => sendTo('wechat')}>
                      公众号排版
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => sendTo('publish')}>
                      前往发布与复盘
                    </Button>
                  </div>
                  {prep === null ? (
                    <div className="trend-empty">
                      点击上方按钮，用已保存的主稿生成提词文案和分镜拍摄清单。
                    </div>
                  ) : (
                    <div className="prep-grid">
                      <div className="deconstruct-block">
                        <div className="deconstruct-label">提词稿</div>
                        <pre className="prep-pre">{prep.teleprompter}</pre>
                      </div>
                      <div className="deconstruct-block">
                        <div className="deconstruct-label">拍摄清单</div>
                        <pre className="prep-pre">{prep.shotList}</pre>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
            </fieldset>
          )}
        </section>
      </div>
      {reviewHits !== null && project && (
        <Modal
          title="确认定稿"
          testId="copy-final-review"
          onClose={() => setReviewHits(null)}
          footer={
            <>
              <Button
                variant="secondary"
                data-initial-focus
                onClick={() => {
                  setReviewHits(null);
                  setStep('compliance');
                }}
              >
                返回合规检查
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setReviewHits(null);
                  void save('final');
                }}
              >
                {reviewHits.length ? '已核对，确认定稿' : '确认定稿'}
              </Button>
            </>
          }
        >
          <p>《{project.title}》 · {Array.from(content).length} 字</p>
          {reviewHits.length ? (
            <>
              <p role="alert">
                本地扫描仍有 {reviewHits.length} 处需核对，其中
                {reviewHits.filter((hit) => hit.severity === 'high').length} 处高风险。
              </p>
              <p>{Array.from(new Set(reviewHits.map((hit) => hit.matchedText))).slice(0, 5).join('、')}</p>
            </>
          ) : (
            <p>本地规则未命中风险项，仍需人工核对事实和表述。</p>
          )}
          <p className="text-sm muted">定稿只记录当前版本，不会自动调用模型或发布。</p>
        </Modal>
      )}
      {showPrompter && prep !== null ? (
        <TeleprompterModal text={prep.teleprompter} onClose={() => setShowPrompter(false)} />
      ) : null}
    </div>
  );
}
