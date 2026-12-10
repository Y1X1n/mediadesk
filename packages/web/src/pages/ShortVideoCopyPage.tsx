import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  ComplianceHitDto,
  CopyFrameworkDto,
  ProjectDto,
  ViralScoreDto,
} from '../shared/types';
import { STAGE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { TeleprompterModal } from '../components/TeleprompterModal';
import { useToast } from '../components/ui/Toast';
import { api, errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';
import { FrameworkComposer } from '../components/FrameworkComposer';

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
  const polygon = dims.map((dim, index) => point(index, dim.value).join(',')).join(' ');
  return (
    <svg viewBox="0 0 300 300" width="300" height="300" data-testid="viral-radar">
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
      <polygon points={polygon} fill="rgba(234,88,12,0.16)" stroke="#ea580c" strokeWidth="2" />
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
  const { projects, refreshProjects, setPage, setActiveProjectId, activeProjectId } = useApp();
  const toast = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [project, setProject] = useState<ProjectDto | null>(null);
  const [content, setContent] = useState('');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [step, setStep] = useState<(typeof STEPS)[number]['key']>('input');
  const [hits, setHits] = useState<ComplianceHitDto[]>([]);
  const [scannedContent, setScannedContent] = useState('');
  const [viral, setViral] = useState<ViralScoreDto | null>(null);
  const [prep, setPrep] = useState<{ teleprompter: string; shotList: string } | null>(null);
  const [showPrompter, setShowPrompter] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [frameworks, setFrameworks] = useState<CopyFrameworkDto[]>([]);
  const [showComposer, setShowComposer] = useState(false);

  const loadProject = useCallback(
    async (id: string) => {
      setBusy('load');
      try {
        const [script, state] = await Promise.all([
          unwrap(api.script.read(id)),
          unwrap(api.copy.state(id)),
        ]);
        setContent(script.content);
        setUpdatedAt(script.updatedAt);
        setProject(projects.find((item) => item.id === id) ?? null);
        setSelectedId(id);
        setActiveProjectId(id);
        setStep(state.step);
        setViral(state.viralScore);
        setHits([]);
        setScannedContent('');
        const existingPrep = await unwrap(api.writing.readPrepDocs(id));
        setPrep(
          existingPrep.teleprompter.length > 0 || existingPrep.shotList.length > 0
            ? { teleprompter: existingPrep.teleprompter, shotList: existingPrep.shotList }
            : null,
        );
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      } finally {
        setBusy(null);
      }
    },
    [projects, toast, setActiveProjectId],
  );

  const createProject = async (): Promise<void> => {
    try {
      const created = await unwrap(
        api.projects.create({
          title: `短视频文案 ${new Date().toLocaleDateString('zh-CN')}`,
        }),
      );
      await refreshProjects();
      setActiveProjectId(created.id);
      await loadProject(created.id);
      toast.notify('已新建短视频文案项目。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        setFrameworks(await unwrap(apiV6.frameworks.list()));
      } catch {
        setFrameworks([]);
      }
    })();
  }, []);

  useEffect(() => {
    const target = activeProjectId ?? (selectedId === null ? projects[0]?.id : null);
    if (target !== null && target !== undefined && target !== selectedId) {
      void loadProject(target);
    }
  }, [activeProjectId, projects, selectedId, loadProject]);

  const save = async (nextStep?: (typeof STEPS)[number]['key']): Promise<boolean> => {
    if (project === null) return false;
    try {
      const result = await unwrap(
        api.script.save({
          projectId: project.id,
          content,
          expectedUpdatedAt: updatedAt,
          origin: 'human',
          label: '人工保存',
        }),
      );
      if (!result.saved) {
        toast.notify('主稿在外部已被修改，请重新进入该项目。', 'error');
        return false;
      }
      setUpdatedAt(result.updatedAt);
      if (nextStep !== undefined) {
        const state = await unwrap(api.copy.setStep(project.id, nextStep));
        setStep(state.step);
      }
      await refreshProjects();
      return true;
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      return false;
    }
  };

  const rewrite = async (): Promise<void> => {
    if (project === null) return;
    setBusy('rewrite');
    try {
      const result = await unwrap(api.writing.deaiRewrite(project.id, content));
      setContent(result.text);
      const state = await unwrap(api.copy.setStep(project.id, 'rewrite'));
      setStep(state.step);
      toast.notify(`已生成改写版本「${result.version.label}」，确认后可继续。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const scan = async (useAi: boolean): Promise<void> => {
    if (project === null) return;
    setBusy('scan');
    try {
      const result = await unwrap(api.copy.scan({ projectId: project.id, text: content, useAi }));
      setHits(result.hits);
      setScannedContent(result.content);
      const state = await unwrap(api.copy.setStep(project.id, 'compliance'));
      setStep(state.step);
      toast.notify(
        result.hits.length === 0
          ? '未命中合规高危词。'
          : `命中 ${result.hits.length} 处${result.aiUsed ? '（含 AI 语境复核）' : ''}。`,
        result.hits.length === 0 ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const repair = async (fixIds: string[]): Promise<void> => {
    if (project === null) return;
    setBusy('fix');
    try {
      const result = await unwrap(api.copy.applyFixes({ projectId: project.id, content, fixIds }));
      setContent(result.content);
      setHits((current) =>
        current.filter((hit) => !(fixIds.length === 0 || fixIds.includes(hit.id))),
      );
      setUpdatedAt((await unwrap(api.script.read(project.id))).updatedAt);
      await refreshProjects();
      toast.notify(`已安全修复 ${result.applied} 处，备份 ${result.backupRelPath}。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const score = async (): Promise<void> => {
    if (project === null) return;
    setBusy('score');
    try {
      const result = await unwrap(api.copy.score(project.id));
      setViral(result);
      setStep('score');
      toast.notify(`爆款分 ${result.totalScore} · ${result.gradeLabel}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const optimize = async (): Promise<void> => {
    if (project === null) return;
    setBusy('optimize');
    try {
      const result = await unwrap(api.copy.optimize(project.id));
      setContent(result.text);
      setViral(result.score);
      await refreshProjects();
      toast.notify(`优化版本已保存：${result.version.label}。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const prepDocs = async (): Promise<void> => {
    if (project === null) return;
    setBusy('prep');
    try {
      const result = await unwrap(api.writing.prepDocs(project.id));
      setPrep(result);
      await save('final');
      toast.notify('提词稿与拍摄清单已生成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const highlightSegments = (): ReactNode[] => {
    if (scannedContent.length === 0 || hits.length === 0) {
      return [<span key="plain">{content}</span>];
    }
    const sorted = [...hits].sort((a, b) => a.start - b.start);
    const nodes: ReactNode[] = [];
    let cursor = 0;
    sorted.forEach((hit) => {
      if (hit.start > cursor)
        nodes.push(<span key={`t-${cursor}`}>{scannedContent.slice(cursor, hit.start)}</span>);
      nodes.push(
        <mark
          key={hit.id}
          className={hit.severity === 'high' ? 'compliance-high' : 'compliance-medium'}
          title={`${hit.category}：${hit.reason}`}
        >
          {scannedContent.slice(hit.start, hit.end)}
        </mark>,
      );
      cursor = hit.end;
    });
    if (cursor < scannedContent.length)
      nodes.push(<span key="tail">{scannedContent.slice(cursor)}</span>);
    return nodes;
  };

  const sendTo = (target: 'media' | 'wechat'): void => {
    if (project === null) return;
    setActiveProjectId(project.id);
    setPage(target);
  };

  const currentFramework =
    project?.frameworkId === null || project?.frameworkId === undefined
      ? null
      : (frameworks.find((item) => item.id === project.frameworkId) ?? null);

  return (
    <div
      data-testid="page-shortcopy"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="短视频文案"
        subtitle="5 步自由画布：输入 → 改写 → 合规 → 爆款雷达 → 定稿"
        actions={
          <div className="view-toggle">
            <button
              type="button"
              className={view === 'cards' ? 'is-active' : ''}
              onClick={() => setView('cards')}
            >
              卡片
            </button>
            <button
              type="button"
              className={view === 'table' ? 'is-active' : ''}
              onClick={() => setView('table')}
            >
              表格
            </button>
          </div>
        }
      />
      <div
        className="page-canvas"
        style={{ display: 'flex', minHeight: 0, padding: '4px 24px 24px' }}
      >
        <aside className="creator-list" style={{ width: 250 }}>
          <div className="section-title">文案项目</div>
          <Button
            variant="secondary"
            size="sm"
            data-testid="shortcopy-new-project"
            style={{ marginBottom: 8 }}
            onClick={() => void createProject()}
          >
            新建短视频项目
          </Button>
          {projects.length === 0 ? (
            <div className="text-xs muted">还没有项目，点击上方新建即可开始。</div>
          ) : view === 'cards' ? (
            projects.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`creator-item${item.id === selectedId ? ' is-active' : ''}`}
                onClick={() => void loadProject(item.id)}
              >
                <span className="creator-item-main">
                  <span className="creator-name">{item.title}</span>
                  <span className="creator-meta">
                    {STAGE_LABELS[item.stage]} · {item.charCount} 字
                  </span>
                  <span className="creator-meta">更新 {formatDateTime(item.updatedAt)}</span>
                </span>
              </button>
            ))
          ) : (
            <table className="cue-table">
              <tbody>
                {projects.map((item) => (
                  <tr key={item.id} onClick={() => void loadProject(item.id)}>
                    <td>{item.title}</td>
                    <td>{item.charCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </aside>
        <section className="creator-detail">
          {project === null ? (
            <EmptyState
              icon="pen"
              title="选择一个文案项目"
              description="5 步画布支持输入、AI 改写、合规高亮修复、5 维爆款雷达、提词器与拍摄清单。"
            />
          ) : (
            <>
              <div className="row-between">
                <div>
                  <div className="page-title" style={{ fontSize: 18 }}>
                    {project.title}
                  </div>
                  <div className="text-xs muted">
                    {content.length} 字 · 更新 {formatDateTime(updatedAt)}
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={() => void save()}>
                  保存主稿
                </Button>
              </div>
              <div className="step-bar">
                {STEPS.map((entry, index) => {
                  const activeIndex = STEPS.findIndex((s) => s.key === step);
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      className={`step-pill${step === entry.key ? ' is-active' : ''}${index < activeIndex ? ' is-done' : ''}`}
                      onClick={() => {
                        if (entry.key === 'compliance') void scan(false);
                        else if (entry.key === 'score') {
                          if (viral === null) void score();
                          else setStep('score');
                        } else setStep(entry.key);
                      }}
                    >
                      {index + 1} {entry.label}
                    </button>
                  );
                })}
              </div>

              {step === 'input' || step === 'rewrite' ? (
                <div className="compliance-layout">
                  {project === null ? null : (
                    <div className="framework-context">
                      {currentFramework === null ? (
                        <span className="text-xs muted">尚未选择文案框架</span>
                      ) : (
                        <>
                          <span className="badge is-success">框架：{currentFramework.name}</span>
                          <span className="text-xs muted">
                            已填真实事实 {Object.keys(project.factInputs ?? {}).length} 项
                          </span>
                        </>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="shortcopy-framework"
                        onClick={() => setShowComposer(true)}
                      >
                        {currentFramework === null ? '从文案框架起草 →' : '换框架 / 补事实重写 →'}
                      </Button>
                    </div>
                  )}
                  <div className="field">
                    <label className="field-label">口播文案</label>
                    <textarea
                      className="textarea"
                      rows={16}
                      value={content}
                      onChange={(event) => setContent(event.target.value)}
                    />
                  </div>
                  <div className="row">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy === 'rewrite'}
                      onClick={() => void rewrite()}
                    >
                      {busy === 'rewrite' ? '改写中…' : 'AI 改写 / 去 AI 味'}
                    </Button>
                    <Button variant="primary" size="sm" onClick={() => void save('compliance')}>
                      进入合规扫描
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
                      disabled={busy === 'fix' || hits.length === 0}
                      onClick={() => void repair([])}
                    >
                      全部安全修复
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void save('score')}>
                      进入爆款打分
                    </Button>
                  </div>
                  <div className="compliance-preview" data-testid="compliance-preview">
                    {highlightSegments()}
                  </div>
                  {hits.length === 0 ? (
                    <div className="text-xs muted">
                      当前未命中 5 类合规高危词；可点 AI 深度语境扫描复核隐性话术。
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
                          <Button variant="ghost" size="sm" onClick={() => void repair([hit.id])}>
                            替换
                          </Button>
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
                      {busy === 'optimize' ? '优化中…' : '按诊断建议一键优化'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void save('final')}>
                      进入定稿
                    </Button>
                  </div>
                  {viral === null ? (
                    <div className="trend-empty">
                      尚未打分。点击「5 维爆款打分」由模型真实评估钩子、密度、情绪、口语与转化。
                    </div>
                  ) : (
                    <div className="score-layout">
                      <div className="kpi-card">
                        <span className="kpi-label">{viral.gradeLabel}</span>
                        <span className="kpi-value tabular-nums">{viral.totalScore}</span>
                        <span className="kpi-hint">{viral.estimatedSec} 秒 · 按 3.8 字/秒实算</span>
                      </div>
                      <Radar score={viral} />
                      <div className="analysis-panel">
                        {viral.actionableFixes.map((fix) => (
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
                      onClick={() => setShowPrompter(true)}
                    >
                      全屏提词器
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => sendTo('media')}>
                      送去剪辑与剪映
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => sendTo('wechat')}>
                      送去视频矩阵发布
                    </Button>
                  </div>
                  {prep === null ? (
                    <div className="trend-empty">
                      尚未生成拍摄交付物。点击上方按钮基于当前主稿真实生成 teleprompter.md 与
                      shot_list.md。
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
            </>
          )}
        </section>
      </div>
      {showPrompter && prep !== null ? (
        <TeleprompterModal text={prep.teleprompter} onClose={() => setShowPrompter(false)} />
      ) : null}
      {showComposer && project !== null ? (
        <FrameworkComposer
          frameworks={frameworks}
          projectId={project.id}
          projectTitle={project.title}
          {...(project.frameworkId === null || project.frameworkId === undefined
            ? {}
            : { initialFrameworkId: project.frameworkId })}
          {...(project.factInputs === undefined ? {} : { initialFacts: project.factInputs })}
          onClose={() => setShowComposer(false)}
          onDone={(projectId) => {
            setShowComposer(false);
            void (async () => {
              await refreshProjects();
              await loadProject(projectId);
            })();
          }}
        />
      ) : null}
    </div>
  );
}
