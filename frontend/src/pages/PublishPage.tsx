import '../styles/workflows.css';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  MediaAssetDto,
  PlatformDto,
  PlatformExportResultDto,
  PublishRecordDto,
  PublishVideoPrepareDto,
  PublishVideoInventoryDto,
  ReviewAnalysisDto,
  WechatExportDto,
  WechatInfoDto,
  WechatRenderDto,
  WechatThemeDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import { applyTitleFormula, formulasForPlatform } from '../lib/titleFormulas';
import { MaitianExportPanel } from '../components/publish/MaitianExportPanel';
import { EpisodeReviewsPanel } from '../components/publish/EpisodeReviewsPanel';

type PublishTab = 'wechat' | 'platform' | 'review';

interface MetricsForm {
  views: string;
  likes: string;
  favorites: string;
  comments: string;
  shares: string;
  followersGained: string;
}

const EMPTY_METRICS: MetricsForm = {
  views: '',
  likes: '',
  favorites: '',
  comments: '',
  shares: '',
  followersGained: '',
};

function toNumberOrUndefined(value: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : undefined;
}

function publicationTime(input?: string | null): string {
  const original = input ? new Date(input) : new Date();
  if (!Number.isFinite(original.getTime())) return '';
  return new Date(original.getTime() - original.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function validPostLink(value: string): boolean {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    return ['https:', 'http:'].includes(url.protocol) && !!url.hostname;
  } catch {
    return false;
  }
}

function metricsToForm(record: PublishRecordDto): MetricsForm {
  return {
    views: record.metrics.views?.toString() ?? '',
    likes: record.metrics.likes?.toString() ?? '',
    favorites: record.metrics.favorites?.toString() ?? '',
    comments: record.metrics.comments?.toString() ?? '',
    shares: record.metrics.shares?.toString() ?? '',
    followersGained: record.metrics.followersGained?.toString() ?? '',
  };
}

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

  const [tab, setTab] = useState<PublishTab>('wechat');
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
  const [videoInventory, setVideoInventory] = useState<PublishVideoInventoryDto | null>(null);
  const [publishVideo, setPublishVideo] = useState<PublishVideoPrepareDto | null>(null);
  const [videoCovers, setVideoCovers] = useState<{ vertical: string; horizontal: string }>({
    vertical: '',
    horizontal: '',
  });
  const [publishModal, setPublishModal] = useState<{
    recordId: string;
    url: string;
    at: string;
  } | null>(null);

  const [records, setRecords] = useState<PublishRecordDto[]>([]);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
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

  const preflight = ((): Array<{ key: string; label: string; status: 'ok' | 'warn' | 'none'; hint: string }> => {
    const platformWindows: Record<string, { label: string; hours: [number, number][] }> = {
      douyin: { label: '抖音', hours: [[12, 13], [19, 21]] },
      xiaohongshu: { label: '小红书', hours: [[10, 11], [21, 23]] },
      wechat: { label: '公众号', hours: [[18, 20]] },
      channels: { label: '视频号', hours: [[18, 22]] },
      bilibili: { label: 'B站', hours: [[18, 22]] },
    };
    const currentPlatform = tab === 'wechat' ? 'wechat' : platformId;
    const win = platformWindows[currentPlatform];
    const hourNow = new Date().getHours();
    const inWindow = win ? win.hours.some(([a, b]) => hourNow >= a && hourNow < b) : false;
    const titleText = tab === 'wechat' ? wechatTitle : (activeProject?.title ?? '');
    const titleLimit = tab === 'wechat' ? 64 : platforms.find((p) => p.id === platformId)?.titleLimit;
    const titleLen = [...titleText].length;
    const coverReady = tab === 'wechat' ? !!coverAssetId :
      platformResult ? platformResult.manifest.files.some((file) => file.name.startsWith('cover')) : imageAssets.length > 0;
    return [
      {
        key: 'title',
        label: `标题（${titleLen}/${titleLimit ?? '—'} 字）`,
        status: !titleLen || !titleLimit ? 'none' : titleLen <= titleLimit ? 'ok' : 'warn',
        hint: !titleLen ? '还没拟标题' : !titleLimit ? '等待读取平台规则' : titleLen <= titleLimit ? '长度在平台建议内' :
          tab === 'wechat' ? '超出建议长度，容易被截断' : `导出时将截到 ${titleLimit} 字`,
      },
      {
        key: 'cover',
        label: '封面图',
        status: coverReady ? 'ok' : 'none',
        hint: coverReady ? '封面已备好' : '还没选封面图',
      },
      {
        key: 'window',
        label: `发布时间窗口（${win?.label ?? currentPlatform}）`,
        status: inWindow ? 'ok' : 'warn',
        hint: inWindow
          ? '现在处于高峰时段'
          : `建议 ${win ? win.hours.map(([a, b]) => `${a}:00-${b}:00`).join('、') : '按粉丝活跃时段'}`,
      },
      {
        key: 'scan',
        label: '合规扫描',
        status: scanHitCount === null ? 'none' : scanHitCount === 0 ? 'ok' : 'warn',
        hint:
          scanHitCount === null
            ? '点右侧按钮扫描当前文案'
            : scanHitCount === 0
              ? '未发现风险词'
              : `发现 ${scanHitCount} 处风险`,
      },
      {
        key: 'ai-label',
        label: 'AI 生成标注（如适用）',
        status: preflightChecks['ai-label'] ? 'ok' : 'none',
        hint: '小红书等平台要求 AI 生成内容主动标注，发布前确认文案/封面已标注',
      },
      {
        key: 'preview',
        label: '预览确认',
        status: previewReady && preflightChecks['preview'] ? 'ok' : 'none',
        hint: previewReady && preflightChecks['preview'] ? '已人工核对' : previewReady ? '已生成，请核对后勾选确认' : '请预览版式与封面裁剪',
      },
    ];
  })();

  const coldStartRecord = ((): PublishRecordDto | null => {
    let best: PublishRecordDto | null = null;
    let bestTime = 0;
    for (const record of records) {
      if (record.status !== 'published' || !record.publishedAt) continue;
      const raw = record.publishedAt;
      const t = Date.parse(raw);
      if (!Number.isNaN(t) && t > bestTime) {
        bestTime = t;
        best = record;
      }
    }
    if (best === null) return null;
    return bestTime <= Date.now() && Date.now() - bestTime < 2 * 3600 * 1000 ? best : null;
  })();
  const [coldChecks, setColdChecks] = useState<Record<string, boolean>>(() => {
    if (coldStartRecord === null) return {};
    try {
      const raw = window.localStorage.getItem(`mediadesk.coldstart.${coldStartRecord.id}`);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (coldStartRecord === null) return;
    try {
      const raw = window.localStorage.getItem(`mediadesk.coldstart.${coldStartRecord.id}`);
      setColdChecks(raw ? (JSON.parse(raw) as Record<string, boolean>) : {});
    } catch {
      setColdChecks({});
    }
    // 只在目标记录变化时重新读取本地提醒状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coldStartRecord?.id]);

  const toggleColdCheck = (key: string, checked: boolean): void => {
    if (coldStartRecord === null) return;
    const next = { ...coldChecks, [key]: checked };
    setColdChecks(next);
    try {
      window.localStorage.setItem(`mediadesk.coldstart.${coldStartRecord.id}`, JSON.stringify(next));
    } catch {
      // localStorage 仅作本机提醒状态，失败不打扰
    }
  };

  const prepareVideo = useCallback(async () => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('prepare-video');
    setVideoInventory(null);
    setPublishVideo(null);
    setVideoCovers({ vertical: '', horizontal: '' });
    try {
      const prepared = await unwrap(window.mediadesk.publish.prepareVideo(activeProjectId));
      if (prepared === null) {
        return;
      }
      if ('videos' in prepared) {
        if (prepared.projectId !== activeProjectId) throw new Error('视频清单与当前项目不一致。');
        setVideoInventory(prepared);
        return;
      }
      setPublishVideo(prepared);
      const [vertical, horizontal] = await Promise.all([
        window.mediadesk.media.readImage(prepared.covers.vertical.id),
        window.mediadesk.media.readImage(prepared.covers.horizontal.id),
      ]);
      setVideoCovers({
        vertical: vertical.ok ? vertical.data.dataUrl : '',
        horizontal: horizontal.ok ? horizontal.data.dataUrl : '',
      });
      for (const warning of prepared.warnings) {
        toast.notify(warning, 'error');
      }
      toast.notify('已完成 ffprobe 预检并抽取首帧双封面。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }, [activeProjectId, toast]);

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
      <div
        data-testid="page-publish"
        style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      >
        <PageHeader title="发布与复盘" subtitle="选择一个项目开始" actions={headerActions} />
        <div className="page-canvas">
          <EmptyState
            icon="share"
            title="尚未选择项目"
            description={projects.length ? '下方显示最近项目，也可在右上角选择任何项目。' : '新建项目并准备好稿件后，就能预览、导出和复盘。'}
            action={
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                {projects.length === 0 ? (
                  <Button variant="primary" size="sm" onClick={() => setPage('workspace')}>
                    去新建第一个项目
                  </Button>
                ) : null}
                {projects.slice(0, 6).map((project) => (
                  <Button
                    key={project.id}
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveProjectId(project.id)}
                  >
                    {project.title}
                  </Button>
                ))}
              </div>
            }
          />
        </div>
      </div>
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
      <div className="publish-tabs">
        <button
          type="button"
          className={`chip${tab === 'wechat' ? ' is-on' : ''}`}
          aria-pressed={tab === 'wechat'} onClick={() => setTab('wechat')}
        >
          公众号
        </button>
        {mode === 'wechat' ? null : (
          <>
            <button
              type="button"
              className={`chip${tab === 'platform' ? ' is-on' : ''}`}
              aria-pressed={tab === 'platform'} onClick={() => setTab('platform')}
            >
              多平台导出
            </button>
            <button
              type="button"
              className={`chip${tab === 'review' ? ' is-on' : ''}`}
              aria-pressed={tab === 'review'} onClick={() => setTab('review')}
            >
              数据复盘
            </button>
          </>
        )}
      </div>

      {tab === 'review' ? null : (
        <section className="card" style={{ margin: '0 24px 12px' }} data-testid="publish-preflight">
          <details className="card-body">
            <summary className="card-title">发布前检查 · 已完成 {preflight.filter((item) => item.status === 'ok').length}/{preflight.length}</summary>
            <div className="row-between">
              <span className="text-xs muted">检查标题、摘要和已保存文案。扫描仅提示部分风险，不替代人工审核。</span>
              <Button variant="secondary" size="sm" disabled={scanBusy || rendering || busy !== null || hasDraft} onClick={() => void runPreflightScan()}>
                {scanBusy ? '扫描中…' : '一键合规扫描'}
              </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
              {preflight.map((item) => (
                <div key={item.key} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="text-sm">
                    <span
                      className={item.status === 'ok' ? 'is-success' : item.status === 'warn' ? '' : 'muted'}
                      style={
                        item.status === 'ok'
                          ? { color: 'var(--success, #2f9e44)', fontWeight: 600 }
                          : item.status === 'warn'
                            ? { color: 'var(--warning, #f08c00)', fontWeight: 600 }
                            : { color: 'var(--text-muted)' }
                      }
                    >
                      {item.status === 'ok' ? '✓ ' : item.status === 'warn' ? '! ' : '○ '}
                    </span>
                    {item.label}
                    <span className="text-xs muted" style={{ marginLeft: 8 }}>
                      {item.hint}
                    </span>
                  </span>
                  {item.key === 'ai-label' || item.key === 'preview' ? (
                    <label className="text-xs">
                      <input
                        type="checkbox"
                        data-testid={`preflight-${item.key}`} aria-label={`确认${item.label}`}
                        disabled={item.key === 'preview' && !previewReady}
                        checked={preflightChecks[item.key] === true && (item.key !== 'preview' || previewReady)}
                        onChange={(event) => {
                          setPreflightChecks((current) => ({ ...current, [item.key]: event.target.checked }));
                        }}
                      />{' '}
                      已确认
                    </label>
                  ) : null}
                </div>
              ))}
            </div>
          </details>
        </section>
      )}

      {coldStartRecord !== null ? (
        <section className="card" style={{ margin: '0 24px 12px' }} data-testid="publish-coldstart">
          <details className="card-body">
            <summary className="card-title">发布后 2 小时 · 跟进清单</summary>
            <div className="row-between">
              <span className="text-xs muted">建议根据实际反馈调整</span>
              <span className="text-xs muted">
                {coldStartRecord.projectTitle} · {coldStartRecord.platform}
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
              {(
                [
                  ['freeze', '学习期内不动标题/封面/正文（前 50 个互动转化内只回评论）'],
                  ['reply', '发布后 30 分钟内回复前排评论'],
                  ['pin', '置顶一条引导讨论（提问或补充信息）'],
                  ['data1h', '1 小时后看首轮数据：播放 / 完播 / 互动'],
                  ['data24h', '24 小时决定是否投流放大或改标题封面'],
                ] as Array<[string, string]>
              ).map(([key, label]) => (
                <label key={key} className="text-sm row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    data-testid={`coldstart-${key}`}
                    checked={coldChecks[key] === true}
                    onChange={(event) => toggleColdCheck(key, event.target.checked)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </details>
        </section>
      ) : null}

      <div className="page-canvas" style={{ display: 'flex', minHeight: 0 }}>
        {tab === 'wechat' ? (
          <div className="publish-layout" data-testid="publish-wechat">
            <div className="publish-config">
              <div className="field">
                <label className="field-label">排版主题</label>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {themes.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      className={`chip${theme.id === themeId ? ' is-on' : ''}`}
                      disabled={busy !== null} aria-pressed={theme.id === themeId} onClick={() => setThemeId(theme.id)}
                    >
                      {theme.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label className="field-label">文章标题</label>
                <input
                  className="input"
                  aria-label="文章标题" value={wechatTitle} disabled={busy !== null}
                  onChange={(event) => setWechatTitle(event.target.value)}
                  placeholder="公众号标题"
                />
              </div>
              <div className="field">
                <label className="field-label">摘要</label>
                <textarea
                  className="textarea"
                  rows={3}
                  aria-label="摘要" value={wechatDigest} disabled={busy !== null}
                  onChange={(event) => setWechatDigest(event.target.value)}
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void suggestTitles()}
                >
                  {busy === 'titles' ? '生成中…' : 'AI 生成 6 组标题'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="title-formulas-open"
                  onClick={() => {
                    setShowFormulas((v) => !v);
                    if (formulaTopic.length === 0) {
                      setFormulaTopic(wechatTitle || activeProject?.title || '');
                    }
                  }}
                >
                  标题公式库
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={rendering || busy !== null}
                  onClick={() => void renderWechat(themeId, wechatTitle, wechatDigest)}
                >
                  {rendering ? '预览中…' : '刷新预览'}
                </Button>
              </div>
              {showFormulas ? (
                <div className="field" data-testid="title-formulas-panel">
                  <label className="field-label">标题公式（按当前平台：{tab === 'wechat' ? '公众号' : platformId}）</label>
                  <input
                    className="input"
                    data-testid="title-formula-topic"
                    aria-label="公式主题" value={formulaTopic}
                    placeholder="话题/关键词，如 手机卡顿清理"
                    onChange={(event) => setFormulaTopic(event.target.value)}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
                    {formulasForPlatform(tab === 'wechat' ? 'wechat' : platformId).map((formula) => {
                      const applied = applyTitleFormula(formula, formulaTopic);
                      return (
                        <div key={formula.id} className="row" style={{ justifyContent: 'space-between' }}>
                          <span className="text-sm text-xs">
                            <span className="badge">{formula.name}</span> {applied}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`title-formula-apply-${formula.id}`}
                            onClick={() => {
                              setTitleVariants((current) =>
                                current.includes(applied) ? current : [applied, ...current].slice(0, 12),
                              );
                              toast.notify('已加入标题候选，点候选设为标题后走终检。', 'success');
                            }}
                          >
                            套用
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {titleVariants.length === 0 ? null : (
                <div className="title-variants">
                  {titleVariants.map((title) => (
                    <button
                      key={title}
                      type="button"
                      className="title-variant" disabled={busy !== null}
                      onClick={() => {
                        setWechatTitle(title);
                      }}
                    >
                      {title}
                    </button>
                  ))}
                </div>
              )}
              <div className="field">
                <label className="field-label">封面图</label>
                <div className="row">
                  <select
                    className="select"
                    aria-label="文章封面" value={coverAssetId} disabled={busy !== null}
                    onChange={(event) => setCoverAssetId(event.target.value)}
                  >
                    <option value="">无封面</option>
                    {imageAssets.map((asset) => (
                      <option key={asset.id} value={asset.id}>
                        {asset.filename}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void generateWechatCover()}
                  >
                    {busy === 'cover' ? '生成中…' : '生成 2.35:1'}
                  </Button>
                </div>
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Button variant="primary" size="sm" disabled={busy !== null || !wechatReady} onClick={() => void copyRichText()}>
                  复制富文本
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-export-html"
                  disabled={busy !== null || !wechatReady}
                  onClick={() => void exportHtml()}
                >
                  {busy === 'export-html' ? '导出中…' : '导出 HTML / ZIP'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-push"
                  disabled={busy !== null || !canPush}
                  onClick={() => void pushDraft()}
                >
                  {busy === 'push' ? '推送中…' : '推送公众号草稿'}
                </Button>
              </div>
              {wechatReady && !canPush && <div className="field-hint">推送草稿需要先选择封面并配置公众号，复制和本地导出无需凭据。</div>}
              {wechatExport === null ? null : (
                <div className="export-result">
                  <div className="text-xs">HTML：{wechatExport.htmlRelPath}</div>
                  <div className="text-xs">ZIP：{wechatExport.zipRelPath}</div>
                  <div className="text-xs">标题与摘要已保存到导出包内的 article.json。</div>
                </div>
              )}
              <div className="publish-divider" />
              <div className="text-xs secondary">公众号官方凭据（保存在本机文件，请勿分享）</div>
              <div className="row">
                <input
                  className="input"
                  data-testid="wechat-appid"
                  aria-label="公众号 AppID" value={appIdInput}
                  placeholder={
                    wechatInfo?.appIdConfigured === true
                      ? `已配置：${wechatInfo.appIdMasked}`
                      : 'AppID'
                  }
                  onChange={(event) => setAppIdInput(event.target.value)}
                />
                <input
                  className="input"
                  data-testid="wechat-secret"
                  type="password"
                  aria-label="公众号 AppSecret" value={appSecretInput}
                  placeholder={
                    wechatInfo?.secretConfigured === true ? '已配置，输入可替换' : 'AppSecret'
                  }
                  onChange={(event) => setAppSecretInput(event.target.value)}
                />
              </div>
              <Button
                variant="secondary"
                size="sm"
                data-testid="wechat-save-config"
                disabled={busy !== null}
                onClick={() => void saveWechatConfig()}
              >
                保存公众号凭据
              </Button>
            </div>
            <div className="wechat-preview-wrap">
              {renderError ? <div className="workflow-note is-warning" role="alert">{renderError}
                <Button onClick={() => void renderWechat(themeId, wechatTitle, wechatDigest)}>重试预览</Button>
              </div> : null}
              {previewStale && <div className="workflow-note">标题、摘要或主题已修改，请刷新预览后核对。</div>}
              {rendered === null ? (renderError || configError ? null :
                <EmptyState icon="file" title="正在生成预览…" />
              ) : (
                <iframe
                  className="wechat-frame"
                  title="公众号排版预览"
                  sandbox=""
                  srcDoc={rendered.html}
                  data-testid="wechat-preview"
                />
              )}
            </div>
          </div>
        ) : null}

        {mode === 'full' && tab === 'platform' ? (
          <div className="publish-layout" data-testid="publish-platform">
            <div className="publish-config">
              <div className="field">
                <label className="field-label">项目视频检查</label>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-prepare-video"
                  disabled={busy !== null}
                  onClick={() => void prepareVideo()}
                >
                  {busy === 'prepare-video' ? '检查中…' : '检查已导入视频'}
                </Button>
                <div className="field-hint">
                  读取当前项目已导入的视频和已知时长，不会导入文件或自动抽取封面。
                </div>
                {videoInventory && (
                  <div className="platform-result" data-testid="publish-video-status" role="status">
                    {!videoInventory.videos.length && '当前项目还没有视频，请先在剪辑与素材中导入。'}
                    {videoInventory.videos.map((video) => (
                      <div key={video.assetId}>
                        {video.filename} · {typeof video.durationMs === 'number' ? `${(video.durationMs / 1000).toFixed(1)} 秒` : '时长未知'}
                      </div>
                    ))}
                  </div>
                )}
                {publishVideo === null ? null : (
                  <div className="platform-result" data-testid="publish-video-status">
                    <div className="card-title">{publishVideo.asset.filename}</div>
                    <div className="text-xs muted">
                      {publishVideo.asset.durationMs === null
                        ? '时长未探测'
                        : `${(publishVideo.asset.durationMs / 1000).toFixed(1)}s`}{' '}
                      · {publishVideo.asset.width ?? '?'}×{publishVideo.asset.height ?? '?'} ·{' '}
                      {String(
                        publishVideo.asset.meta['probed'] === true ? 'ffprobe 已探测' : '未探测',
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <figure style={{ margin: 0, flex: 1 }}>
                        {videoCovers.vertical.length > 0 ? (
                          <img
                            src={videoCovers.vertical}
                            alt="竖版首帧封面"
                            style={{ width: '100%', borderRadius: 8, display: 'block' }}
                          />
                        ) : null}
                        <figcaption className="text-xs muted">竖版 1080×1920</figcaption>
                      </figure>
                      <figure style={{ margin: 0, flex: 1 }}>
                        {videoCovers.horizontal.length > 0 ? (
                          <img
                            src={videoCovers.horizontal}
                            alt="横版首帧封面"
                            style={{ width: '100%', borderRadius: 8, display: 'block' }}
                          />
                        ) : null}
                        <figcaption className="text-xs muted">横版 1280×720</figcaption>
                      </figure>
                    </div>
                  </div>
                )}
              </div>
              <div className="field">
                <label className="field-label">目标平台</label>
                <select
                  className="select"
                  aria-label="目标平台" value={platformId}
                  disabled={busy !== null} onChange={(event) => { setPlatformResult(null); setPlatformId(event.target.value); }}
                >
                  {platforms.map((platform) => (
                    <option key={platform.id} value={platform.id}>
                      {platform.label}
                    </option>
                  ))}
                </select>
                <div className="field-hint">
                  按平台字数上限在本地截取项目标题和已保存正文，附项目标签与已有封面，不调用模型，也不自动发布。
                </div>
              </div>
              <Button
                variant="primary"
                size="sm"
                data-testid="platform-generate"
                disabled={busy !== null || hasDraft || !platforms.length}
                onClick={() => void exportPlatform()}
              >
                {busy === 'platform' ? '生成中…' : '生成适配导出包'}
              </Button>
              {platformResult === null ? (
                <div className="text-xs muted">还没有生成导出包。</div>
              ) : (
                <div className="platform-result" data-testid="platform-result">
                  <div className="card-title">{platformResult.adaptation.title}</div>
                  <div className="text-sm">{platformResult.adaptation.summary}</div>
                  <div className="text-xs muted">
                    {platformResult.adaptation.tags.map((tag) => `#${tag}`).join(' ')}
                  </div>
                  <div className="text-xs muted">
                    {platformResult.exportRelPath} · 校验和{' '}
                    {platformResult.manifest.checksum.slice(0, 12)}…
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Button variant="secondary" size="sm" disabled={busy !== null || !previewReady} onClick={() => void copyPlatformText()}>
                      复制文案
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        if (activeProjectId !== null) {
                          void window.mediadesk.media.openPath(
                            activeProjectId,
                            platformResult.exportRelPath,
                          );
                        }
                      }}
                    >
                      打开导出目录
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setPublishModal({
                          recordId: platformResult.recordId,
                          url: '',
                          at: publicationTime(),
                        });
                      }}
                    >
                      标记为已发布
                    </Button>
                  </div>
                </div>
              )}
              <MaitianExportPanel />
            </div>
            <div className="wechat-preview-wrap">
              <EmptyState
                icon="share"
                title="合规导出说明"
                description="生成后请逐项核对截取的标题、简介和标签。普通导出包仅包含文案、清单和可用封面，不含视频；请在官方客户端自行上传发布。"
              />
            </div>
          </div>
        ) : null}

        {mode === 'full' && tab === 'review' ? (
          <div className="review-layout" data-testid="publish-review">
            <div className="review-list">
              <div className="media-side-head">
                <span className="text-xs secondary">发布记录 {records.length}</span>
                <Button variant="ghost" size="sm" disabled={reviewBusy || reviewDirty || !platforms.length} onClick={startRegistration}>
                  添加记录
                </Button>
              </div>
              <EpisodeReviewsPanel />
              <div className="review-list-body">
                {records.length === 0 ? (
                  <div className="text-xs muted" style={{ padding: 12 }}>
                    暂无发布记录。多平台导出或手动添加后会出现在这里。
                  </div>
                ) : (
                  records.map((record) => (
                    <button
                      key={record.id}
                      type="button"
                      className={`review-item${record.id === selectedRecordId ? ' is-active' : ''}`}
                      aria-pressed={record.id === selectedRecordId}
                      disabled={reviewBusy}
                      onClick={() => {
                        if (record.id === selectedRecordId) return;
                        if (!reviewDirty || window.confirm('复盘数据还未保存，确定切换记录吗？')) setSelectedRecordId(record.id);
                      }}
                    >
                      <span className="review-item-title">
                        {record.projectTitle || '未命名项目'}
                      </span>
                      <span className="review-item-meta">
                        {recordLabel(record)} · {formatDateTime(record.updatedAt)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
            <div className="review-detail">
              {selectedRecord === null ? (
                <EmptyState
                  icon="grid"
                  title="选择一条发布记录"
                  description="录入 24h/72h 真实表现数据后，可让 AI 复盘并沉淀到账号手册。"
                />
              ) : (
                <>
                  <div className="row-between">
                    <div>
                      <div className="page-title" style={{ fontSize: 16 }}>
                        {selectedRecord.projectTitle || '未命名项目'}
                      </div>
                      <div className="text-xs muted">
                        {recordLabel(selectedRecord)}
                        {selectedRecord.publishedUrl === null
                          ? ''
                          : ` · ${selectedRecord.publishedUrl}`}
                      </div>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid="review-analyze"
                      disabled={reviewBusy || reviewDirty || !!recordError}
                      onClick={() => void analyzeRecord()}
                    >
                      {busy === 'analyze' ? '分析中…' : 'AI 复盘分析'}
                    </Button>
                  </div>
                  {selectedRecord.status !== 'published' && <p className="workflow-note" role="status">
                    这条记录尚未标记发布。保存指标、复盘或追加笔记都不会改变发布状态。
                  </p>}
                  <div className="metrics-grid">
                    {(
                      [
                        ['views', '播放/阅读'],
                        ['likes', '点赞'],
                        ['favorites', '收藏'],
                        ['comments', '评论'],
                        ['shares', '转发'],
                        ['followersGained', '涨粉'],
                      ] as const
                    ).map(([field, label]) => (
                      <div key={field} className="field">
                        <label className="field-label">{label}</label>
                        <input
                          className="input"
                          inputMode="numeric"
                          aria-label={label} disabled={reviewBusy} value={metricsForm[field]}
                          onChange={(event) => {
                            setMetricsForm({ ...metricsForm, [field]: event.target.value });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="field">
                    <label className="field-label">个人备注</label>
                    <textarea
                      className="textarea"
                      rows={3}
                      disabled={reviewBusy} aria-label="复盘备注" value={recordNotes}
                      onChange={(event) => setRecordNotes(event.target.value)}
                    />
                  </div>
                  <div className="row">
                    <Button variant="secondary" size="sm" disabled={reviewBusy} onClick={() => void saveMetrics()}>
                      {busy === 'metrics' ? '保存中…' : '保存数据'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={reviewBusy || reviewDirty}
                      onClick={() => {
                        setPublishModal({
                          recordId: selectedRecord.id,
                          url: selectedRecord.publishedUrl ?? '',
                          at: publicationTime(selectedRecord.publishedAt),
                        });
                      }}
                    >
                      填写发布链接
                    </Button>
                  </div>
                  {reviewDirty && <p role="status" className="workflow-note">数据还未保存，保存后可按最新记录复盘。</p>}
                  {analysis === null || reviewDirty ? null : (
                    <div className="analysis-panel" data-testid="review-analysis">
                      <div className="text-sm">{analysis.summary}</div>
                      <div>
                        <div className="card-title">洞察</div>
                        {analysis.insights.map((insight) => (
                          <div key={insight} className="text-xs">
                            - {insight}
                          </div>
                        ))}
                      </div>
                      <div>
                        <div className="card-title">可沉淀规律</div>
                        {analysis.rules.map((rule) => (
                          <div key={rule} className="text-xs">
                            - {rule}
                          </div>
                        ))}
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="review-confirm"
                        disabled={reviewBusy || !!recordError || !activeProject.accountId || !analysis.rules.length}
                        onClick={() => void confirmReview()}
                      >
                        {busy === 'confirm' ? '写入中…' : activeProject.accountId ? '写入账号人设笔记' : '此项目未关联账号'}
                      </Button>
                    </div>
                  )}
                  {selectedRecord.reviewNotes.length === 0 ? null : (
                    <div className="field-hint" style={{ whiteSpace: 'pre-wrap' }}>
                      {selectedRecord.reviewNotes}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {publishModal === null ? null : (
        <Modal
          title="标记为已发布"
          onClose={() => { if (!busy) setPublishModal(null); }}
          footer={
            <>
              <Button variant="ghost" disabled={busy !== null} onClick={() => setPublishModal(null)}>
                取消
              </Button>
              <Button variant="primary" disabled={busy !== null} onClick={() => void confirmPublished()}>
                {busy ? '保存中…' : '保存'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">发布链接</label>
            <input
              className="input"
              disabled={busy !== null} aria-label="发布链接" value={publishModal.url}
              placeholder="https://..."
              onChange={(event) => setPublishModal({ ...publishModal, url: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label">发布日期</label>
            <input
              className="input"
              type="datetime-local" disabled={busy !== null} aria-label="发布日期" value={publishModal.at}
              onChange={(event) => setPublishModal({ ...publishModal, at: event.target.value })}
            />
          </div>
        </Modal>
      )}

      {showCreateRecord ? (
        <Modal
          title="添加发布记录"
          onClose={() => { if (!busy) setShowCreateRecord(false); }}
          footer={
            <>
              <Button variant="ghost" disabled={busy !== null} onClick={() => setShowCreateRecord(false)}>
                取消
              </Button>
              <Button variant="primary" disabled={busy !== null} onClick={() => void createRecord()}>
                {busy ? '添加中…' : '添加'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">平台</label>
            <select
              className="select"
              disabled={busy !== null} aria-label="发布平台" value={newRecordPlatform}
              onChange={(event) => setNewRecordPlatform(event.target.value)}
            >
              {platforms.map((platform) => (
                <option key={platform.id} value={platform.id}>
                  {platform.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">实际发布时间</label>
            <input className="input" type="datetime-local" aria-label="实际发布时间" disabled={reviewBusy}
              value={newRecordAt} onChange={(event) => setNewRecordAt(event.target.value)} />
            <span className="field-hint">仅登记已经发布的作品，不会向平台发送内容。</span>
          </div>
          <div className="field">
            <label className="field-label">发布链接（可选）</label>
            <input
              className="input"
              disabled={busy !== null} aria-label="添加发布链接" value={newRecordUrl}
              onChange={(event) => setNewRecordUrl(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
