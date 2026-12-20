import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { DouyinResult, isDouyinInput } from '../components/DouyinResult';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage, unwrap } from '../lib/api';
import { fileTitle, reportMarkdown, spokenText } from '../lib/videoReport';
import type {
  BreakdownSummaryDto,
  DeepBreakdownReportDto,
  ReferenceDto,
  ResolvedContentItemDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import '../styles/video-report.css';
import '../styles/workflows.css';
import { BreakdownReportReader } from '../features/library/BreakdownReportReader';

export type StageFilter = 'all' | 'hook' | 'cta';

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
    if (!container || !report) return;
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
  }, [report]);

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

              <BreakdownReportReader model={{ chapters, chapter, goTo, report, stageFilter, setStageFilter, setActiveStageId, busy, reopenText, visibleStages, revealStage, activeStageId, stageRefs, originalText, copyText, activeScriptIdx, currentDraft, revealScript, rewriteDraft, rewritten, setShowRewrite, complete, scriptText, productContext, setProductContext, rewrite, download, sendToCopy, scriptRefs }} />
          </>
        )}
      </div>
    </div>
  );
}
