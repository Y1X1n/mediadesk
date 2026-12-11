import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BreakdownSummaryDto,
  CommentAnalysisDto,
  DeepBreakdownReportDto,
  ReferenceDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

type StageFilter = 'all' | 'hook' | 'cta';

export function VideoBreakdownPage(): ReactNode {
  const { refreshProjects, openStudio, pendingBreakdownRefId, setPendingBreakdownRefId } = useApp();
  const toast = useToast();
  const [reports, setReports] = useState<BreakdownSummaryDto[]>([]);
  const [reference, setReference] = useState<ReferenceDto | null>(null);
  const [report, setReport] = useState<DeepBreakdownReportDto | null>(null);
  const [inputText, setInputText] = useState('');
  const [inputTitle, setInputTitle] = useState('');
  const [shareInput, setShareInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [activeStageId, setActiveStageId] = useState<string | null>(null);
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [activeScriptIdx, setActiveScriptIdx] = useState<number | null>(null);
  const [productContext, setProductContext] = useState('');
  const [commentText, setCommentText] = useState('');
  const [commentAnalysis, setCommentAnalysis] = useState<CommentAnalysisDto | null>(null);
  const [tab, setTab] = useState<'report' | 'comments'>('report');
  const stageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scriptRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const loadList = useCallback(async () => {
    try {
      setReports(await unwrap(window.mediadesk.breakdown.list()));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [toast]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadReport = useCallback(
    async (referenceId: string) => {
      setBusy('load');
      try {
        const result = await unwrap(window.mediadesk.breakdown.get(referenceId));
        setReference(result.reference);
        setReport(result.report as DeepBreakdownReportDto);
        setActiveStageId(null);
        setActiveScriptIdx(null);
        setTab('report');
        setPendingBreakdownRefId(null);
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      } finally {
        setBusy(null);
      }
    },
    [setPendingBreakdownRefId, toast],
  );

  useEffect(() => {
    if (pendingBreakdownRefId !== null) {
      void loadReport(pendingBreakdownRefId);
    }
  }, [pendingBreakdownRefId, loadReport]);

  const runText = async (): Promise<void> => {
    if (inputText.trim().length < 30) {
      toast.notify('请至少粘贴 30 字口播逐字稿。', 'error');
      return;
    }
    setBusy('breakdown');
    try {
      const result = await unwrap(
        window.mediadesk.breakdown.runFromText({
          text: inputText.trim(),
          ...(inputTitle.trim().length === 0 ? {} : { title: inputTitle.trim() }),
        }),
      );
      setReport(result.report as DeepBreakdownReportDto);
      setReference((await unwrap(window.mediadesk.breakdown.get(result.referenceId))).reference);
      setTab('report');
      setInputText('');
      await loadList();
      toast.notify('8 章节深度拆解完成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runInput = async (): Promise<void> => {
    if (shareInput.trim().length === 0) {
      return;
    }
    setBusy('input');
    try {
      const result = await unwrap(window.mediadesk.breakdown.runFromInput(shareInput.trim()));
      setReport(result.report as DeepBreakdownReportDto);
      setReference((await unwrap(window.mediadesk.breakdown.get(result.referenceId))).reference);
      setShareInput('');
      await loadList();
      toast.notify('链接解析与深度拆解完成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const revealStage = (stageId: string): void => {
    setActiveStageId(stageId);
    stageRefs.current[stageId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const revealScript = (index: number): void => {
    setActiveScriptIdx(index);
    scriptRefs.current[index]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const copyTranscript = async (): Promise<void> => {
    if (report === null) return;
    const text = report.stages.map((stage) => stage.transcriptSegment).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.notify('逐字稿已复制。', 'success');
    } catch (error) {
      toast.notify(`复制失败：${errorMessage(error)}`, 'error');
    }
  };

  const copyScript = async (): Promise<void> => {
    if (report === null) return;
    const text = report.readyToShoot.segments.map((segment) => segment.spokenText).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.notify('新逐字稿已复制。', 'success');
    } catch (error) {
      toast.notify(`复制失败：${errorMessage(error)}`, 'error');
    }
  };

  const downloadTeleprompter = (): void => {
    if (report === null || reference === null) return;
    const text = report.readyToShoot.segments
      .map((segment) => `${segment.directorCue}\n${segment.spokenText}`)
      .join('\n\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${reference.title.slice(0, 30)}-提词稿.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const rewrite = async (): Promise<void> => {
    if (reference === null || productContext.trim().length === 0) {
      toast.notify('请填写你的产品/行业/门店。', 'error');
      return;
    }
    setBusy('rewrite');
    try {
      const next = await unwrap(
        window.mediadesk.breakdown.rewriteForProduct({
          referenceId: reference.id,
          productContext: productContext.trim(),
        }),
      );
      setReport(next as DeepBreakdownReportDto);
      toast.notify('已按你的产品重写新逐字稿。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const sendToCopy = async (): Promise<void> => {
    if (reference === null) return;
    setBusy('send');
    try {
      const result = await unwrap(window.mediadesk.breakdown.sendToCopy(reference.id));
      await refreshProjects();
      openStudio(result.projectId);
      toast.notify('已创建文案项目并进入创作室。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveAsFramework = async (): Promise<void> => {
    if (reference === null) return;
    setBusy('framework');
    try {
      const framework = await unwrap(window.mediadesk.frameworks.fromBreakdown(reference.id));
      toast.notify(`已沉淀为框架「${framework.name}」，可在文案框架库查看与使用。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveTopicToLibrary = async (title: string, text: string): Promise<void> => {
    try {
      await unwrap(window.mediadesk.radar.importText({ title, text }));
      toast.notify('已加入选题素材库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const createProjectFromText = async (title: string, content: string): Promise<void> => {
    if (reference === null) return;
    setBusy('topic-create');
    try {
      const project = await unwrap(
        window.mediadesk.projects.create({
          title: title.slice(0, 60),
          goal: content.slice(0, 200),
          platform: reference.platform,
          originMode: 'comment-topic',
          sourceRefId: reference.id,
        }),
      );
      await unwrap(
        window.mediadesk.script.save({
          projectId: project.id,
          content,
          origin: 'human',
          label: '评论选题立项',
        }),
      );
      await refreshProjects();
      openStudio(project.id);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const analyzeComments = async (): Promise<void> => {
    if (reference === null) return;
    if (commentText.trim().length === 0) {
      toast.notify('请粘贴评论区文案。', 'error');
      return;
    }
    setBusy('comments');
    try {
      const result = await unwrap(
        window.mediadesk.breakdown.analyzeComments({
          referenceId: reference.id,
          text: commentText.trim(),
        }),
      );
      setCommentAnalysis(result.analysis);
      toast.notify('评论区 AI 分析完成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const headerActions = (
    <>
      {report === null ? null : (
        <Button variant="secondary" size="sm" onClick={() => void copyTranscript()}>
          复制逐字稿
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={() => void loadList()}>
        <Icon name="refresh" size={13} />
        刷新历史
      </Button>
    </>
  );

  const visibleStages =
    report === null
      ? []
      : report.stages.filter((stage) => stageFilter === 'all' || stage.roleTag === stageFilter);

  return (
    <div
      data-testid="page-breakdown"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="视频深度拆解"
        subtitle="8 章节结构化报告 · 5 色节奏比例尺 · 结构链联动新逐字稿"
        actions={headerActions}
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        {report === null || reference === null ? (
          <>
            <div className="share-box">
              <input
                className="input"
                value={shareInput}
                placeholder="粘贴抖音/小红书/B站/YouTube/公众号链接或口令"
                onChange={(event) => setShareInput(event.target.value)}
              />
              <Button variant="primary" disabled={busy === 'input'} onClick={() => void runInput()}>
                {busy === 'input' ? '解析中…' : '链接拆解'}
              </Button>
            </div>
            <div className="card" style={{ marginBottom: 14 }}>
              <div
                className="card-body"
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div className="field">
                  <label className="field-label">标题（可选）</label>
                  <input
                    className="input"
                    value={inputTitle}
                    onChange={(event) => setInputTitle(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field-label">口播逐字稿（至少 30 字，直接做 8 章节拆解）</label>
                  <textarea
                    className="textarea"
                    rows={7}
                    data-testid="breakdown-text-input"
                    value={inputText}
                    onChange={(event) => setInputText(event.target.value)}
                  />
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="breakdown-run-text"
                  disabled={busy === 'breakdown'}
                  onClick={() => void runText()}
                >
                  {busy === 'breakdown' ? '8 章节拆解中…' : '开始 8 章节拆解'}
                </Button>
              </div>
            </div>
            <div className="section-title">最新拆解</div>
            {reports.length === 0 ? (
              <EmptyState
                icon="film"
                title="还没有拆解报告"
                description="粘贴口播逐字稿或链接开始；拆解报告会落库并在这里显示。"
              />
            ) : (
              <div className="activity-list">
                {reports.map((item) => (
                  <button
                    key={item.referenceId}
                    type="button"
                    className="activity-row"
                    onClick={() => void loadReport(item.referenceId)}
                  >
                    <span className="activity-main">
                      <span className="activity-title">{item.title}</span>
                      <span className="activity-meta">
                        {item.platform} · 更新 {formatDateTime(item.updatedAt)}
                      </span>
                    </span>
                    <Icon name="chevron-right" size={14} />
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <div>
                <div className="page-title" style={{ fontSize: 18 }}>
                  {reference.title}
                </div>
                <div className="text-xs muted">
                  {reference.platform} · {report.quantitative.durationLabel}
                  {report.quantitative.isDurationEstimated ? '（估算）' : '（实测）'} ·{' '}
                  {report.quantitative.totalChars} 字 · 来源{' '}
                  {report.coreConclusion.transcriptSourceLabel}
                </div>
              </div>
              <div className="row">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setReport(null);
                    setReference(null);
                  }}
                >
                  返回入口
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy === 'send'}
                  onClick={() => void sendToCopy()}
                >
                  送入短视频文案画布 →
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy === 'framework'}
                  data-testid="breakdown-save-framework"
                  onClick={() => void saveAsFramework()}
                >
                  {busy === 'framework' ? '沉淀中…' : '沉淀为框架'}
                </Button>
              </div>
            </div>

            <div className="discover-tabs">
              <button
                type="button"
                className={`chip${tab === 'report' ? ' is-on' : ''}`}
                onClick={() => setTab('report')}
              >
                8 章节报告
              </button>
              <button
                type="button"
                className={`chip${tab === 'comments' ? ' is-on' : ''}`}
                onClick={() => setTab('comments')}
              >
                评论区 AI 分析
              </button>
            </div>

            {tab === 'report' ? (
              <div className="breakdown-report">
                <section className="report-section">
                  <div className="report-section-title">一、核心结论</div>
                  <div className="report-grid">
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">爆款机制</div>
                      <div className="text-sm">{report.coreConclusion.viralMechanism}</div>
                    </div>
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">最值得抄</div>
                      <div className="text-sm">{report.coreConclusion.bestActionsToCopy}</div>
                    </div>
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">不能照搬的边界</div>
                      <div className="text-sm">{report.coreConclusion.forbiddenBoundaries}</div>
                    </div>
                  </div>
                </section>

                <section className="report-section">
                  <div className="report-section-title">二、量化基本面</div>
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <span className="kpi-label">有效字符</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.totalChars}
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">时长</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.durationLabel}
                      </span>
                      <span className="kpi-hint">
                        {report.quantitative.isDurationEstimated ? '估算' : '实测'}
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">语速</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.speechRateCharsPerSec}
                      </span>
                      <span className="kpi-hint">字/秒</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">句数 / 平均</span>
                      <span className="kpi-value tabular-nums">
                        {report.quantitative.sentenceCount} /{' '}
                        {report.quantitative.avgCharsPerSentence}
                      </span>
                    </div>
                  </div>
                  <div className="field-hint" style={{ marginTop: 8 }}>
                    {report.quantitative.basisNote}
                  </div>
                </section>

                <section className="report-section">
                  <div className="report-section-title">三、文案架构与表达机制</div>
                  <div className="report-grid">
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">类型 / 结构链</div>
                      <div className="text-sm">{report.copyArchitecture.archetypeTag}</div>
                      <div className="text-xs muted">{report.copyArchitecture.flowChainText}</div>
                    </div>
                    <div className="deconstruct-block">
                      <div className="deconstruct-label">开场钩子</div>
                      <div className="text-sm">「{report.copyArchitecture.openingHook.quote}」</div>
                      <div className="text-xs muted">
                        {report.copyArchitecture.openingHook.hookType} ·{' '}
                        {report.copyArchitecture.openingHook.analysis}
                      </div>
                    </div>
                  </div>
                  <div className="deconstruct-block">
                    <div className="deconstruct-label">
                      转场手法：{report.copyArchitecture.transitions.techniqueTag}
                    </div>
                    {report.copyArchitecture.transitions.items.map((item) => (
                      <div key={item.sentence} className="text-xs">
                        {item.fromTo} → 「{item.sentence}」：{item.whyItWorks}
                      </div>
                    ))}
                  </div>
                  <div className="deconstruct-block">
                    <div className="deconstruct-label">金句</div>
                    {report.copyArchitecture.metaphorsAndCases.goldenQuotes.map((quote) => (
                      <div key={quote} className="text-xs">
                        「{quote}」
                      </div>
                    ))}
                  </div>
                </section>

                <section className="report-section" data-testid="breakdown-stages">
                  <div className="row-between">
                    <div className="report-section-title">四、全片逐字稿与节奏比例尺</div>
                    <div className="discover-tabs" style={{ marginBottom: 0 }}>
                      {(['all', 'hook', 'cta'] as StageFilter[]).map((filter) => (
                        <button
                          key={filter}
                          type="button"
                          className={`chip${stageFilter === filter ? ' is-on' : ''}`}
                          onClick={() => setStageFilter(filter)}
                        >
                          {filter === 'all' ? '全部' : filter === 'hook' ? '钩子' : '转化'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="stage-scale" data-testid="stage-scale">
                    {report.stages.map((stage) => (
                      <button
                        key={stage.id}
                        type="button"
                        className="stage-segment"
                        style={{ flex: `0 0 ${stage.pct}%`, background: stage.color }}
                        title={`${stage.name} ${stage.pct}%`}
                        onClick={() => revealStage(stage.id)}
                      >
                        {stage.pct}%
                      </button>
                    ))}
                  </div>
                  {visibleStages.map((stage) => (
                    <div
                      key={stage.id}
                      ref={(node) => {
                        stageRefs.current[stage.id] = node;
                      }}
                      className={`stage-card${activeStageId === stage.id ? ' is-highlighted' : ''}`}
                      data-stage-id={stage.id}
                    >
                      <div className="row-between">
                        <span className="stage-card-title">
                          {stage.id} · {stage.name}（{stage.rangeLabel} · {stage.pct}%）
                        </span>
                        <span className="badge is-accent">
                          {stage.roleTag === 'hook'
                            ? '钩子'
                            : stage.roleTag === 'cta'
                              ? '转化'
                              : '主体'}
                        </span>
                      </div>
                      <div className="text-xs muted">
                        {stage.kind} · {stage.purpose}
                      </div>
                      <div className="stage-transcript">{stage.transcriptSegment}</div>
                      <div className="text-xs muted">可复用结构：{stage.reusableStructureTip}</div>
                    </div>
                  ))}
                  <Button variant="ghost" size="sm" onClick={() => void copyTranscript()}>
                    复制纯文本逐字稿
                  </Button>
                </section>

                <section className="report-section">
                  <div className="report-section-title">五、视觉构件与拍摄建议</div>
                  <div className="text-sm">
                    {report.visualAndShots.formatSummary} · {report.visualAndShots.pacingAdvice}
                  </div>
                  {report.visualAndShots.shots.map((shot) => (
                    <div key={`${shot.title}-${shot.timeRange}`} className="text-xs muted">
                      - {shot.timeRange} {shot.title}：{shot.visualSpec}
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <div className="report-section-title">六、可复用填空模板</div>
                  {report.fillBlankTemplate.steps.map((step) => (
                    <div key={step.stepName} className="deconstruct-block">
                      <div className="deconstruct-label">
                        {step.secRange} · {step.stepName}
                      </div>
                      <div className="text-sm">{step.patternWithSlots}</div>
                      <div className="text-xs muted">{step.functionNote}</div>
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <div className="report-section-title">七、定位差异化与结构链</div>
                  <div className="script-chain" data-testid="structure-chain">
                    {report.differentiation.structureNodes.map((node, index) => (
                      <button
                        key={node}
                        type="button"
                        className={`chip${activeScriptIdx === index ? ' is-on' : ''}`}
                        onClick={() => revealScript(index)}
                      >
                        {String(index + 1).padStart(2, '0')} {node}
                      </button>
                    ))}
                  </div>
                  {report.differentiation.upgradeActions.map((action) => (
                    <div key={action} className="text-xs muted">
                      - {action}
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <div className="report-section-title">八、直接开拍 · 新逐字稿</div>
                  <div className="row" style={{ marginBottom: 10 }}>
                    <input
                      className="input"
                      value={productContext}
                      placeholder="输入你的产品/行业/门店，如：同城私房烘焙店引流"
                      onChange={(event) => setProductContext(event.target.value)}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="breakdown-rewrite"
                      disabled={busy === 'rewrite'}
                      onClick={() => void rewrite()}
                    >
                      {busy === 'rewrite' ? '重写中…' : '按我的产品重写逐字稿'}
                    </Button>
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
                    <Button variant="secondary" size="sm" onClick={() => void copyScript()}>
                      一键复制新稿
                    </Button>
                    <Button variant="secondary" size="sm" onClick={downloadTeleprompter}>
                      下载提词稿 .txt
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy === 'send'}
                      onClick={() => void sendToCopy()}
                    >
                      送入短视频文案画布 →
                    </Button>
                  </div>
                  <div className="segments-grid" data-testid="ready-segments">
                    {report.readyToShoot.segments.map((segment, index) => (
                      <div
                        key={segment.no}
                        ref={(node) => {
                          scriptRefs.current[index] = node;
                        }}
                        className={`stage-card${activeScriptIdx === index ? ' is-highlighted' : ''}`}
                      >
                        <div className="row-between">
                          <span className="stage-card-title">
                            {segment.no} {segment.name}（{segment.timeRange} · {segment.charCount}{' '}
                            字）
                          </span>
                          <span className="badge">{segment.no}</span>
                        </div>
                        <div className="text-xs muted">镜头：{segment.directorCue}</div>
                        <div className="stage-transcript">{segment.spokenText}</div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            ) : (
              <div className="report-section">
                <div className="field">
                  <label className="field-label">
                    粘贴评论区文案（每行一条，平台评论需你自行复制）
                  </label>
                  <textarea
                    className="textarea"
                    rows={6}
                    value={commentText}
                    onChange={(event) => setCommentText(event.target.value)}
                  />
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy === 'comments'}
                  onClick={() => void analyzeComments()}
                >
                  {busy === 'comments' ? '分析中…' : 'AI 分析评论'}
                </Button>
                {commentAnalysis === null ? null : (
                  <div className="analysis-panel" style={{ marginTop: 12 }}>
                    <div className="text-sm">样本 {commentAnalysis.sampleCount} 条</div>
                    {commentAnalysis.painPoints.map((pain) => (
                      <div key={pain.keyword} className="text-xs row" style={{ justifyContent: 'space-between' }}>
                        <span>
                          痛点 {pain.keyword}（{pain.frequencyHint}）：「{pain.representativeQuote}」→{' '}
                          {pain.angleOpportunity}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          data-testid={`comment-pain-create-${pain.keyword}`}
                          disabled={busy === 'topic-create'}
                          onClick={() =>
                            void createProjectFromText(
                              pain.keyword,
                              `${pain.representativeQuote}\n切入角度：${pain.angleOpportunity}`,
                            )
                          }
                        >
                          去创作室
                        </Button>
                      </div>
                    ))}
                    {commentAnalysis.unansweredQuestions.map((question) => (
                      <div key={question.question} className="text-xs row" style={{ justifyContent: 'space-between' }}>
                        <span>
                          未答：{question.question} → {question.suggestedVideoTitle}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          data-testid="comment-question-create"
                          disabled={busy === 'topic-create'}
                          onClick={() =>
                            void createProjectFromText(
                              question.suggestedVideoTitle || question.question,
                              `${question.question}\n建议标题：${question.suggestedVideoTitle}`,
                            )
                          }
                        >
                          去创作室
                        </Button>
                      </div>
                    ))}
                    {commentAnalysis.recommendedTopics.map((topic) => (
                      <div key={topic.title} className="deconstruct-block">
                        <div className="deconstruct-label">{topic.title}</div>
                        <div className="text-xs">
                          {topic.hook}｜{topic.whyItWorks}
                        </div>
                        <div className="row" style={{ marginTop: 6 }}>
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`comment-topic-save-${topic.title}`}
                            onClick={() =>
                              void saveTopicToLibrary(topic.title, `${topic.hook}\n${topic.whyItWorks}`)
                            }
                          >
                            加入选题库
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            data-testid={`comment-topic-create-${topic.title}`}
                            disabled={busy === 'topic-create'}
                            onClick={() =>
                              void createProjectFromText(
                                topic.title,
                                `${topic.hook}\n${topic.whyItWorks}`,
                              )
                            }
                          >
                            去创作室
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
