import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import type {
  MediaAssetDto,
  PlatformDto,
  PlatformExportResultDto,
  PublishRecordDto,
  ReviewAnalysisDto,
  WechatExportDto,
  WechatInfoDto,
  WechatRenderDto,
  WechatThemeDto
} from '../shared/types';
import { useApp } from '../state/AppContext';
import '../styles/workflows.css';
import { MarkPublishedDialog } from '../features/publishing/MarkPublishedDialog';
import { PlatformPublishingPanel } from '../features/publishing/PlatformPublishingPanel';
import { PublicationFollowUp } from '../features/review/PublicationFollowUp';
import type { MetricsForm, PublishTab } from '../features/publishing/publicationPolicy';
import { EMPTY_METRICS, metricsToForm, publicationPreflight, publicationTime, toNumberOrUndefined, validPostLink } from '../features/publishing/publicationPolicy';
import { PublicationPreflightCard } from '../features/publishing/PublicationPreflightCard';
import { PublicationProjectPicker } from '../features/publishing/PublicationProjectPicker';
import { PublicationRecordDialog } from '../features/publishing/PublicationRecordDialog';
import { PublicationReviewPanel } from '../features/review/PublicationReviewPanel';
import { PublicationTabs } from '../features/publishing/PublicationTabs';
import { usePublicationFollowUp } from '../features/review/usePublicationFollowUp';
import { usePublicationVideo } from '../features/publishing/usePublicationVideo';
import { WechatPublishingPanel } from '../features/publishing/WechatPublishingPanel';

export function PublishPage({ mode = 'full' }: { mode?: 'full' | 'wechat' }): ReactNode {
  const { activeProjectId, activeAccountId, info } = useApp();
  return <ProjectPublishing key={JSON.stringify([info?.engine.workspaceRoot, activeAccountId, activeProjectId, mode])} mode={mode} />;
}

function ProjectPublishing({ mode }: { mode: 'full' | 'wechat' }): ReactNode {
  const { activeProjectId: selectedId, visibleProjects: projects, setActiveProjectId, setPage, refreshAccounts, scriptDrafts } = useApp();
  const activeProject = projects.find((p) => p.id === selectedId) ?? null;
  const activeProjectId = activeProject?.id ?? null;
  const mounted = useRef(false);
  const source = useRef<string | null>(null);
  const defaults = useRef({ title: '', digest: '' });
  const [configError, setConfigError] = useState('');
  const [retryConfig, setRetryConfig] = useState(0);
  const renderSeq = useRef(0);
  const recordsSeq = useRef(0);
  const scanSeq = useRef(0);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState('');
  const [recordError, setRecordError] = useState('');
  const toast = useToast();

  const { handoff, setHandoff } = useApp();
  const reviewEntry = mode === 'full' && handoff?.projectId === selectedId && handoff.route === 'review' ? handoff : null;
  const [tab, setTab] = useState<PublishTab>(reviewEntry ? 'review' : 'wechat');
  useEffect(() => { if (reviewEntry) setHandoff(null); }, [reviewEntry, setHandoff]);
  const [themes, setThemes] = useState<WechatThemeDto[]>([]);
  const [themeId, setThemeId] = useState('ink');
  const [wechatTitle, setWechatTitle] = useState('');
  const [wechatDigest, setWechatDigest] = useState('');
  const [rendered, setRendered] = useState<(WechatRenderDto & { source: string }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [wechatInfo, setWechatInfo] = useState<WechatInfoDto | null>(null);
  const [appIdInput, setAppIdInput] = useState('');
  const [appSecretInput, setAppSecretInput] = useState('');
  const [mediaAssets, setMediaAssets] = useState<MediaAssetDto[]>([]);
  const [coverAssetId, setCoverAssetId] = useState('');
  const [titleVariants, setTitleVariants] = useState<string[]>([]);
  const [wechatExport, setWechatExport] = useState<WechatExportDto | null>(null);

  const [platforms, setPlatforms] = useState<PlatformDto[]>([]);
  const [platformId, setPlatformId] = useState('douyin');
  const [platformResult, setPlatformResult] = useState<(PlatformExportResultDto & { source: string }) | null>(null);

  const [publishModal, setPublishModal] = useState<{
    recordId: string;
    url: string;
    at: string;
  } | null>(null);

  const [records, setRecords] = useState<PublishRecordDto[]>([]);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(reviewEntry?.recordId ?? null);
  const [metricsForm, setMetricsForm] = useState<MetricsForm>(EMPTY_METRICS);
  const [recordNotes, setRecordNotes] = useState('');
  const [analysis, setAnalysis] = useState<ReviewAnalysisDto | null>(null);
  const [showCreateRecord, setShowCreateRecord] = useState(false);
  const [preflightChecks, setPreflightChecks] = useState<Record<string, boolean>>({});
  const [showFormulas, setShowFormulas] = useState(false);
  const [formulaTopic, setFormulaTopic] = useState('');
  const [scanHitCount, setScanHitCount] = useState<number | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [newRecordPlatform, setNewRecordPlatform] = useState('douyin');
  const [newRecordUrl, setNewRecordUrl] = useState('');
  const [newRecordAt, setNewRecordAt] = useState('');
  const registration = useRef('');
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [formEpoch, setFormEpoch] = useState(0);
  const reviewBusy = busy !== null || recordsLoading;

  const selectedRecord = records.find((record) => record.id === selectedRecordId) ?? null;

  const reviewDirty = selectedRecord !== null && (recordNotes !== selectedRecord.reviewNotes ||
    JSON.stringify(metricsForm) !== JSON.stringify(metricsToForm(selectedRecord)));
  const hasDraft = (activeProjectId && scriptDrafts.current.get(activeProjectId)?.content != null) || false;
  const previewStale = rendered !== null && (rendered.title !== wechatTitle || rendered.digest !== wechatDigest || rendered.themeId !== themeId);
  const wechatReady = rendered !== null && !previewStale && !renderError && !rendering && !hasDraft;
  const previewReady = tab === 'wechat' ? wechatReady : !hasDraft && platformResult?.manifest.platform === platformId;
  const canPush = wechatReady && !!coverAssetId && wechatInfo?.appIdConfigured && wechatInfo.secretConfigured;
  const resetChecks = useCallback(() => {
    ++scanSeq.current;
    setScanBusy(false);
    setScanHitCount(null);
    setPreflightChecks({});
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      ++renderSeq.current;
      ++scanSeq.current;
      ++recordsSeq.current;
    };
  }, []);

  useEffect(resetChecks, [resetChecks, wechatTitle, wechatDigest, themeId, tab, platformId, coverAssetId, rendered, platformResult]);
  useEffect(() => setWechatExport(null), [wechatTitle, wechatDigest, themeId, rendered]);

  // An external save may not emit an event in this window. Compare the exact
  // disk text before using a preview and again after long-running operations.
  const readSaved = useCallback(async (expected?: string): Promise<string> => {
    if (!activeProjectId || !mounted.current) throw new Error('请先选择项目。');
    const invalidate = (message: string) => {
      resetChecks();
      setWechatExport(null);
      setPlatformResult(null);
      setRendered(null);
      setRenderError(message);
    };
    let text: string;
    try {
      text = (await unwrap(window.mediadesk.script.read(activeProjectId))).content;
    } catch (error) {
      if (mounted.current) invalidate(errorMessage(error));
      throw error;
    }
    if (!mounted.current) throw new Error('当前项目已切换。');
    const changed = source.current !== null && source.current !== text;
    source.current = text;
    const message = text.trim() ? '已保存的正文发生变化，请刷新预览或重新生成导出包。' : '请先保存正文，再准备发布。';
    const mismatch = expected !== undefined && expected !== text;
    if (changed || mismatch || !text.trim()) invalidate(message);
    if (mismatch || !text.trim()) throw new Error(message);
    return text;
  }, [activeProjectId, resetChecks]);

  useEffect(() => {
    const onFocus = () => {
      if (!busy && !rendering && source.current !== null) void readSaved(source.current).catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [readSaved, busy, rendering]);

  const imageAssets = mediaAssets.filter(
    (asset) => asset.kind === 'image' || asset.kind === 'cover',
  );

  const runPreflightScan = async (): Promise<void> => {
    if (activeProjectId === null) {
      toast.notify('请先选择要检查的项目。', 'error');
      return;
    }
    const seq = ++scanSeq.current;
    setScanBusy(true);
    setScanHitCount(null);
    try {
      const current = tab === 'wechat' ? rendered : platformResult;
      const script = await readSaved(current?.source);
      if (seq !== scanSeq.current) return;
      const adaptation = platformResult?.adaptation;
      const fields = tab === 'wechat' ? [wechatTitle, wechatDigest] :
        [adaptation?.title ?? activeProject?.title, adaptation?.summary, ...(adaptation?.tags ?? activeProject?.tags ?? [])];
      const text = [...fields, script].filter(Boolean).join('\n');
      const result = await unwrap(
        window.mediadesk.copy.scan({ projectId: activeProjectId, text }),
      );
      if (seq !== scanSeq.current) return;
      await readSaved(script);
      if (seq !== scanSeq.current) return;
      setScanHitCount(result.hits.length);
      if (result.hits.length > 0) {
        toast.notify(`合规扫描发现 ${result.hits.length} 处风险，发布前请到短视频文案页处理。`, 'info');
      } else {
        toast.notify('已检查标题和已保存的文案，未检测到风险词。', 'success');
      }
    } catch (error) {
      if (seq === scanSeq.current) toast.notify(errorMessage(error), 'error');
    } finally {
      if (seq === scanSeq.current) setScanBusy(false);
    }
  };

  const preflight=publicationPreflight({tab,platformId,wechatTitle,activeProject,platforms,coverAssetId,platformResult,imageAssets,scanHitCount,preflightChecks,previewReady});
  const {coldStartRecord,coldChecks,toggleColdCheck}=usePublicationFollowUp(records);

  const { videoInventory, publishVideo, videoCovers, prepareVideo } = usePublicationVideo(activeProjectId, setBusy, toast);

  const fetchRecords = useCallback(async () => {
    if (!activeProjectId) return [];
    const rows = await unwrap(window.mediadesk.publish.records(activeProjectId));
    return rows.filter((row) => row.projectId === activeProjectId);
  }, [activeProjectId]);

  const loadRecords = useCallback(async (resetForm = false) => {
    if (!activeProjectId) return;
    const seq = ++recordsSeq.current;
    setRecordsLoading(true);
    setRecordError('');
    try {
      const list = await fetchRecords();
      if (seq !== recordsSeq.current) return;
      setRecords(list);
      setSelectedRecordId((current) => list.some((record) => record.id === current) ? current : list[0]?.id ?? null);
      if (resetForm) setFormEpoch((n) => n + 1);
    } catch (error) {
      if (seq === recordsSeq.current) setRecordError(errorMessage(error));
    } finally {
      if (seq === recordsSeq.current) setRecordsLoading(false);
    }
  }, [activeProjectId, fetchRecords]);

  const refreshRecords = () => {
    if (reviewBusy || (reviewDirty && !window.confirm('刷新将丢弃未保存的复盘编辑，确定继续？'))) return;
    void loadRecords(true);
  };

  const displaySaved = (row: PublishRecordDto) => {
    if (!mounted.current || row.projectId !== activeProjectId) return;
    ++recordsSeq.current;
    setRecordsLoading(false);
    setRecordError('');
    setRecords((list) => [row, ...list.filter((item) => item.id !== row.id)]);
    setSelectedRecordId(row.id);
    setMetricsForm(metricsToForm(row));
    setRecordNotes(row.reviewNotes);
    setAnalysis(null);
  };

  useEffect(() => {
    void (async () => {
      try {
        setConfigError('');
        const [themeList, platformList, info] = await Promise.all([
          unwrap(window.mediadesk.publish.themes()),
          unwrap(window.mediadesk.publish.platforms()),
          unwrap(window.mediadesk.publish.wechatInfo()),
        ]);
        if (!mounted.current) return;
        if (!themeList.length || !platformList.length) throw new Error('没有可用的排版主题或目标平台。');
        setThemes(themeList);
        setPlatforms(platformList);
        setWechatInfo(info);
        if (themeList[0] !== undefined) {
          setThemeId(themeList[0].id);
        }
        if (platformList[0] !== undefined) {
          setPlatformId(platformList[0].id);
          setNewRecordPlatform(platformList[0].id);
        }
      } catch (error) {
        if (mounted.current) setConfigError(errorMessage(error));
      }
    })();
  }, [retryConfig]);

  const renderWechat = useCallback(
    async (theme: string, title?: string, digest?: string) => {
      if (activeProjectId === null) {
        return;
      }
      const seq = ++renderSeq.current;
      setRendering(true);
      setRendered(null);
      setRenderError('');
      resetChecks();
      try {
        const text = await readSaved();
        if (seq !== renderSeq.current) return;
        const customTitle = title?.trim() && title !== defaults.current.title;
        const customDigest = digest?.trim() && digest !== defaults.current.digest;
        const result = await unwrap(
          window.mediadesk.publish.render({
            projectId: activeProjectId, themeId: theme, markdown: text,
            ...(customTitle ? { title } : {}),
            ...(customDigest ? { digest } : {}),
          }),
        );
        if (seq !== renderSeq.current) return;
        await readSaved(text);
        if (seq !== renderSeq.current) return;
        if (!customTitle) defaults.current.title = result.title;
        if (!customDigest) defaults.current.digest = result.digest;
        setRenderError('');
        setRendered({ ...result, source: text });
        setWechatTitle((current) => current === (title ?? '') ? result.title : current);
        setWechatDigest((current) => current === (digest ?? '') ? result.digest : current);
      } catch (error) {
        if (seq === renderSeq.current) setRenderError(errorMessage(error));
      } finally {
        if (seq === renderSeq.current) setRendering(false);
      }
    },
    [activeProjectId, readSaved, resetChecks],
  );

  useEffect(() => {
    if (activeProjectId === null) {
      setRendered(null);
      setMediaAssets([]);
      setRecords([]);
      return;
    }
    void (async () => {
      try {
        const assets = await unwrap(window.mediadesk.media.list(activeProjectId));
        setMediaAssets(assets);
        const cover = assets.find(
          (asset) =>
            (asset.kind === 'cover' || asset.kind === 'image') && asset.meta['isCover'] === true,
        );
        setCoverAssetId(cover?.id ?? '');
      } catch {
        setMediaAssets([]);
      }
      await loadRecords();
      // Rendering follows the current theme, never a previous project's defaults.
    })();
    // 项目切换时重建上下文；主题变化由独立 effect 处理。
  }, [activeProjectId, loadRecords]);

  useEffect(() => {
    if (activeProjectId !== null && themes.length) {
      void renderWechat(themeId, wechatTitle, wechatDigest);
    }
    // 仅主题切换时重渲染，避免标题输入时每键一次 IPC。
  }, [themeId, themes, activeProjectId]);

  useEffect(() => {
    if (selectedRecord === null) {
      setMetricsForm(EMPTY_METRICS);
      setRecordNotes('');
      setAnalysis(null);
      return;
    }
    setMetricsForm(metricsToForm(selectedRecord));
    setRecordNotes(selectedRecord.reviewNotes);
    setAnalysis(null);
  }, [selectedRecordId, selectedRecord?.reviewVersion, formEpoch]);

  const saveWechatConfig = async (): Promise<void> => {
    if (appIdInput.trim().length === 0 && appSecretInput.trim().length === 0) {
      toast.notify('请填写 AppID 与 AppSecret。', 'error');
      return;
    }
    setBusy('wechat-config');
    try {
      const info = await unwrap(
        window.mediadesk.publish.saveWechatConfig({
          appId: appIdInput,
          appSecret: appSecretInput,
        }),
      );
      setWechatInfo(info);
      setAppIdInput('');
      setAppSecretInput('');
      toast.notify('公众号凭据已保存到本机。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const suggestTitles = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('titles');
    try {
      const result = await unwrap(window.mediadesk.publish.suggestTitles(activeProjectId));
      setTitleVariants(result.titles);
      if (result.digest.length > 0) {
        setWechatDigest(result.digest);
      }
      toast.notify('已生成 6 组备选标题。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const generateWechatCover = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('cover');
    try {
      const result = await unwrap(
        window.mediadesk.media.generateCover({
          projectId: activeProjectId,
          prompt: wechatDigest.trim().length > 0 ? wechatDigest : '',
          aspectRatio: '2.35:1',
          kind: 'cover',
        }),
      );
      const assets = await unwrap(window.mediadesk.media.list(activeProjectId));
      setMediaAssets(assets);
      setCoverAssetId(result.asset.id);
      toast.notify(`2.35:1 封面已生成：${result.asset.relPath}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const exportHtml = async (): Promise<void> => {
    if (!activeProjectId || busy || !wechatReady || !rendered) return;
    setBusy('export-html');
    setWechatExport(null);
    try {
      await readSaved(rendered.source);
      const result = await unwrap(
        window.mediadesk.publish.exportHtml({
          projectId: activeProjectId, themeId, title: wechatTitle, digest: wechatDigest,
          expectedScript: rendered.source,
        }),
      );
      await readSaved(rendered.source);
      setWechatExport(result);
      toast.notify(`已导出：${result.htmlRelPath} 与 ${result.zipRelPath}`, 'success');
    } catch (error) {
      // The script could have changed after the browser's first version check.
      if (mounted.current) await readSaved(rendered.source).catch(() => {});
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyRichText = async (): Promise<void> => {
    if (busy || !rendered || !wechatReady) return;
    setBusy('copy');
    try {
      await readSaved(rendered.source);
      const item = new ClipboardItem({
        'text/html': new Blob([rendered.html], { type: 'text/html' }),
        'text/plain': new Blob([rendered.plainText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      if (mounted.current) toast.notify('已复制富文本，可直接粘贴进公众号编辑器。', 'success');
    } catch (error) {
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const pushDraft = async (): Promise<void> => {
    if (!activeProjectId || busy || !canPush || !rendered) return;
    if (!window.confirm(`将《${wechatTitle}》、摘要、封面和正文发送至公众号 ${wechatInfo?.appIdMasked} 的草稿箱？此操作不会自动发布。`)) return;
    setBusy('push');
    try {
      await readSaved(rendered.source);
      const result = await unwrap(
        window.mediadesk.publish.pushDraft({
          projectId: activeProjectId, themeId, title: wechatTitle, digest: wechatDigest,
          coverAssetId, expectedScript: rendered.source,
        }),
      );
      if (!mounted.current) return;
      toast.notify(`已推送公众号草稿：${result.mediaId}`, 'success');
      await loadRecords();
    } catch (error) {
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const exportPlatform = async (): Promise<void> => {
    if (!activeProjectId || busy || hasDraft || !platforms.some((item) => item.id === platformId)) return;
    setBusy('platform');
    setPlatformResult(null);
    resetChecks();
    try {
      const text = await readSaved();
      const result = await unwrap(window.mediadesk.publish.exportPlatform(activeProjectId, platformId, text));
      if (result.manifest.platform !== platformId) throw new Error('导出包与所选平台不一致，请重新生成。');
      await readSaved(text);
      setPlatformResult({ ...result, source: text });
      await loadRecords();
      if (mounted.current) toast.notify(`已生成 ${result.manifest.label} 导出包。`, 'success');
    } catch (error) {
      if (mounted.current && source.current !== null) await readSaved(source.current).catch(() => {});
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyPlatformText = async (): Promise<void> => {
    if (busy || !platformResult || !previewReady) return;
    const text = `${platformResult.adaptation.title}\n\n${platformResult.adaptation.summary}\n\n${platformResult.adaptation.tags
      .map((tag) => `#${tag.replace(/^#/, '')}`)
      .join(' ')}`;
    setBusy('copy');
    try {
      await readSaved(platformResult.source);
      await navigator.clipboard.writeText(text);
      if (mounted.current) toast.notify('已复制适配文案。', 'success');
    } catch (error) {
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirmPublished = async (): Promise<void> => {
    if (publishModal === null || busy) return;
    if (!validPostLink(publishModal.url)) {
      toast.notify('请填写有效的 http 或 https 发布链接，也可以留空。', 'error');
      return;
    }
    const publishedAt = new Date(publishModal.at);
    if (!Number.isFinite(publishedAt.getTime()) || publishedAt.getTime() > Date.now()) {
      toast.notify('请填写实际发布时间，不能晚于当前时间。', 'error');
      return;
    }
    setBusy('mark-published');
    try {
      await unwrap(
        window.mediadesk.publish.updateRecord(publishModal.recordId, {
          expectedReviewVersion: records.find((row) => row.id === publishModal.recordId)?.reviewVersion,
          status: 'published',
          publishedUrl: publishModal.url.trim().length > 0 ? publishModal.url.trim() : null,
          publishedAt: publishedAt.toISOString(),
        }),
      );
      setPublishModal(null);
      await loadRecords();
      toast.notify('已标记为已发布。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveMetrics = async (): Promise<void> => {
    if (!selectedRecord || reviewBusy) return;
    if (Object.values(metricsForm).some((v) => v.trim() && (!/^\d+$/.test(v.trim()) || !Number.isSafeInteger(Number(v))))) {
      toast.notify('指标需为非负整数；没有数据请留空。', 'error');
      return;
    }
    const metrics = {
      views: toNumberOrUndefined(metricsForm.views),
      likes: toNumberOrUndefined(metricsForm.likes),
      favorites: toNumberOrUndefined(metricsForm.favorites),
      comments: toNumberOrUndefined(metricsForm.comments),
      shares: toNumberOrUndefined(metricsForm.shares),
      followersGained: toNumberOrUndefined(metricsForm.followersGained),
    };
    setBusy('metrics');
    try {
      const row = await unwrap(window.mediadesk.publish.updateRecord(selectedRecord.id, {
        expectedReviewVersion: selectedRecord.reviewVersion, metrics, reviewNotes: recordNotes,
      }));
      if (row.id !== selectedRecord.id || row.projectId !== selectedRecord.projectId) throw new Error('保存结果与当前记录不符。');
      displaySaved(row);
      if (mounted.current) toast.notify('数据与备注已保存。', 'success');
    } catch (error) {
      if (!mounted.current) return;
      const latest = (await fetchRecords().catch(() => [])).find((r) => r.id === selectedRecord.id);
      if (!mounted.current) return;
      if (latest && latest.reviewNotes === recordNotes &&
          (Object.keys(metrics) as (keyof MetricsForm)[]).every((key) => latest.metrics[key] === metrics[key])) {
        displaySaved(latest);
        toast.notify('已重新读取，当前记录已有这些数据。', 'info');
      } else {
        toast.notify(errorMessage(error), 'error');
      }
    } finally {
      setBusy(null);
    }
  };

  const analyzeRecord = async (): Promise<void> => {
    if (!selectedRecord || reviewBusy || reviewDirty) return;
    setBusy('analyze');
    setAnalysis(null);
    try {
      const result = await unwrap(window.mediadesk.publish.analyze(selectedRecord.id, selectedRecord.reviewVersion));
      if (!mounted.current) return;
      if (result.recordId !== selectedRecord.id || result.accountId !== (activeProject?.accountId ?? '')) {
        throw new Error('项目或关联账号已变化，请重新打开项目核对。');
      }
      setAnalysis(result);
      toast.notify('复盘分析完成。', 'success');
    } catch (error) {
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirmReview = async (): Promise<void> => {
    if (reviewBusy || reviewDirty || !activeProject?.accountId || !selectedRecord || !analysis ||
      selectedRecord.projectId !== activeProject.id || analysis.recordId !== selectedRecord.id ||
      analysis.accountId !== activeProject.accountId) return;
    setBusy('confirm');
    try {
      const owner = (await unwrap(window.mediadesk.accounts.list())).find((account) => account.id === analysis.accountId);
      if (!mounted.current) return;
      if (!owner) throw new Error('关联账号已不存在。请重新选择项目。');
      const existing = new Set(owner.learnedNotes.split(/\r?\n/).map((line) => line.trim()));
      const additions = analysis.rules.filter((rule) => !existing.has(rule));
      if (!additions.length) {
        toast.notify('这些规律已存在，未重复写入。', 'info');
        return;
      }
      if (!window.confirm(`把这 ${additions.length} 条规律追加到「${owner.name}」的人设笔记？不会改变发布状态。\n\n${additions.join('\n')}`)) return;
      const result = await unwrap(window.mediadesk.publish.appendReviewRules({
        recordId: selectedRecord.id, projectId: activeProject.id, contextVersion: analysis.contextVersion,
        accountId: owner.id, accountName: owner.name, expectedNotes: owner.learnedNotes,
        rules: additions, confirmed: true,
      }));
      if (!mounted.current) return;
      const message = result.added ? `已追加 ${result.added} 条规律到「${owner.name}」的人设笔记。` : '这些规律已存在，未重复写入。';
      try {
        await refreshAccounts();
        toast.notify(message, result.added ? 'success' : 'info');
      } catch {
        toast.notify(`${message}账号列表刷新失败，请重新打开核对，无需重复写入。`, 'info');
      }
    } catch (error) {
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const startRegistration = () => {
    registration.current = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
    setNewRecordAt(publicationTime());
    setNewRecordUrl('');
    setShowCreateRecord(true);
  };

  const createRecord = async (): Promise<void> => {
    if (!activeProjectId || reviewBusy || !registration.current) return;
    if (!validPostLink(newRecordUrl)) {
      toast.notify('请填写有效的 http 或 https 发布链接，也可以留空。', 'error');
      return;
    }
    const publishedAt = new Date(newRecordAt);
    if (!Number.isFinite(publishedAt.getTime()) || publishedAt.getTime() > Date.now()) {
      toast.notify('请填写实际发布时间，不能晚于当前时间。', 'error');
      return;
    }
    setBusy('add-record');
    try {
      const created = await unwrap(window.mediadesk.publish.createRecord({
        projectId: activeProjectId, requestId: registration.current, platform: newRecordPlatform,
        status: 'published', publishedUrl: newRecordUrl.trim() || null, publishedAt: publishedAt.toISOString(),
      }));
      if (!mounted.current || created.projectId !== activeProjectId) return;
      displaySaved(created);
      setShowCreateRecord(false);
      toast.notify('已登记发布记录。', 'success');
    } catch (error) {
      if (mounted.current) toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const recordLabel = (record: PublishRecordDto): string => {
    const platform = platforms.find((item) => item.id === record.platform)?.label ?? record.platform;
    const labels: Record<string, string> = { exported: '已导出', published: '已发布', draft: '草稿' };
    return `${platform} · ${labels[record.status] ?? record.status}`;
  };

  const hasManualMetadata = !wechatExport && (wechatTitle !== defaults.current.title || wechatDigest !== defaults.current.digest);
  const headerActions = (
    <>
    {projects.length > 0 && <select className="select publish-project" aria-label="选择发布项目" value={activeProjectId ?? ''} disabled={busy !== null}
      onChange={(e) => {
        if ((reviewDirty || previewStale || hasManualMetadata) && !window.confirm('当前项目还有未保存的编辑，确定切换项目吗？')) return;
        setActiveProjectId(e.target.value);
      }}>
      <option value="" disabled>选择项目</option>
      {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
    </select>}
    {activeProjectId && <Button
      variant="secondary"
      size="sm"
      disabled={reviewBusy} onClick={refreshRecords}
    >
      <Icon name="refresh" size={13} />
      刷新数据
    </Button>}
    </>
  );

  if (activeProject === null) {
    return (
      <PublicationProjectPicker model={{ headerActions, projects, setPage, setActiveProjectId }} />
    );
  }

  return (
    <div
      data-testid="page-publish"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title={mode === 'wechat' ? '公众号文案' : '发布与复盘'}
        subtitle={
          mode === 'wechat'
            ? `${activeProject.title} · 5 套主题 · 复制富文本 / ZIP / 官方推草稿`
            : `${activeProject.title} · 公众号排版 / 多平台导出 / 数据复盘`
        }
        actions={headerActions}
      />
      {configError && <div className="workflow-note is-warning" role="alert">
        发布设置读取失败：{configError}<Button onClick={() => setRetryConfig((n) => n + 1)}>重试读取设置</Button>
      </div>}
      {hasDraft && <div className="workflow-note is-warning" role="status">此项目有尚未保存的文案。预览仅显示已保存版本，复制或导出前请先保存。
        <Button size="sm" variant="secondary" onClick={() => setPage('shortcopy')}>返回保存文案</Button></div>}
      {recordError && <div className="workflow-note is-warning" role="alert">{recordError}<Button disabled={reviewBusy} onClick={refreshRecords}>重试读取记录</Button></div>}
      <PublicationTabs model={{ tab, setTab, mode }} />

      {tab === 'review' ? null : (
        <PublicationPreflightCard model={{ preflight, scanBusy, rendering, busy, hasDraft, runPreflightScan, previewReady, preflightChecks, setPreflightChecks }} />
      )}

      {coldStartRecord !== null ? (
        <PublicationFollowUp model={{ coldStartRecord, coldChecks, toggleColdCheck }} />
      ) : null}

      <div className="page-canvas" style={{ display: 'flex', minHeight: 0 }}>
        {tab === 'wechat' ? (
          <WechatPublishingPanel model={{ themes, themeId, busy, setThemeId, wechatTitle, setWechatTitle, wechatDigest, setWechatDigest, suggestTitles, setShowFormulas, formulaTopic, setFormulaTopic, activeProject, rendering, renderWechat, showFormulas, tab, platformId, setTitleVariants, toast, titleVariants, coverAssetId, setCoverAssetId, imageAssets, generateWechatCover, wechatReady, copyRichText, exportHtml, canPush, pushDraft, wechatExport, appIdInput, wechatInfo, setAppIdInput, appSecretInput, setAppSecretInput, saveWechatConfig, renderError, previewStale, rendered, configError }} />
        ) : null}

        {mode === 'full' && tab === 'platform' ? (
          <PlatformPublishingPanel model={{ busy, prepareVideo, videoInventory, publishVideo, videoCovers, platformId, setPlatformResult, setPlatformId, platforms, hasDraft, exportPlatform, platformResult, previewReady, copyPlatformText, activeProjectId, setPublishModal, publicationTime }} />
        ) : null}

        {mode === 'full' && tab === 'review' ? (
          <PublicationReviewPanel model={{ records, reviewBusy, reviewDirty, platforms, startRegistration, selectedRecordId, setSelectedRecordId, recordLabel, selectedRecord, recordError, analyzeRecord, busy, metricsForm, setMetricsForm, recordNotes, setRecordNotes, saveMetrics, setPublishModal, publicationTime, analysis, activeProject, confirmReview }} />
        ) : null}
      </div>

      {publishModal === null ? null : (
        <MarkPublishedDialog model={{ busy, setPublishModal, confirmPublished, publishModal }} />
      )}

      {showCreateRecord ? (
        <PublicationRecordDialog model={{ busy, setShowCreateRecord, createRecord, newRecordPlatform, setNewRecordPlatform, platforms, reviewBusy, newRecordAt, setNewRecordAt, newRecordUrl, setNewRecordUrl }} />
      ) : null}
    </div>
  );
}
