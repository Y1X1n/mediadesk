import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  MediaAssetDto,
  PlatformDto,
  PlatformExportResultDto,
  PublishRecordDto,
  PublishVideoPrepareDto,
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
  const { activeProjectId, activeProject, projects, setActiveProjectId, setPage } = useApp();
  const toast = useToast();

  const [tab, setTab] = useState<PublishTab>('wechat');
  const [themes, setThemes] = useState<WechatThemeDto[]>([]);
  const [themeId, setThemeId] = useState('ink');
  const [wechatTitle, setWechatTitle] = useState('');
  const [wechatDigest, setWechatDigest] = useState('');
  const [rendered, setRendered] = useState<WechatRenderDto | null>(null);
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
  const [platformResult, setPlatformResult] = useState<PlatformExportResultDto | null>(null);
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

  const selectedRecord = records.find((record) => record.id === selectedRecordId) ?? null;

  const imageAssets = mediaAssets.filter(
    (asset) => asset.kind === 'image' || asset.kind === 'cover',
  );

  const runPreflightScan = async (): Promise<void> => {
    if (activeProjectId === null) {
      toast.notify('先选择项目，再 scanning 当前文案。', 'error');
      return;
    }
    setScanBusy(true);
    try {
      const text =
        tab === 'wechat'
          ? `${wechatTitle}\n${wechatDigest}`
          : (activeProject?.title ?? '');
      const result = await unwrap(
        window.mediadesk.copy.scan({ projectId: activeProjectId, text }),
      );
      setScanHitCount(result.hits.length);
      if (result.hits.length > 0) {
        toast.notify(`合规扫描发现 ${result.hits.length} 处风险，发布前请到短视频文案页处理。`, 'info');
      } else {
        toast.notify('合规扫描通过。', 'success');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setScanBusy(false);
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
    const titleLimit = currentPlatform === 'xiaohongshu' ? 20 : currentPlatform === 'wechat' ? 64 : 55;
    const titleLen = [...titleText].length;
    const coverReady =
      tab === 'wechat' ? coverAssetId.length > 0 : publishVideo !== null || imageAssets.length > 0;
    const previewReady = tab === 'wechat' ? rendered !== null : platformResult !== null;
    return [
      {
        key: 'title',
        label: `标题（${titleLen}/${titleLimit} 字）`,
        status: titleLen === 0 ? 'none' : titleLen <= titleLimit ? 'ok' : 'warn',
        hint: titleLen === 0 ? '还没拟标题' : titleLen <= titleLimit ? '长度在平台建议内' : '超出建议长度，容易被截断',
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
        status: previewReady ? 'ok' : preflightChecks['preview'] ? 'ok' : 'none',
        hint: previewReady ? '已生成预览' : '在手机端预览一次版式与封面裁剪',
      },
    ];
  })();

  const coldStartRecord = ((): PublishRecordDto | null => {
    let best: PublishRecordDto | null = null;
    let bestTime = 0;
    for (const record of records) {
      const raw = record.publishedAt ?? record.createdAt;
      const t = Date.parse(raw);
      if (!Number.isNaN(t) && t > bestTime) {
        bestTime = t;
        best = record;
      }
    }
    if (best === null) return null;
    return Date.now() - bestTime < 2 * 3600 * 1000 ? best : null;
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
    try {
      const prepared = await unwrap(window.mediadesk.publish.prepareVideo(activeProjectId));
      if (prepared === null) {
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

  const loadRecords = useCallback(async () => {
    try {
      const list = await unwrap(window.mediadesk.publish.records(activeProjectId ?? undefined));
      setRecords(list);
      setSelectedRecordId((current) => {
        if (current !== null && list.some((record) => record.id === current)) {
          return current;
        }
        return list[0]?.id ?? null;
      });
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [activeProjectId, toast]);

  useEffect(() => {
    void (async () => {
      try {
        const [themeList, platformList, info] = await Promise.all([
          unwrap(window.mediadesk.publish.themes()),
          unwrap(window.mediadesk.publish.platforms()),
          unwrap(window.mediadesk.publish.wechatInfo()),
        ]);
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
        toast.notify(errorMessage(error), 'error');
      }
    })();
    // 主题与平台是静态配置，只需加载一次。
  }, [toast]);

  const renderWechat = useCallback(
    async (theme: string, title?: string, digest?: string) => {
      if (activeProjectId === null) {
        return;
      }
      setBusy('render');
      try {
        const result = await unwrap(
          window.mediadesk.publish.render({
            projectId: activeProjectId,
            themeId: theme,
            ...(title === undefined || title.trim().length === 0 ? {} : { title }),
            ...(digest === undefined || digest.trim().length === 0 ? {} : { digest }),
          }),
        );
        setRendered(result);
        if (wechatTitle.trim().length === 0) {
          setWechatTitle(result.title);
        }
        if (wechatDigest.trim().length === 0) {
          setWechatDigest(result.digest);
        }
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      } finally {
        setBusy(null);
      }
    },
    [activeProjectId, wechatTitle, wechatDigest, toast],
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
      await renderWechat(themeId);
    })();
    // 项目切换时重建上下文；主题变化由独立 effect 处理。
  }, [activeProjectId, loadRecords]);

  useEffect(() => {
    if (activeProjectId !== null && rendered !== null) {
      void renderWechat(themeId);
    }
    // 仅主题切换时重渲染，避免标题输入时每键一次 IPC。
  }, [themeId]);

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
  }, [selectedRecordId]);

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
      toast.notify('公众号凭据已加密保存。', 'success');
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
    if (activeProjectId === null) {
      return;
    }
    setBusy('export-html');
    try {
      const result = await unwrap(
        window.mediadesk.publish.exportHtml({
          projectId: activeProjectId,
          themeId,
          title: wechatTitle,
          digest: wechatDigest,
        }),
      );
      setWechatExport(result);
      toast.notify(`已导出：${result.htmlRelPath} 与 ${result.zipRelPath}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyRichText = async (): Promise<void> => {
    if (rendered === null) {
      return;
    }
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([rendered.html], { type: 'text/html' }),
        'text/plain': new Blob([rendered.plainText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      toast.notify('已复制富文本，可直接粘贴进公众号编辑器。', 'success');
    } catch (error) {
      toast.notify(`无法写入剪贴板：${errorMessage(error)}`, 'error');
    }
  };

  const pushDraft = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('push');
    try {
      const result = await unwrap(
        window.mediadesk.publish.pushDraft({
          projectId: activeProjectId,
          themeId,
          title: wechatTitle,
          digest: wechatDigest,
          ...(coverAssetId.length === 0 ? {} : { coverAssetId }),
        }),
      );
      toast.notify(`已推送公众号草稿：${result.mediaId}`, 'success');
      await loadRecords();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const exportPlatform = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('platform');
    try {
      const result = await unwrap(
        window.mediadesk.publish.exportPlatform(activeProjectId, platformId),
      );
      setPlatformResult(result);
      await loadRecords();
      toast.notify(`已生成 ${result.manifest.label} 导出包。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyPlatformText = async (): Promise<void> => {
    if (platformResult === null) {
      return;
    }
    const text = `${platformResult.adaptation.title}\n\n${platformResult.adaptation.summary}\n\n${platformResult.adaptation.tags
      .map((tag) => `#${tag.replace(/^#/, '')}`)
      .join(' ')}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.notify('已复制适配文案。', 'success');
    } catch (error) {
      toast.notify(`无法写入剪贴板：${errorMessage(error)}`, 'error');
    }
  };

  const confirmPublished = async (): Promise<void> => {
    if (publishModal === null) {
      return;
    }
    try {
      await unwrap(
        window.mediadesk.publish.updateRecord(publishModal.recordId, {
          status: 'published',
          publishedUrl: publishModal.url.trim().length > 0 ? publishModal.url.trim() : null,
          publishedAt: publishModal.at.length > 0 ? publishModal.at : null,
        }),
      );
      setPublishModal(null);
      await loadRecords();
      toast.notify('已标记为已发布。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const saveMetrics = async (): Promise<void> => {
    if (selectedRecord === null) {
      return;
    }
    try {
      await unwrap(
        window.mediadesk.publish.updateRecord(selectedRecord.id, {
          metrics: {
            views: toNumberOrUndefined(metricsForm.views),
            likes: toNumberOrUndefined(metricsForm.likes),
            favorites: toNumberOrUndefined(metricsForm.favorites),
            comments: toNumberOrUndefined(metricsForm.comments),
            shares: toNumberOrUndefined(metricsForm.shares),
            followersGained: toNumberOrUndefined(metricsForm.followersGained),
          },
          reviewNotes: recordNotes,
        }),
      );
      await loadRecords();
      toast.notify('数据与备注已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const analyzeRecord = async (): Promise<void> => {
    if (selectedRecord === null) {
      return;
    }
    setBusy('analyze');
    try {
      const result = await unwrap(window.mediadesk.publish.analyze(selectedRecord.id));
      setAnalysis(result);
      toast.notify('复盘分析完成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirmReview = async (): Promise<void> => {
    if (selectedRecord === null || analysis === null) {
      return;
    }
    setBusy('confirm');
    try {
      await unwrap(window.mediadesk.publish.confirm(selectedRecord.id, analysis.rules));
      await loadRecords();
      toast.notify('复盘规律已写入账号手册。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const createRecord = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    try {
      await unwrap(
        window.mediadesk.publish.createRecord({
          projectId: activeProjectId,
          platform: newRecordPlatform,
          status: 'published',
          publishedUrl: newRecordUrl.trim().length > 0 ? newRecordUrl.trim() : null,
          publishedAt: new Date().toISOString(),
        }),
      );
      setShowCreateRecord(false);
      setNewRecordUrl('');
      await loadRecords();
      toast.notify('发布记录已添加。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const headerActions = (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        void loadRecords();
      }}
    >
      <Icon name="refresh" size={13} />
      刷新数据
    </Button>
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
            description="从工作台进入项目，或在下方直接选择。"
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
      <div className="publish-tabs">
        <button
          type="button"
          className={`chip${tab === 'wechat' ? ' is-on' : ''}`}
          onClick={() => setTab('wechat')}
        >
          公众号
        </button>
        {mode === 'wechat' ? null : (
          <>
            <button
              type="button"
              className={`chip${tab === 'platform' ? ' is-on' : ''}`}
              onClick={() => setTab('platform')}
            >
              多平台导出
            </button>
            <button
              type="button"
              className={`chip${tab === 'review' ? ' is-on' : ''}`}
              onClick={() => setTab('review')}
            >
              数据复盘
            </button>
          </>
        )}
      </div>

      {tab === 'review' ? null : (
        <section className="card" style={{ margin: '0 24px 12px' }} data-testid="publish-preflight">
          <div className="card-body">
            <div className="row-between">
              <span className="card-title">发布终检</span>
              <Button variant="secondary" size="sm" disabled={scanBusy} onClick={() => void runPreflightScan()}>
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
                        data-testid={`preflight-${item.key}`}
                        checked={preflightChecks[item.key] === true}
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
          </div>
        </section>
      )}

      {coldStartRecord !== null ? (
        <section className="card" style={{ margin: '0 24px 12px' }} data-testid="publish-coldstart">
          <div className="card-body">
            <div className="row-between">
              <span className="card-title">冷启动窗口（发布后 2 小时）</span>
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
          </div>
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
                      onClick={() => setThemeId(theme.id)}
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
                  value={wechatTitle}
                  onChange={(event) => setWechatTitle(event.target.value)}
                  placeholder="公众号标题"
                />
              </div>
              <div className="field">
                <label className="field-label">摘要</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={wechatDigest}
                  onChange={(event) => setWechatDigest(event.target.value)}
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy === 'titles'}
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
                  onClick={() => void renderWechat(themeId, wechatTitle, wechatDigest)}
                >
                  刷新预览
                </Button>
              </div>
              {showFormulas ? (
                <div className="field" data-testid="title-formulas-panel">
                  <label className="field-label">标题公式（按当前平台：{tab === 'wechat' ? '公众号' : platformId}）</label>
                  <input
                    className="input"
                    data-testid="title-formula-topic"
                    value={formulaTopic}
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
                      className="title-variant"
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
                    value={coverAssetId}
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
                    disabled={busy === 'cover'}
                    onClick={() => void generateWechatCover()}
                  >
                    {busy === 'cover' ? '生成中…' : '生成 2.35:1'}
                  </Button>
                </div>
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Button variant="primary" size="sm" onClick={() => void copyRichText()}>
                  复制富文本
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-export-html"
                  disabled={busy === 'export-html'}
                  onClick={() => void exportHtml()}
                >
                  {busy === 'export-html' ? '导出中…' : '导出 HTML / ZIP'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-push"
                  disabled={busy === 'push'}
                  onClick={() => void pushDraft()}
                >
                  {busy === 'push' ? '推送中…' : '推送公众号草稿'}
                </Button>
              </div>
              {wechatExport === null ? null : (
                <div className="export-result">
                  <div className="text-xs">HTML：{wechatExport.htmlRelPath}</div>
                  <div className="text-xs">ZIP：{wechatExport.zipRelPath}</div>
                </div>
              )}
              <div className="publish-divider" />
              <div className="text-xs secondary">公众号官方凭据（safeStorage 加密）</div>
              <div className="row">
                <input
                  className="input"
                  data-testid="wechat-appid"
                  value={appIdInput}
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
                  value={appSecretInput}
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
                disabled={busy === 'wechat-config'}
                onClick={() => void saveWechatConfig()}
              >
                保存公众号凭据
              </Button>
            </div>
            <div className="wechat-preview-wrap">
              {rendered === null ? (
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
                <label className="field-label">视频预检与首帧双封面</label>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="publish-prepare-video"
                  disabled={busy === 'prepare-video'}
                  onClick={() => void prepareVideo()}
                >
                  {busy === 'prepare-video' ? '预检中…' : '导入视频并自动预检'}
                </Button>
                <div className="field-hint">
                  导入后立即用 ffprobe 读取时长/分辨率/帧率，并抽取首帧生成 1080×1920 与 1280×720
                  双封面。
                </div>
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
                  value={platformId}
                  onChange={(event) => setPlatformId(event.target.value)}
                >
                  {platforms.map((platform) => (
                    <option key={platform.id} value={platform.id}>
                      {platform.label}
                    </option>
                  ))}
                </select>
                <div className="field-hint">
                  由当前主力模型按平台字数与调性适配标题、简介、话题标签与封面建议，打包到 exports/
                  下并生成 manifest 校验和。
                </div>
              </div>
              <Button
                variant="primary"
                size="sm"
                data-testid="platform-generate"
                disabled={busy === 'platform'}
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
                    <Button variant="secondary" size="sm" onClick={() => void copyPlatformText()}>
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
                          at: new Date().toISOString().slice(0, 10),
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
                description="导出包只包含适配文案、封面与拍摄资料，不做任何模拟点击或绕过平台反爬；发布动作由你在各平台官方客户端完成。"
              />
            </div>
          </div>
        ) : null}

        {mode === 'full' && tab === 'review' ? (
          <div className="review-layout" data-testid="publish-review">
            <div className="review-list">
              <div className="media-side-head">
                <span className="text-xs secondary">发布记录 {records.length}</span>
                <Button variant="ghost" size="sm" onClick={() => setShowCreateRecord(true)}>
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
                      onClick={() => setSelectedRecordId(record.id)}
                    >
                      <span className="review-item-title">
                        {record.projectTitle || '未命名项目'}
                      </span>
                      <span className="review-item-meta">
                        {record.platform} · {record.status} · {formatDateTime(record.updatedAt)}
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
                        {selectedRecord.platform} · {selectedRecord.status}
                        {selectedRecord.publishedUrl === null
                          ? ''
                          : ` · ${selectedRecord.publishedUrl}`}
                      </div>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid="review-analyze"
                      disabled={busy === 'analyze'}
                      onClick={() => void analyzeRecord()}
                    >
                      {busy === 'analyze' ? '分析中…' : 'AI 复盘分析'}
                    </Button>
                  </div>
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
                          value={metricsForm[field]}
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
                      value={recordNotes}
                      onChange={(event) => setRecordNotes(event.target.value)}
                    />
                  </div>
                  <div className="row">
                    <Button variant="secondary" size="sm" onClick={() => void saveMetrics()}>
                      保存数据
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setPublishModal({
                          recordId: selectedRecord.id,
                          url: selectedRecord.publishedUrl ?? '',
                          at: selectedRecord.publishedAt ?? new Date().toISOString().slice(0, 10),
                        });
                      }}
                    >
                      填写发布链接
                    </Button>
                  </div>
                  {analysis === null ? null : (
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
                        disabled={busy === 'confirm'}
                        onClick={() => void confirmReview()}
                      >
                        {busy === 'confirm' ? '写入中…' : '写入账号手册'}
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
          onClose={() => setPublishModal(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setPublishModal(null)}>
                取消
              </Button>
              <Button variant="primary" onClick={() => void confirmPublished()}>
                保存
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">发布链接</label>
            <input
              className="input"
              value={publishModal.url}
              placeholder="https://..."
              onChange={(event) => setPublishModal({ ...publishModal, url: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label">发布日期</label>
            <input
              className="input"
              value={publishModal.at}
              onChange={(event) => setPublishModal({ ...publishModal, at: event.target.value })}
            />
          </div>
        </Modal>
      )}

      {showCreateRecord ? (
        <Modal
          title="添加发布记录"
          onClose={() => setShowCreateRecord(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowCreateRecord(false)}>
                取消
              </Button>
              <Button variant="primary" onClick={() => void createRecord()}>
                添加
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">平台</label>
            <select
              className="select"
              value={newRecordPlatform}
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
            <label className="field-label">发布链接（可选）</label>
            <input
              className="input"
              value={newRecordUrl}
              onChange={(event) => setNewRecordUrl(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
