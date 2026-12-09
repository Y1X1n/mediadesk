import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  EditPlanDto,
  JianyingExportDto,
  MediaAssetDto,
  MediaToolsStatusDto,
  ProjectDto,
  SubtitleCueDto,
} from '../../../shared/types';
import { STAGE_LABELS, formatDateTime } from '../../../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon, type IconName } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

type MediaTab = 'subtitle' | 'cover' | 'edit';

interface CueDraft {
  startText: string;
  endText: string;
  text: string;
}

interface PlanClipDraft {
  order: number;
  assetId: string;
  startMs: number;
  endMs: number;
  text: string;
  reason: string;
  included: boolean;
}

const KIND_LABELS: Record<string, string> = {
  video: '视频',
  audio: '音频',
  image: '图片',
  cover: '封面',
  subtitle: '字幕',
};

const KIND_ICONS: Record<string, IconName> = {
  video: 'film',
  audio: 'file',
  image: 'file',
  cover: 'file',
  subtitle: 'pen',
};

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

function formatClockTime(ms: number | null): string {
  if (ms === null) {
    return '未探测时长';
  }
  const seconds = Math.floor(ms / 1000);
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

function formatCueTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(clamped / 60_000))}:${pad(
    Math.floor((clamped % 60_000) / 1000),
  )}.${pad(clamped % 1000, 3)}`;
}

function parseCueTime(text: string): number | null {
  const match = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(text.trim());
  if (match === null) {
    return null;
  }
  const hours = Number(match[1] ?? '0');
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number((match[4] ?? '0').padEnd(3, '0'));
  if (!Number.isFinite(hours + minutes + seconds + millis)) {
    return null;
  }
  return hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + millis;
}

function toDrafts(cues: SubtitleCueDto[]): CueDraft[] {
  return cues.map((cue) => ({
    startText: formatCueTime(cue.startMs),
    endText: formatCueTime(cue.endMs),
    text: cue.text,
  }));
}

function toCues(drafts: CueDraft[]): SubtitleCueDto[] | null {
  const cues: SubtitleCueDto[] = [];
  for (const draft of drafts) {
    const startMs = parseCueTime(draft.startText);
    const endMs = parseCueTime(draft.endText);
    if (startMs === null || endMs === null) {
      return null;
    }
    cues.push({ startMs, endMs, text: draft.text.trim() });
  }
  return cues;
}

export function MediaEditPage(): ReactNode {
  const { activeProjectId, activeProject, projects, setActiveProjectId, refreshProjects } =
    useApp();
  const toast = useToast();

  const [assets, setAssets] = useState<MediaAssetDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<MediaTab>('subtitle');
  const [status, setStatus] = useState<MediaToolsStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const [cues, setCues] = useState<CueDraft[]>([]);
  const [transcribing, setTranscribing] = useState<string | null>(null);

  const [coverPrompt, setCoverPrompt] = useState('');
  const [coverRatio, setCoverRatio] = useState('3:4');
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});

  const [preferences, setPreferences] = useState('前置高潮钩子，切掉卡壳与废话，总时长 45-75 秒');
  const [plan, setPlan] = useState<PlanClipDraft[] | null>(null);
  const [planSynopsis, setPlanSynopsis] = useState('');
  const [copyToDraftRoot, setCopyToDraftRoot] = useState(false);
  const [exportResult, setExportResult] = useState<JianyingExportDto | null>(null);

  const selected = assets.find((asset) => asset.id === selectedId) ?? null;
  const imageAssets = useMemo(
    () => assets.filter((asset) => asset.kind === 'image' || asset.kind === 'cover'),
    [assets],
  );
  const coverAsset =
    imageAssets.find((asset) => asset.meta['isCover'] === true) ?? imageAssets[0] ?? null;

  const loadStatus = useCallback(async () => {
    try {
      const next = await unwrap(window.mediadesk.media.toolsStatus());
      setStatus(next);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [toast]);

  const loadAssets = useCallback(
    async (projectId: string) => {
      setLoading(true);
      try {
        const list = await unwrap(window.mediadesk.media.list(projectId));
        setAssets(list);
        setSelectedId((current) => {
          if (current !== null && list.some((asset) => asset.id === current)) {
            return current;
          }
          return list[0]?.id ?? null;
        });
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (activeProjectId === null) {
      setAssets([]);
      setSelectedId(null);
      return;
    }
    setPlan(null);
    setExportResult(null);
    void loadAssets(activeProjectId);
  }, [activeProjectId, loadAssets]);

  useEffect(() => {
    if (selected === null) {
      setCues([]);
      return;
    }
    setCues(toDrafts(selected.asr ?? []));
  }, [selected]);

  useEffect(() => {
    if (tab !== 'cover' && tab !== 'edit') {
      return;
    }
    let alive = true;
    void (async () => {
      const next: Record<string, string> = {};
      for (const asset of imageAssets) {
        if (imageUrls[asset.id] !== undefined) {
          continue;
        }
        try {
          const result = await unwrap(window.mediadesk.media.readImage(asset.id));
          next[asset.id] = result.dataUrl;
        } catch {
          // 单张图片预览失败不影响其他素材。
        }
      }
      if (alive) {
        setImageUrls((current) => ({ ...current, ...next }));
      }
    })();
    return () => {
      alive = false;
    };
    // imageUrls 只作为缓存读取，不触发重复请求。
  }, [tab, imageAssets]);

  useEffect(() => {
    if (activeProjectId === null || tab !== 'edit') {
      return;
    }
    void (async () => {
      try {
        const existing = await unwrap(window.mediadesk.media.readPlan(activeProjectId));
        if (existing === null) {
          setPlan(null);
          setPlanSynopsis('');
          return;
        }
        setPlanSynopsis(existing.synopsis);
        setPlan(
          existing.clips.map((clip) => ({
            ...clip,
            included: true,
          })),
        );
      } catch {
        // 没有可用计划时静默保持空状态。
      }
    })();
  }, [activeProjectId, tab]);

  const refreshAssets = async (): Promise<void> => {
    if (activeProjectId !== null) {
      await loadAssets(activeProjectId);
    }
  };

  const importMedia = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    try {
      const result = await unwrap(window.mediadesk.media.import(activeProjectId));
      if (result === null) {
        return;
      }
      await refreshAssets();
      if (result.warnings.length > 0) {
        toast.notify(result.warnings.join('；'), 'info');
      }
      if (result.assets.length > 0) {
        setSelectedId(result.assets[0]?.id ?? null);
        toast.notify(`已导入 ${result.assets.length} 个素材。`, 'success');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const transcribe = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    const requestId = `asr-${Date.now()}`;
    setTranscribing(requestId);
    try {
      const result = await unwrap(
        window.mediadesk.media.transcribe({ assetId: selected.id, requestId }),
      );
      await refreshAssets();
      setCues(toDrafts(result.cues));
      setTab('subtitle');
      toast.notify(
        `转写完成（${result.provider} / ${result.timingMode}）：${result.cues.length} 段字幕。`,
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setTranscribing(null);
    }
  };

  const stopTranscribe = (): void => {
    if (transcribing !== null) {
      void window.mediadesk.media.abortTranscribe(transcribing);
    }
  };

  const saveSubtitles = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    const numeric = toCues(cues);
    if (numeric === null) {
      toast.notify('时间码格式应为 mm:ss.mmm，例如 00:01.200。', 'error');
      return;
    }
    if (numeric.length === 0) {
      toast.notify('至少需要一个字幕片段。', 'error');
      return;
    }
    try {
      await unwrap(window.mediadesk.media.saveSubtitles(selected.id, numeric));
      await refreshAssets();
      toast.notify('字幕已保存并写入项目 media 目录下的 .srt 文件。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const exportSrt = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    try {
      const result = await unwrap(window.mediadesk.media.exportSrt(selected.id));
      if (result.savedPath !== null) {
        toast.notify(`已导出：${result.savedPath}`, 'success');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const addCue = (): void => {
    const last = cues[cues.length - 1];
    const startMs = last === undefined ? 0 : (parseCueTime(last.endText) ?? 0);
    setCues([
      ...cues,
      {
        startText: formatCueTime(startMs),
        endText: formatCueTime(startMs + 2000),
        text: '',
      },
    ]);
  };

  const mergeCue = (index: number): void => {
    const current = cues[index];
    const next = cues[index + 1];
    if (current === undefined || next === undefined) {
      return;
    }
    setCues([
      ...cues.slice(0, index),
      {
        startText: current.startText,
        endText: next.endText,
        text: `${current.text.trim()}\n${next.text.trim()}`,
      },
      ...cues.slice(index + 2),
    ]);
  };

  const splitCue = (index: number): void => {
    const current = cues[index];
    if (current === undefined) {
      return;
    }
    const start = parseCueTime(current.startText);
    const end = parseCueTime(current.endText);
    if (start === null || end === null || end - start < 400) {
      toast.notify('片段太短，无法拆分。', 'error');
      return;
    }
    const middle = start + Math.floor((end - start) / 2);
    const chars = [...current.text];
    const cut = Math.max(1, Math.floor(chars.length / 2));
    setCues([
      ...cues.slice(0, index),
      {
        startText: current.startText,
        endText: formatCueTime(middle),
        text: chars.slice(0, cut).join('').trim(),
      },
      {
        startText: formatCueTime(middle),
        endText: current.endText,
        text: chars.slice(cut).join('').trim(),
      },
      ...cues.slice(index + 1),
    ]);
  };

  const suggestCoverPrompt = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('suggest');
    try {
      const result = await unwrap(window.mediadesk.media.suggestCoverPrompt(activeProjectId));
      setCoverPrompt(result.prompt);
      toast.notify('已根据脚本建议画面提示词。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const generateCover = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('cover');
    try {
      const result = await unwrap(
        window.mediadesk.media.generateCover({
          projectId: activeProjectId,
          prompt: coverPrompt,
          aspectRatio: coverRatio,
          kind: 'cover',
        }),
      );
      setCoverPrompt(result.prompt);
      await refreshAssets();
      setSelectedId(result.asset.id);
      const image = await unwrap(window.mediadesk.media.readImage(result.asset.id));
      setImageUrls((current) => ({ ...current, [result.asset.id]: image.dataUrl }));
      toast.notify(`封面已生成：${result.asset.relPath}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const setCover = async (asset: MediaAssetDto): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    try {
      await unwrap(window.mediadesk.media.setCover(activeProjectId, asset.id));
      await refreshAssets();
      toast.notify('已设为项目封面。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const runPlan = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('plan');
    try {
      const result = await unwrap(window.mediadesk.media.plan(activeProjectId, preferences));
      setPlanSynopsis(result.synopsis);
      setPlan(result.clips.map((clip) => ({ ...clip, included: true })));
      toast.notify('剪辑导演重排完成，已写入 edit_plan.json。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const moveClip = (index: number, direction: -1 | 1): void => {
    if (plan === null) {
      return;
    }
    const target = index + direction;
    if (target < 0 || target >= plan.length) {
      return;
    }
    const next = [...plan];
    const current = next[index];
    const other = next[target];
    if (current === undefined || other === undefined) {
      return;
    }
    next[index] = other;
    next[target] = current;
    setPlan(next);
  };

  const savePlanAdjustments = async (): Promise<EditPlanDto | null> => {
    if (activeProjectId === null || plan === null) {
      return null;
    }
    const included = plan.filter((clip) => clip.included);
    if (included.length === 0) {
      toast.notify('至少保留一个片段。', 'error');
      return null;
    }
    const payload: EditPlanDto = {
      synopsis: planSynopsis,
      totalEstimatedMs: included.reduce((sum, clip) => sum + (clip.endMs - clip.startMs), 0),
      clips: included.map((clip, index) => ({
        order: index + 1,
        assetId: clip.assetId,
        startMs: clip.startMs,
        endMs: clip.endMs,
        text: clip.text,
        reason: clip.reason,
      })),
    };
    try {
      const saved = await unwrap(window.mediadesk.media.savePlan(activeProjectId, payload));
      toast.notify('剪辑计划已保存。', 'success');
      return saved;
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      return null;
    }
  };

  const exportJianying = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setBusy('export');
    try {
      if (plan !== null) {
        const saved = await savePlanAdjustments();
        if (saved === null) {
          return;
        }
      }
      const result = await unwrap(
        window.mediadesk.media.exportJianying(activeProjectId, copyToDraftRoot),
      );
      setExportResult(result);
      await refreshProjects();
      toast.notify(
        `剪映草稿已导出：${result.exportRelPath}（${result.segmentCount} 个片段）`,
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const pickJianyingRoot = async (): Promise<void> => {
    try {
      const next = await unwrap(window.mediadesk.media.pickJianyingRoot());
      setStatus(next);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const headerActions = (
    <>
      <Button
        variant="primary"
        size="sm"
        data-testid="media-import"
        disabled={activeProjectId === null}
        onClick={() => void importMedia()}
      >
        <Icon name="plus" size={13} />
        导入媒体
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          void (async () => {
            try {
              const next = await unwrap(window.mediadesk.media.refreshTools());
              setStatus(next);
              toast.notify('已重新检测本地工具。', 'success');
            } catch (error) {
              toast.notify(errorMessage(error), 'error');
            }
          })();
        }}
      >
        <Icon name="refresh" size={13} />
        重新检测工具
      </Button>
    </>
  );

  if (activeProject === null) {
    return (
      <div
        data-testid="page-media"
        style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      >
        <PageHeader title="剪辑与素材" subtitle="选择一个项目开始" actions={headerActions} />
        <div className="page-canvas">
          <EmptyState
            icon="film"
            title="尚未选择项目"
            description="从工作台进入项目，或在下方直接选择。"
            action={
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                {projects.slice(0, 6).map((project: ProjectDto) => (
                  <Button
                    key={project.id}
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveProjectId(project.id)}
                  >
                    {project.title} · {STAGE_LABELS[project.stage]}
                  </Button>
                ))}
              </div>
            }
          />
        </div>
      </div>
    );
  }

  const toolSummary =
    status === null
      ? '工具状态载入中'
      : [
          status.tools.ffprobePath !== null ? 'ffprobe 已检测' : 'ffprobe 未检测',
          status.tools.configuredJianyingRoot ??
            status.tools.detectedJianyingRoot ??
            '剪映草稿目录未配置',
        ].join(' · ');

  return (
    <div
      data-testid="page-media"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader title="剪辑与素材" subtitle={toolSummary} actions={headerActions} />
      <div className="media-layout" style={{ flex: 1, minHeight: 0 }}>
        <div className="media-side">
          <div className="media-side-head">
            <span className="text-xs secondary">素材 {assets.length}</span>
            <Button variant="ghost" size="sm" onClick={() => void refreshAssets()}>
              刷新
            </Button>
          </div>
          <div className="media-list" data-testid="media-list">
            {assets.length === 0 ? (
              <div className="text-xs muted" style={{ padding: 12 }}>
                还没有素材，点击右上角「导入媒体」。
              </div>
            ) : (
              assets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  className={`media-item${asset.id === selectedId ? ' is-active' : ''}`}
                  data-testid={`media-item-${asset.id}`}
                  onClick={() => setSelectedId(asset.id)}
                >
                  <span className="media-item-icon">
                    <Icon name={KIND_ICONS[asset.kind] ?? 'file'} size={15} />
                  </span>
                  <span className="media-item-main">
                    <span className="media-item-name">{asset.filename}</span>
                    <span className="media-item-meta">
                      {asset.kind === 'image' || asset.kind === 'cover'
                        ? `图片 · ${asset.width ?? '?'}×${asset.height ?? '?'}`
                        : `${KIND_LABELS[asset.kind] ?? asset.kind} · ${formatClockTime(asset.durationMs)}`}
                      {asset.kind === 'image' && asset.meta['isCover'] === true ? ' · 封面' : ''}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="media-main">
          {loading ? (
            <EmptyState icon="clock" title="正在载入素材…" />
          ) : selected === null ? (
            <EmptyState
              icon="film"
              title="导入第一个素材"
              description="支持视频、音频与图片。ffprobe 可选：未检测到时仍可导入并手动编辑字幕。"
              action={
                <Button variant="primary" onClick={() => void importMedia()}>
                  导入媒体
                </Button>
              }
            />
          ) : (
            <>
              <div className="media-detail-head">
                <div>
                  <div className="media-detail-title">{selected.filename}</div>
                  <div className="text-xs muted">
                    {KIND_LABELS[selected.kind]} ·
                    {selected.kind === 'image' || selected.kind === 'cover'
                      ? `${selected.width ?? '?'}×${selected.height ?? '?'}`
                      : formatClockTime(selected.durationMs)}
                    {selected.width !== null ? ` · ${selected.width}×${selected.height}` : ''} ·
                    导入 {formatDateTime(selected.createdAt)}
                  </div>
                </div>
                <div className="row">
                  {selected.kind === 'video' || selected.kind === 'audio' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="media-transcribe"
                      disabled={transcribing !== null}
                      onClick={() => void transcribe()}
                    >
                      {transcribing !== null ? '转写中…' : '语音转写'}
                    </Button>
                  ) : null}
                  {transcribing !== null ? (
                    <Button variant="ghost" size="sm" onClick={stopTranscribe}>
                      停止
                    </Button>
                  ) : null}
                  {(selected.kind === 'image' || selected.kind === 'cover') && (
                    <Button variant="secondary" size="sm" onClick={() => void setCover(selected)}>
                      设为封面
                    </Button>
                  )}
                </div>
              </div>

              <div className="media-tabs">
                <button
                  type="button"
                  className={`chip${tab === 'subtitle' ? ' is-on' : ''}`}
                  onClick={() => setTab('subtitle')}
                >
                  字幕时间轴
                </button>
                <button
                  type="button"
                  className={`chip${tab === 'cover' ? ' is-on' : ''}`}
                  onClick={() => setTab('cover')}
                >
                  封面与配图
                </button>
                <button
                  type="button"
                  className={`chip${tab === 'edit' ? ' is-on' : ''}`}
                  onClick={() => setTab('edit')}
                >
                  剪辑导演与导出
                </button>
              </div>

              <div className="media-tab-body">
                {tab === 'subtitle' ? (
                  <div className="subtitle-editor" data-testid="subtitle-editor">
                    <div className="row-between">
                      <div className="row">
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="subtitle-add"
                          onClick={addCue}
                        >
                          添加片段
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          data-testid="subtitle-save"
                          onClick={() => void saveSubtitles()}
                        >
                          保存字幕
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => void exportSrt()}>
                          导出 .srt
                        </Button>
                      </div>
                      <span className="text-xs muted">共 {cues.length} 段</span>
                    </div>
                    {cues.length === 0 ? (
                      <EmptyState
                        icon="pen"
                        title="还没有字幕"
                        description="可以点击「语音转写」自动生成，或手动添加片段。时间码格式 mm:ss.mmm。"
                      />
                    ) : (
                      <table className="cue-table">
                        <thead>
                          <tr>
                            <th style={{ width: 92 }}>开始</th>
                            <th style={{ width: 92 }}>结束</th>
                            <th>文本</th>
                            <th style={{ width: 150 }}>操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {cues.map((cue, index) => (
                            <tr key={index}>
                              <td>
                                <input
                                  className="cue-input"
                                  value={cue.startText}
                                  onChange={(event) => {
                                    const next = [...cues];
                                    next[index] = { ...cue, startText: event.target.value };
                                    setCues(next);
                                  }}
                                />
                              </td>
                              <td>
                                <input
                                  className="cue-input"
                                  value={cue.endText}
                                  onChange={(event) => {
                                    const next = [...cues];
                                    next[index] = { ...cue, endText: event.target.value };
                                    setCues(next);
                                  }}
                                />
                              </td>
                              <td>
                                <textarea
                                  className="cue-text"
                                  rows={2}
                                  value={cue.text}
                                  onChange={(event) => {
                                    const next = [...cues];
                                    next[index] = { ...cue, text: event.target.value };
                                    setCues(next);
                                  }}
                                />
                              </td>
                              <td>
                                <div className="row">
                                  <Button variant="ghost" size="sm" onClick={() => mergeCue(index)}>
                                    合并
                                  </Button>
                                  <Button variant="ghost" size="sm" onClick={() => splitCue(index)}>
                                    拆分
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      setCues(cues.filter((_, itemIndex) => itemIndex !== index));
                                    }}
                                  >
                                    删除
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    <div className="text-xs muted">
                      保存后会同步写入 media/{selected.filename.replace(/\.[^.]+$/, '')}.srt。
                    </div>
                  </div>
                ) : null}

                {tab === 'cover' ? (
                  <div className="cover-panel" data-testid="cover-panel">
                    <div className="cover-form">
                      <div className="field">
                        <label className="field-label">画面提示词</label>
                        <textarea
                          className="textarea"
                          rows={3}
                          value={coverPrompt}
                          placeholder="如：冬日傍晚的火锅店门口，暖色灯光，老板在第一人称视角讲述"
                          onChange={(event) => setCoverPrompt(event.target.value)}
                        />
                      </div>
                      <div className="row">
                        <select
                          className="select"
                          style={{ width: 140 }}
                          value={coverRatio}
                          onChange={(event) => setCoverRatio(event.target.value)}
                        >
                          <option value="3:4">竖屏 3:4</option>
                          <option value="16:9">横屏 16:9</option>
                          <option value="2.35:1">公众号 2.35:1</option>
                        </select>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy === 'suggest'}
                          onClick={() => void suggestCoverPrompt()}
                        >
                          {busy === 'suggest' ? '建议中…' : 'AI 建议提示词'}
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          data-testid="cover-generate"
                          disabled={busy === 'cover'}
                          onClick={() => void generateCover()}
                        >
                          {busy === 'cover' ? '生成中…' : '生成封面'}
                        </Button>
                      </div>
                      <div className="field-hint">
                        使用设置页配置的封面与配图模型；自定义 OpenAI 兼容/Flux 端点会走
                        /v1/images/generations。
                      </div>
                    </div>
                    <div className="cover-gallery">
                      {coverAsset !== null && imageUrls[coverAsset.id] !== undefined ? (
                        <div className="cover-current">
                          <img src={imageUrls[coverAsset.id]} alt="项目封面" />
                          <div className="text-xs muted">当前封面：{coverAsset.filename}</div>
                        </div>
                      ) : (
                        <div className="text-xs muted">还没有封面图。</div>
                      )}
                      {imageAssets.length > 1 ? (
                        <div className="cover-thumbs">
                          {imageAssets.map((asset) => (
                            <button
                              key={asset.id}
                              type="button"
                              className={`cover-thumb${asset.meta['isCover'] === true ? ' is-cover' : ''}`}
                              title={asset.filename}
                              onClick={() => void setCover(asset)}
                            >
                              {imageUrls[asset.id] === undefined ? (
                                <Icon name="file" size={16} />
                              ) : (
                                <img src={imageUrls[asset.id]} alt={asset.filename} />
                              )}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {tab === 'edit' ? (
                  <div className="edit-panel" data-testid="edit-panel">
                    <div className="row">
                      <input
                        className="input"
                        value={preferences}
                        onChange={(event) => setPreferences(event.target.value)}
                        placeholder="剪辑偏好"
                      />
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="edit-plan"
                        disabled={busy === 'plan'}
                        onClick={() => void runPlan()}
                      >
                        {busy === 'plan' ? '重排中…' : 'AI 剪辑导演'}
                      </Button>
                    </div>
                    {plan === null ? (
                      <EmptyState
                        icon="film"
                        title="还没有剪辑计划"
                        description="先有带时间轴的素材字幕，再让 AI 剪辑导演输出 edit_plan.json。也可以直接导出原始时间轴草稿。"
                      />
                    ) : (
                      <div className="plan-panel">
                        <div className="text-sm">{planSynopsis}</div>
                        <div className="text-xs muted">
                          预计{' '}
                          {Math.round(
                            plan
                              .filter((clip) => clip.included)
                              .reduce((sum, clip) => sum + (clip.endMs - clip.startMs), 0) / 1000,
                          )}{' '}
                          秒 · 保留 {plan.filter((clip) => clip.included).length} / {plan.length} 段
                        </div>
                        <table className="cue-table">
                          <thead>
                            <tr>
                              <th style={{ width: 44 }}>保留</th>
                              <th style={{ width: 60 }}>顺序</th>
                              <th>片段</th>
                              <th>保留原因</th>
                              <th style={{ width: 88 }}>操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {plan.map((clip, index) => {
                              const asset = assets.find((item) => item.id === clip.assetId);
                              return (
                                <tr key={`${clip.assetId}-${index}`}>
                                  <td>
                                    <input
                                      type="checkbox"
                                      checked={clip.included}
                                      onChange={(event) => {
                                        const next = [...plan];
                                        next[index] = {
                                          ...clip,
                                          included: event.target.checked,
                                        };
                                        setPlan(next);
                                      }}
                                    />
                                  </td>
                                  <td>{index + 1}</td>
                                  <td>
                                    <div className="text-xs">
                                      {asset?.filename ?? clip.assetId} ·{' '}
                                      {formatCueTime(clip.startMs)} → {formatCueTime(clip.endMs)}
                                    </div>
                                    <div className="text-xs muted">{clip.text}</div>
                                  </td>
                                  <td className="text-xs muted">{clip.reason}</td>
                                  <td>
                                    <div className="row">
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => moveClip(index, -1)}
                                      >
                                        ↑
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => moveClip(index, 1)}
                                      >
                                        ↓
                                      </Button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void savePlanAdjustments()}
                        >
                          保存剪辑调整
                        </Button>
                      </div>
                    )}
                    <div className="export-panel">
                      <div className="card-title">剪映专业版草稿导出</div>
                      <div className="text-xs muted">
                        始终导出到项目 exports/jianying_&lt;时间戳&gt;；无 FFmpeg 也能生成纯 JSON
                        草稿。
                      </div>
                      <div className="row">
                        <label className="row text-xs">
                          <input
                            type="checkbox"
                            checked={copyToDraftRoot}
                            disabled={
                              status === null ||
                              (status.tools.configuredJianyingRoot === null &&
                                status.tools.detectedJianyingRoot === null)
                            }
                            onChange={(event) => setCopyToDraftRoot(event.target.checked)}
                          />
                          同时复制到剪映草稿目录
                        </label>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void pickJianyingRoot()}
                        >
                          选择剪映草稿目录
                        </Button>
                      </div>
                      <div className="text-xs muted">
                        当前目录：
                        {status?.tools.configuredJianyingRoot ??
                          status?.tools.detectedJianyingRoot ??
                          '未检测到（可选）'}
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="jianying-export"
                        disabled={busy === 'export'}
                        onClick={() => void exportJianying()}
                      >
                        {busy === 'export' ? '导出中…' : '导出剪映草稿'}
                      </Button>
                      {exportResult === null ? null : (
                        <div className="export-result" data-testid="export-result">
                          <div className="text-xs">
                            已导出：{exportResult.exportRelPath} · {exportResult.segmentCount}{' '}
                            个片段
                          </div>
                          {exportResult.copiedToDraftRoot ? (
                            <div className="text-xs muted">
                              已复制到：{exportResult.draftRootPath ?? ''}
                            </div>
                          ) : null}
                          {exportResult.warnings.length > 0 ? (
                            <div className="text-xs" style={{ color: 'var(--warning)' }}>
                              {exportResult.warnings.join('；')}
                            </div>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              if (activeProjectId !== null) {
                                void window.mediadesk.media.openPath(
                                  activeProjectId,
                                  exportResult.exportRelPath,
                                );
                              }
                            }}
                          >
                            打开导出目录
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
