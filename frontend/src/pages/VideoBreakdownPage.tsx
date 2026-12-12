import '../styles/workflows.css';
import '../styles/video-report.css';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BreakdownSummaryDto,
  DeepBreakdownReportDto,
  ReferenceDto,
  ResolvedContentItemDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { CommentWorkbench } from '../components/CommentWorkbench';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/Icons';
import { DouyinResult, isDouyinInput } from '../components/DouyinResult';
import { useToast } from '../components/ui/Toast';
import { fileTitle, reportMarkdown, spokenText } from '../lib/videoReport';
import { ApiError, errorMessage, unwrap } from '../lib/api';

type StageFilter = 'all' | 'hook' | 'cta';

const chapters = ['核心结论', '数据', '文案', '节奏', '拍摄', '模板', '结构链', '开拍稿'];

function focusReportItem(node: HTMLElement | null | undefined, block: ScrollLogicalPosition = 'start'): void {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block, behavior: 'instant' });
}

export function VideoBreakdownPage(): ReactNode {
  const { refreshProjects, openStudio, openShortCopy, pendingBreakdownRefId, setPendingBreakdownRefId } = useApp();
  const toast = useToast();
  const request = useRef(0);
  const [requested, setRequested] = useState<ReferenceDto | null>(null);
  const [reports, setReports] = useState<BreakdownSummaryDto[]>([]);
  const [reference, setReference] = useState<ReferenceDto | null>(null);
  const [report, setReport] = useState<DeepBreakdownReportDto | null>(null);
  const [inputText, setInputText] = useState('');
  const [inputTitle, setInputTitle] = useState('');
  const [shareInput, setShareInput] = useState('');
  const [douyin, setDouyin] = useState<ResolvedContentItemDto | null>(null);
  const direct = isDouyinInput(shareInput);
  const transcriptField = useRef<HTMLTextAreaElement>(null);
  const autoTitle = useRef('');
  const needsTranscript = requested?.source === 'url_fetch' && requested.platform === 'douyin' &&
    Array.from(requested.contentText.trim()).length < 30;
  const suggestTitle = (title: string) => {
    if (!inputTitle.trim() || inputTitle === autoTitle.current) {
      autoTitle.current = title;
      setInputTitle(title);
    }
  };
  const [busy, setBusy] = useState<string | null>(null);
  const [activeStageId, setActiveStageId] = useState<string | null>(null);
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [activeScriptIdx, setActiveScriptIdx] = useState<number | null>(null);
  const [rewriteDraft, setRewriteDraft] = useState<DeepBreakdownReportDto['readyToShoot'] | null>(null);
  const [showRewrite, setShowRewrite] = useState(true);
  const currentDraft = (showRewrite && rewriteDraft) || report?.readyToShoot;
  const rewritten = Boolean(showRewrite && rewriteDraft);
  const scriptText = spokenText(currentDraft);
  const complete = !!scriptText;
  const originalText = reference?.contentText.trim() || report?.stages.map((stage) => stage.transcriptSegment).join('\n') || '';
  const canvas = useRef<HTMLDivElement>(null);
  const [chapter, setChapter] = useState(0);
  const [historyQuery, setHistoryQuery] = useState('');
  const [productContext, setProductContext] = useState('');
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
    return () => { request.current++; };
  }, [loadList]);

  useEffect(() => {
    const container = canvas.current;
    if (!container || !report || tab !== 'report') return;
    const headings = Array.from(container.querySelectorAll<HTMLElement>('.report-section-title'));
    const track = () => {
      const line = container.getBoundingClientRect().top + 96;
      let index = 0;
      headings.forEach((entry, i) => { if (entry.getBoundingClientRect().top <= line) index = i; });
      const atEnd = container.scrollTop > 0 && container.scrollTop + container.clientHeight >= container.scrollHeight - 1;
      setChapter(atEnd ? headings.length - 1 : index);
    };
    container.scrollTop = 0;
    track();
    container.addEventListener('scroll', track, { passive: true });
    return () => container.removeEventListener('scroll', track);
  }, [report, tab]);

  const goTo = (index: number): void => {
    if (index < 0) {
      if (canvas.current) canvas.current.scrollTop = 0;
      canvas.current?.querySelector<HTMLElement>('.page-title')?.focus({ preventScroll: true });
    } else {
      focusReportItem(canvas.current?.querySelectorAll<HTMLElement>('.report-section-title')[index]);
    }
  };

  const loadReport = useCallback(
    async (referenceId: string): Promise<boolean> => {
      const id = ++request.current;
      setRequested(null);
      setReference(null);
      setReport(null);
      setBusy('load');
      try {
        const result = await unwrap(window.mediadesk.breakdown.get(referenceId));
        if (id !== request.current) return false;
        setReference(result.reference);
        setRewriteDraft(null);
        setShowRewrite(true);
        setProductContext('');
        setStageFilter('all');
        setReport(result.report as DeepBreakdownReportDto);
        setActiveStageId(null);
        setActiveScriptIdx(null);
        setTab('report');
        return true;
      } catch (error) {
        if (id !== request.current) return false;
        if (!(error instanceof ApiError) || error.code !== 'ERR_NOT_FOUND') {
          toast.notify(errorMessage(error), 'error');
          return false;
        }
        try {
          const data = await unwrap(window.mediadesk.radar.get(referenceId));
          if (id === request.current) setRequested(data);
        } catch {
          if (id === request.current) toast.notify(errorMessage(error), 'error');
        }
        return false;
      } finally {
        if (id === request.current) {
          setPendingBreakdownRefId(null);
          setBusy(null);
        }
      }
    },
    [setPendingBreakdownRefId, toast],
  );

  useEffect(() => {
    if (pendingBreakdownRefId !== null) {
      void loadReport(pendingBreakdownRefId);
    }
  }, [pendingBreakdownRefId, loadReport]);

  const runSelected = async (): Promise<void> => {
    if (!requested || busy) return;
    const id = request.current;
    setBusy('selected');
    try {
      const result = await unwrap(window.mediadesk.breakdown.runBatch({referenceIds:[requested.id]}));
      if (id !== request.current) return;
      if (!result.results[0]?.ok) throw new Error(result.results[0]?.error || '未生成拆解报告，请重试。');
      if (!await loadReport(requested.id)) return;
      await loadList();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runText = async (): Promise<void> => {
    if (busy) return;
    if (Array.from(inputText.trim()).length < 30) {
      toast.notify('请至少粘贴 30 字口播逐字稿。', 'error');
      return;
    }
    const id = request.current;
    setBusy('breakdown');
    try {
      const result = await unwrap(
        window.mediadesk.breakdown.runFromText({
          text: inputText.trim(),
          ...(inputTitle.trim().length === 0 ? {} : { title: inputTitle.trim() }),
        }),
      );
      if (id !== request.current || !await loadReport(result.referenceId)) return;
      setInputText('');
      setInputTitle('');
      await loadList();
      toast.notify('8 章节深度拆解完成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runInput = async (): Promise<void> => {
    if (busy || shareInput.trim().length === 0) {
      return;
    }
    const id = request.current;
    setBusy('input');
    try {
      if (direct) {
        setDouyin(null);
        const item = await unwrap(window.mediadesk.resolver.resolve(shareInput.trim(), true, 'douyin_public'));
        if (id === request.current) setDouyin(item);
        return;
      }
      const result = await unwrap(window.mediadesk.breakdown.runFromInput(shareInput.trim()));
      if (id !== request.current || !await loadReport(result.referenceId)) return;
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
    // A filtered-out card needs to mount before it can receive focus.
    if (!visibleStages.some((stage) => stage.id === stageId)) {
      flushSync(() => setStageFilter('all'));
      toast.notify('已切回全部段落并定位。', 'success');
    }
    setActiveStageId(stageId);
    focusReportItem(stageRefs.current[stageId], 'center');
  };

  const revealScript = (index: number): void => {
    setActiveScriptIdx(index);
    focusReportItem(scriptRefs.current[index], 'center');
  };

  const copyText = async (text: string, name: string): Promise<void> => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.notify(`${name}已复制。`, 'success');
    } catch (error) {
      toast.notify(`复制失败：${errorMessage(error)}`, 'error');
    }
  };

  const download = (type: 'prompter' | 'report'): void => {
    if (!report || !currentDraft || !reference || busy || (!complete && type === 'prompter')) return;
    const markdown = type === 'report';
    const text = markdown ? reportMarkdown(reference.title, originalText, report, currentDraft) : spokenText(currentDraft, true);
    const blob = new Blob([text], { type: markdown ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${fileTitle(reference.title)}-${rewritten ? '改写' : '原稿'}-${markdown ? '完整报告.md' : '提词稿.txt'}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const reopenText = (): void => {
    if (!reference || busy) return;
    if (inputText.trim() && !window.confirm('用当前报告的原稿替换入口中已填写的逐字稿？')) return;
    flushSync(() => {
      setInputTitle(reference.title);
      setInputText(originalText);
      setReference(null);
      setReport(null);
      setRewriteDraft(null);
    });
    focusReportItem(transcriptField.current, 'center');
  };

  const rewrite = async (): Promise<void> => {
    if (!report || busy || !complete) return;
    if (reference === null || productContext.trim().length === 0) {
      toast.notify('请填写你的产品/行业/门店。', 'error');
      return;
    }
    const id = request.current;
    setBusy('rewrite');
    try {
      const next = await unwrap(
        window.mediadesk.breakdown.rewriteForProduct({
          referenceId: reference.id,
          productContext: productContext.trim(),
        }),
      );
      if (id !== request.current) return;
      const draft = (next as DeepBreakdownReportDto).readyToShoot;
      if (!draft || draft.segments?.length !== report.readyToShoot.segments.length ||
          !draft.segments.every((segment) => segment.spokenText?.trim())) {
        throw new Error('改写结果不完整，已保留之前的逐字稿，请重试。');
      }
      setRewriteDraft(draft);
      setShowRewrite(true);
      toast.notify('已生成改写稿，可对照原稿或转入项目。', 'success');
    } catch (error) {
      if (id === request.current) toast.notify(errorMessage(error), 'error');
    } finally {
      if (id === request.current) setBusy(null);
    }
  };

  const sendToCopy = async (destination: 'studio' | 'shortcopy'): Promise<void> => {
    if (!reference || !complete || busy) return;
    const id = request.current;
    setBusy('send');
    let created = false;
    try {
      const result = await unwrap(window.mediadesk.breakdown.sendToCopy(reference.id, scriptText));
      created = true;
      await refreshProjects();
      if (id !== request.current) return;
      if (destination === 'shortcopy') openShortCopy(result.projectId);
      else openStudio(result.projectId);
      toast.notify(`已将${rewritten ? '改写稿' : '原稿'}送入${destination === 'shortcopy' ? '短视频文案' : '创作室'}。`, 'success');
    } catch (error) {
      if (id === request.current) {
        toast.notify(created ? '口播稿已保存，请在工作台刷新查看，不要重复创建。' : errorMessage(error), 'error');
      }
    } finally {
      if (id === request.current) setBusy(null);
    }
  };

  const saveAsFramework = async (): Promise<void> => {
    if (reference === null || busy) return;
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

  const headerActions = (
    <>
      {report === null ? null : (
        <Button variant="secondary" size="sm" disabled={!originalText.trim()} onClick={() => void copyText(originalText, '原始逐字稿')}>
          复制原始逐字稿
        </Button>
      )}
      {report ? (
        <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => download('report')}>
          下载完整报告 .md
        </Button>
      ) : (
        <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void loadList()}>
          <Icon name="refresh" size={13} />
          刷新历史
        </Button>
      )}
    </>
  );

  const history = reports.filter((item) => item.title.toLowerCase().includes(historyQuery.trim().toLowerCase()));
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
        subtitle="从原稿拆解节奏与结构，按你的产品改写，再转入创作项目"
        actions={headerActions}
      />
      <div ref={canvas} className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        {report === null || reference === null || !currentDraft ? (
          <>
            {busy === 'load' && <div className="workflow-note" role="status">正在读取拆解报告…</div>}
            {requested && <div className="workflow-note" role="status">
              <strong>{requested.title}</strong>
              {needsTranscript ? <>
                逐字稿不足 30 字，不会根据标题拆解。补录后可用下方逐字稿单独拆解。
                <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => {
                  if (!inputText.trim()) {
                    suggestTitle(requested.title);
                    setInputText(requested.contentText);
                  }
                  transcriptField.current?.focus();
                }}>补录逐字稿</Button>
              </> : <>
                暂未读取到报告，可对这条素材直接发起 AI 拆解。
                <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => void runSelected()}>{busy === 'selected' ? '拆解中…' : '拆解当前素材'}</Button>
              </>}
              <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setRequested(null)}>取消选择</Button>
            </div>}
            <div className="share-box">
              <input
                className="input"
                aria-label="待拆解的分享链接" value={shareInput}
                placeholder="粘贴抖音/小红书/B站/YouTube/公众号链接或口令"
                disabled={busy !== null}
                onChange={(event) => { setDouyin(null); setShareInput(event.target.value); }}
                onKeyDown={(event) => {
                  if (direct && event.key === 'Enter' && !event.repeat && !event.nativeEvent.isComposing && !busy) {
                    event.preventDefault();
                    void runInput();
                  }
                }}
              />
              <Button variant="primary" disabled={busy !== null || !shareInput.trim()} onClick={() => void runInput()}>
                {busy === 'input' ? '解析中…' : direct ? '抖音直连解析' : '链接拆解'}
              </Button>
            </div>
            {direct && <div className="dy-follow-up">
              <p className="field-hint" role="status">
                {busy === 'input' ? '正在定位作品并读取公开资料…' : '只连接抖音官方公开地址，不自动入库或调用模型。'}
              </p>
              {douyin && <>
                <DouyinResult item={douyin} />
                {douyin.transcript ? <>
                  <details><summary>查看公开字幕</summary><pre>{douyin.transcript}</pre></details>
                  <Button size="sm" disabled={busy !== null} onClick={() => {
                    if (inputText.trim() && !window.confirm('用公开字幕替换下方已有逐字稿？')) return;
                    setInputText(douyin.transcript ?? '');
                    suggestTitle(douyin.title);
                    transcriptField.current?.focus();
                  }}>填入下方逐字稿</Button>
                </> : <Button size="sm" variant="secondary" onClick={() => {
                  if (!inputText.trim()) suggestTitle(douyin.title);
                  transcriptField.current?.focus();
                }}>手动补录逐字稿</Button>}
                <p className="field-hint">只有点击「开始 8 章节拆解」才会将下方逐字稿发送给已配置的模型。自有视频也可在「剪辑与素材」中手动整理字幕。</p>
              </>}
            </div>}
            <div className="card" style={{ marginBottom: 14 }}>
              <div
                className="card-body"
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <div className="field">
                  <label className="field-label">标题（可选）</label>
                  <input
                    className="input"
                    aria-label="逐字稿标题" readOnly={busy !== null} value={inputTitle}
                    onChange={(event) => { autoTitle.current = ''; setInputTitle(event.target.value); }}
                  />
                </div>
                <div className="field">
                  <label className="field-label">口播逐字稿 · 已输入 {Array.from(inputText.trim()).length} 字（至少 30 字）</label>
                  <textarea
                    className="textarea"
                    rows={7}
                    data-testid="breakdown-text-input" ref={transcriptField}
                    aria-label="口播逐字稿" readOnly={busy !== null} value={inputText}
                    onChange={(event) => setInputText(event.target.value)}
                  />
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="breakdown-run-text"
                  disabled={busy !== null || Array.from(inputText.trim()).length < 30}
                  onClick={() => void runText()}
                >
                  {busy === 'breakdown' ? '8 章节拆解中…' : '开始 8 章节拆解'}
                </Button>
              </div>
            </div>
            <div className="row-between report-history-heading">
              <div className="section-title">最新拆解 · {history.length} 份</div>
              {reports.length > 0 && (
                <input className="input" type="search" aria-label="搜索历史拆解标题" placeholder="按标题搜索历史报告"
                  value={historyQuery} onChange={(event) => setHistoryQuery(event.currentTarget.value)} />
              )}
            </div>
            {reports.length === 0 ? (
              <EmptyState
                icon="film"
                title="还没有拆解报告"
                description="粘贴口播逐字稿或链接开始；拆解报告会落库并在这里显示。"
              />
            ) : history.length === 0 ? (
              <div role="status" className="workflow-note">
                没有匹配的报告。
                <Button variant="ghost" size="sm" onClick={() => setHistoryQuery('')}>清除搜索</Button>
              </div>
            ) : (
              <div className="activity-list">
                {history.map((item) => (
                  <button
                    key={item.referenceId}
                    type="button"
                    className="activity-row"
                    disabled={busy !== null} onClick={() => void loadReport(item.referenceId)}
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
                <div className="page-title" tabIndex={-1} style={{ fontSize: 18 }}>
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
                  disabled={busy !== null}
                  onClick={() => {
                    if (rewriteDraft && !window.confirm('改写稿还未保存为项目，返回后只保留原报告。确定返回吗？')) return;
                    setRewriteDraft(null);
                    setReport(null);
                    setReference(null);
                  }}
                >
                  返回入口
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null || !complete}
                  onClick={() => void sendToCopy('studio')}
                >
                  {busy === 'send' ? '正在转稿…' : `${rewritten ? '改写稿' : '原稿'} · 创建项目并进入创作室 →`}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null || !report.stages.length}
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
                aria-pressed={tab === 'report'} onClick={() => setTab('report')}
              >
                8 章节报告
              </button>
              <button
                type="button"
                className={`chip${tab === 'comments' ? ' is-on' : ''}`}
                aria-pressed={tab === 'comments'} onClick={() => setTab('comments')}
              >
                评论到文案
              </button>
            </div>

            {tab === 'report' ? (
              <div className="breakdown-report">
                <nav className="report-contents" aria-label="报告目录">
                  {chapters.map((name, index) => (
                    <button key={name} type="button" aria-current={chapter === index ? 'location' : undefined}
                      onClick={() => goTo(index)}>{name}</button>
                  ))}
                  <select aria-label="跳到报告章节" value="" onChange={(event) => goTo(Number(event.currentTarget.value))}>
                    <option value="" disabled>第 {chapter + 1} 章 · {chapters[chapter]}</option>
                    {chapters.map((name, index) => <option key={name} value={index}>{index + 1} · {name}</option>)}
                  </select>
                  <button className="report-top" type="button" onClick={() => goTo(-1)}>回顶部 ↑</button>
                </nav>
                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>一、核心结论</h2>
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
                  <h2 className="report-section-title" tabIndex={-1}>二、量化基本面</h2>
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
                  <h2 className="report-section-title" tabIndex={-1}>三、文案架构与表达机制</h2>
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
                      转场手法 {report.copyArchitecture.transitions.techniqueTag}
                    </div>
                    {report.copyArchitecture.transitions.items.map((item, index) => (
                      <div key={index} className="text-xs">
                        {item.fromTo} → 「{item.sentence}」：{item.whyItWorks}
                      </div>
                    ))}
                  </div>
                  <div className="deconstruct-block">
                    <div className="deconstruct-label">金句</div>
                    {report.copyArchitecture.metaphorsAndCases.goldenQuotes.map((quote, index) => (
                      <div key={index} className="text-xs">
                        「{quote}」
                      </div>
                    ))}
                  </div>
                </section>

                <section className="report-section" data-testid="breakdown-stages">
                  <div className="row-between">
                    <h2 className="report-section-title" tabIndex={-1}>四、全片逐字稿与节奏比例尺</h2>
                    <div className="discover-tabs" style={{ marginBottom: 0 }}>
                      {(['all', 'hook', 'cta'] as StageFilter[]).map((filter) => (
                        <button
                          key={filter}
                          type="button"
                          className={`chip${stageFilter === filter ? ' is-on' : ''}`}
                          aria-pressed={stageFilter === filter}
                          disabled={filter !== 'all' && !report.stages.some((stage) => stage.roleTag === filter)}
                          onClick={() => { setStageFilter(filter); setActiveStageId(null); }}
                        >
                          {filter === 'all' ? '全部' : filter === 'hook' ? '钩子' : '转化'}
                        </button>
                      ))}
                    </div>
                  </div>
                  {!report.stages.length ? (
                    <div className="workflow-note" role="status">
                      报告没有可定位的段落，可补全原稿后重新拆解。
                      <Button variant="ghost" size="sm" disabled={busy !== null} onClick={reopenText}>带原稿回到入口</Button>
                    </div>
                  ) : (
                    <>
                      <div className="row-between report-jump">
                        <span className="field-hint" role="status">
                          显示 {visibleStages.length} / {report.stages.length} 段 · 节奏按原稿估算，点击色块定位
                        </span>
                        <select aria-label="按名称定位段落" value="" onChange={(event) => revealStage(event.currentTarget.value)}>
                          <option value="" disabled>跳到片段…</option>
                          {report.stages.map((stage, index) => (
                            <option key={stage.id} value={stage.id}>{index + 1} · {stage.name} · {stage.rangeLabel}</option>
                          ))}
                        </select>
                      </div>
                      <div className="stage-scale" data-testid="stage-scale" role="group" aria-label="节奏比例尺">
                        {report.stages.map((stage, index) => (
                          <button
                            key={stage.id}
                            type="button"
                            className="stage-segment"
                            style={{ flex: `${Math.max(stage.pct, 1)} 1 0`, backgroundColor: stage.color }}
                            title={`第 ${index + 1} 段 · ${stage.name} · ${stage.rangeLabel} · ${stage.pct}%`}
                            aria-label={`定位第 ${index + 1} 段：${stage.name}，${stage.rangeLabel}，占 ${stage.pct}%`}
                            aria-pressed={activeStageId === stage.id}
                            onClick={() => revealStage(stage.id)}
                          >
                            <span>{stage.pct}%</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {visibleStages.map((stage) => (
                    <div
                      key={stage.id}
                      ref={(node) => {
                        stageRefs.current[stage.id] = node;
                      }}
                      className={`stage-card${activeStageId === stage.id ? ' is-highlighted' : ''}`}
                      data-stage-id={stage.id}
                      role="group" tabIndex={-1} aria-label={stage.name}
                    >
                      <div className="row-between">
                        <span className="stage-card-title">
                          第 {report.stages.indexOf(stage) + 1} 段 · {stage.name}（{stage.rangeLabel} · {stage.pct}%）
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
                        {stage.purpose}
                      </div>
                      <div className="stage-transcript">{stage.transcriptSegment}</div>
                      <div className="text-xs muted">可复用结构：{stage.reusableStructureTip}</div>
                    </div>
                  ))}
                  <Button variant="ghost" size="sm" disabled={!originalText.trim()} onClick={() => void copyText(originalText, '原始逐字稿')}>
                    复制纯文本逐字稿
                  </Button>
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>五、视觉构件与拍摄建议</h2>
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
                  <h2 className="report-section-title" tabIndex={-1}>六、可复用填空模板</h2>
                  {report.fillBlankTemplate.steps.map((step, index) => (
                    <div key={index} className="deconstruct-block">
                      <div className="deconstruct-label">
                        {step.secRange} · {step.stepName}
                      </div>
                      <div className="text-sm">{step.patternWithSlots}</div>
                      <div className="text-xs muted">{step.functionNote}</div>
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>七、定位差异化与结构链</h2>
                  <div className="script-chain" data-testid="structure-chain">
                    {report.differentiation.structureNodes.map((node, index) => (
                      <button
                        key={index}
                        type="button"
                        aria-pressed={activeScriptIdx === index}
                        disabled={!currentDraft.segments[index]}
                        className={`chip${activeScriptIdx === index ? ' is-on' : ''}`}
                        onClick={() => revealScript(index)}
                      >
                        {String(index + 1).padStart(2, '0')} {node}
                      </button>
                    ))}
                  </div>
                  {report.differentiation.upgradeActions.map((action, index) => (
                    <div key={index} className="text-xs muted">
                      - {action}
                    </div>
                  ))}
                </section>

                <section className="report-section">
                  <h2 className="report-section-title" tabIndex={-1}>八、直接开拍 · 口播稿</h2>
                  <div className="report-draft-info">
                    {rewriteDraft && (
                      <div className="row" role="group" aria-label="切换当前稿件">
                        <button type="button" className={`chip${!rewritten ? ' is-on' : ''}`} aria-pressed={!rewritten}
                          disabled={busy !== null} onClick={() => setShowRewrite(false)}>原稿</button>
                        <button type="button" className={`chip${rewritten ? ' is-on' : ''}`} aria-pressed={rewritten}
                          disabled={busy !== null} onClick={() => setShowRewrite(true)}>改写稿</button>
                      </div>
                    )}
                    <div role="status">
                      {complete ? (
                        <>
                          <strong>{rewritten ? `改写稿 · ${currentDraft.customProductPrompt}` : '原稿分段'}</strong>
                          {' · '}{Array.from(scriptText.replace(/\n/g, '')).length} 字。复制、下载和新建项目均使用当前稿。
                          {rewriteDraft && <div>改写仅在本页保留，离开前请下载或转入项目。时间段参考原稿。</div>}
                        </>
                      ) : '口播稿缺少完整段落，请复制原始逐字稿后重新拆解。'}
                    </div>
                  </div>
                  <div className="row report-product" style={{ marginBottom: 10 }}>
                    <input
                      className="input"
                      aria-label="产品背景" disabled={busy !== null || !complete} value={productContext}
                      placeholder="输入你的产品/行业/门店，如：同城私房烘焙店引流"
                      onChange={(event) => setProductContext(event.target.value)}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="breakdown-rewrite"
                      disabled={busy !== null || !complete || !productContext.trim()}
                      onClick={() => void rewrite()}
                    >
                      {busy === 'rewrite' ? '重写中…' : '按我的产品重写逐字稿'}
                    </Button>
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
                    <Button variant="secondary" size="sm" disabled={busy !== null || !complete}
                      onClick={() => void copyText(scriptText, rewritten ? '改写稿' : '原稿')}>
                      复制当前口播稿
                    </Button>
                    <Button variant="secondary" size="sm" disabled={busy !== null || !complete} onClick={() => download('prompter')}>
                      下载提词稿 .txt
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy !== null || !complete}
                      onClick={() => void sendToCopy('shortcopy')}
                    >
                      送入短视频文案画布 →
                    </Button>
                  </div>
                  <div className="segments-grid" data-testid="ready-segments">
                    {currentDraft.segments.map((segment, index) => (
                      <div
                        key={segment.no}
                        role="group" tabIndex={-1} aria-label={`口播第 ${index + 1} 段：${segment.name}`}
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
            ) : null}
            <CommentWorkbench key={reference.id} referenceId={reference.id} visible={tab === 'comments'}
              blocked={busy !== null} />
          </>
        )}
      </div>
    </div>
  );
}
