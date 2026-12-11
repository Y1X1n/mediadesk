import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CleanOptionsDto,
  EditTimelineDto,
  MediaAssetDto,
  RenderJobDto,
  RenderSettingsDto,
  SubtitleStyleDto,
  TimelinePresetsDto,
  TimelineViewDto,
  TranscriptCueDto,
} from '../../shared/types';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Icon } from '../Icons';
import { useToast } from '../ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';

interface ChatCutPanelProps {
  projectId: string;
  assets: MediaAssetDto[];
}

const DEFAULT_STYLE: SubtitleStyleDto = {
  preset: 'default',
  fontFamily: '',
  fontSize: 60,
  primaryColor: '#FFFFFF',
  outlineColor: '#000000',
  backColor: '#00000000',
  outlineWidth: 4,
  shadow: 1,
  bold: false,
  position: 'bottom',
  marginV: 56,
};

const DEFAULT_CLEAN: CleanOptionsDto = {
  removeFillers: true,
  fillerWords: ['嗯', '啊', '呃', '额', '那个', '就是', 'um', 'uh'],
  fillerPaddingMs: 60,
  removeSilence: true,
  silenceThresholdDb: -35,
  silenceMinDurationMs: 450,
  silencePaddingMs: 120,
  cutPaddingMs: 60,
  joinGapMs: 80,
  minClipMs: 180,
};

const DEFAULT_RENDER: RenderSettingsDto = {
  width: 1920,
  height: 1080,
  fps: 30,
  crf: 20,
  preset: 'veryfast',
  burnSubtitles: true,
};

const RESOLUTIONS = [
  { value: '1920x1080', label: '1080p 横屏 · 1920×1080' },
  { value: '1280x720', label: '720p 横屏 · 1280×720' },
  { value: '1080x1920', label: '1080p 竖屏 · 1080×1920' },
  { value: '720x1280', label: '720p 竖屏 · 720×1280' },
];

const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'];

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

function formatClock(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  return `${pad(minutes)}:${pad(seconds)}.${pad(clamped % 1000, 3)}`;
}

function formatDuration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(2)} 秒`;
  }
  return `${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒`;
}

function mediaFileUrl(projectId: string, relPath: string): string {
  const encoded = relPath
    .split('/')
    .filter((part) => part.length > 0)
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/project-media/${encodeURIComponent(projectId)}/${encoded}`;
}

function parseFillerWords(input: string): string[] {
  // Do not split on whitespace: multi-word fillers such as "you know" are
  // valid entries. Commas/顿号/newlines are the separators.
  return input
    .split(/[,，、\r\n]+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0);
}

const JOB_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '渲染中',
  cancelling: '正在取消',
  succeeded: '渲染完成',
  failed: '渲染失败',
  cancelled: '已取消',
};

export function ChatCutPanel({ projectId, assets }: ChatCutPanelProps): ReactNode {
  const toast = useToast();
  const [view, setView] = useState<TimelineViewDto | null>(null);
  const [presets, setPresets] = useState<TimelinePresetsDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [sourceAssetId, setSourceAssetId] = useState('');
  const [cueTexts, setCueTexts] = useState<Record<string, string>>({});
  const [selection, setSelection] = useState<{ cueId: string; start: number; end: number } | null>(
    null,
  );
  const [fillerWordsInput, setFillerWordsInput] = useState(DEFAULT_CLEAN.fillerWords.join('，'));
  const [clean, setClean] = useState<CleanOptionsDto>(DEFAULT_CLEAN);
  const [style, setStyle] = useState<SubtitleStyleDto>(DEFAULT_STYLE);
  const [resolution, setResolution] = useState('1920x1080');
  const [preset, setPreset] = useState(DEFAULT_RENDER.preset);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [outputName, setOutputName] = useState('chatcut');
  const [job, setJob] = useState<RenderJobDto | null>(null);
  const [exportedSrt, setExportedSrt] = useState<{ relPath: string; fileName: string } | null>(null);
  const pollRef = useRef<number | null>(null);

  const applyView = useCallback((next: TimelineViewDto) => {
    setView(next);
    setClean(next.timeline.cleanOptions);
    setStyle(next.timeline.subtitleStyle);
    setFillerWordsInput(next.timeline.cleanOptions.fillerWords.join('，'));
    setCueTexts(
      Object.fromEntries(next.timeline.cues.map((cue) => [cue.id, cue.text])) as Record<
        string,
        string
      >,
    );
    setSelection(null);
    setResolution(`${next.timeline.render.width}x${next.timeline.render.height}`);
    setPreset(next.timeline.render.preset);
    setBurnSubtitles(next.timeline.render.burnSubtitles);
    setSourceAssetId(next.timeline.primaryAssetId);
  }, []);

  const loadTimeline = useCallback(async () => {
    if (projectId === '') {
      setView(null);
      return;
    }
    setLoading(true);
    try {
      const next = await unwrap(window.mediadesk.timeline.get(projectId));
      applyView(next);
      try {
        const current = await unwrap(window.mediadesk.timeline.renderStatus({ projectId }));
        setJob(current);
      } catch {
        setJob(null);
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [applyView, projectId, toast]);

  useEffect(() => {
    setJob(null);
    setExportedSrt(null);
    void loadTimeline();
  }, [loadTimeline]);

  useEffect(() => {
    if (presets !== null) {
      return;
    }
    void (async () => {
      try {
        const next = await unwrap(window.mediadesk.timeline.presets());
        setPresets(next);
      } catch {
        // 预设加载失败不阻塞主流程，使用本地默认值。
      }
    })();
  }, [presets]);

  useEffect(() => {
    if (job === null || job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }
    if (pollRef.current !== null) {
      return;
    }
    pollRef.current = window.setInterval(() => {
      void (async () => {
        try {
          const next = await unwrap(window.mediadesk.timeline.renderStatus({ jobId: job.id }));
          setJob(next);
        } catch {
          // 轮询失败保留上一次进度，下次再试。
        }
      })();
    }, 700);
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [job]);

  const mediaAssets = useMemo(
    () => assets.filter((asset) => asset.kind === 'video' || asset.kind === 'audio'),
    [assets],
  );
  const primaryAsset = useMemo(
    () => assets.find((asset) => asset.id === view?.timeline.primaryAssetId) ?? null,
    [assets, view],
  );
  const videoTrack = useMemo(
    () => view?.timeline.tracks.find((track) => track.kind === 'video') ?? null,
    [view],
  );

  const runViewAction = async (
    label: string,
    action: () => Promise<TimelineViewDto>,
    successMessage?: string,
  ): Promise<void> => {
    setBusy(label);
    try {
      const next = await action();
      applyView(next);
      if (successMessage !== undefined) {
        toast.notify(successMessage, 'success');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const cuesWithEdits = (): TranscriptCueDto[] => {
    if (view === null) {
      return [];
    }
    return view.timeline.cues.map((cue) => ({
      ...cue,
      text: cueTexts[cue.id] ?? cue.text,
    }));
  };

  // Persist local cue text / style / clean options before actions that read the
  // stored timeline (SRT export, render) so the UI and output cannot diverge.
  const persistEdits = async (): Promise<boolean> => {
    if (view === null) {
      return false;
    }
    const [renderWidth, renderHeight] = resolution.split('x').map((part) => Number(part));
    const timeline: EditTimelineDto = {
      ...view.timeline,
      cues: cuesWithEdits(),
      cleanOptions: { ...clean, fillerWords: parseFillerWords(fillerWordsInput) },
      subtitleStyle: style,
      render: {
        ...view.timeline.render,
        width: renderWidth,
        height: renderHeight,
        preset,
        burnSubtitles,
      },
    };
    try {
      const next = await unwrap(
        window.mediadesk.timeline.save({
          projectId,
          timeline,
          rebuild: false,
        }),
      );
      applyView(next);
      return true;
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      return false;
    }
  };

  const saveCurrentTimeline = async (): Promise<void> => {
    setBusy('save');
    const saved = await persistEdits();
    setBusy(null);
    if (saved) {
      toast.notify('字幕与样式已保存。', 'success');
    }
  };

  const loadSource = async (): Promise<void> => {
    if (sourceAssetId === '') {
      return;
    }
    if (
      view !== null &&
      view.timeline.cues.length > 0 &&
      !window.confirm('切换主素材会重置字幕与剪切区间（保留样式与渲染设置），继续？')
    ) {
      return;
    }
    await runViewAction(
      'source',
      async () =>
        unwrap(
          window.mediadesk.timeline.setSource({ projectId, assetId: sourceAssetId }),
        ),
      '已载入素材与字幕。',
    );
  };

  const autoClean = async (): Promise<void> => {
    if (view === null) {
      return;
    }
    const options = {
      projectId,
      cues: cuesWithEdits(),
      removeFillers: clean.removeFillers,
      removeSilence: clean.removeSilence,
      fillerWords: parseFillerWords(fillerWordsInput),
      fillerPaddingMs: clean.fillerPaddingMs,
      silenceThresholdDb: clean.silenceThresholdDb,
      silenceMinDurationMs: clean.silenceMinDurationMs,
      silencePaddingMs: clean.silencePaddingMs,
      cutPaddingMs: clean.cutPaddingMs,
      joinGapMs: clean.joinGapMs,
      minClipMs: clean.minClipMs,
    };
    await runViewAction(
      'clean',
      async () => unwrap(window.mediadesk.timeline.autoClean(options)),
      '自动清理完成，cut list 已更新。',
    );
  };

  const toggleCue = async (cue: TranscriptCueDto): Promise<void> => {
    if (!(await persistEdits())) {
      return;
    }
    await runViewAction('cue', async () =>
      unwrap(
        window.mediadesk.timeline.setCueEnabled({
          projectId,
          cueId: cue.id,
          enabled: !cue.enabled,
        }),
      ),
    );
  };

  const deleteCue = async (cue: TranscriptCueDto): Promise<void> => {
    if (!window.confirm('删除该字幕片段并剪掉对应画面？')) {
      return;
    }
    if (!(await persistEdits())) {
      return;
    }
    await runViewAction('cue', async () =>
      unwrap(window.mediadesk.timeline.deleteCue({ projectId, cueId: cue.id })),
    );
  };

  const removeSelectedText = async (cue: TranscriptCueDto): Promise<void> => {
    if (selection === null || selection.cueId !== cue.id || selection.start >= selection.end) {
      return;
    }
    const text = cueTexts[cue.id] ?? cue.text;
    const startOffset = Array.from(text.slice(0, selection.start)).length;
    const endOffset = Array.from(text.slice(0, selection.end)).length;
    if (!(await persistEdits())) {
      return;
    }
    await runViewAction('cue', async () =>
      unwrap(
        window.mediadesk.timeline.removeCueText({
          projectId,
          cueId: cue.id,
          startOffset,
          endOffset,
        }),
      ),
    );
  };

  const exportSrt = async (): Promise<void> => {
    setBusy('srt');
    try {
      if (!(await persistEdits())) {
        return;
      }
      const result = await unwrap(window.mediadesk.timeline.exportSrt(projectId));
      setExportedSrt({ relPath: result.relPath, fileName: result.fileName });
      toast.notify(`已导出 ${result.fileName}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const startRender = async (): Promise<void> => {
    const [width, height] = resolution.split('x').map((part) => Number(part));
    setBusy('render');
    try {
      if (!(await persistEdits())) {
        return;
      }
      const created = await unwrap(
        window.mediadesk.timeline.render({
          projectId,
          options: {
            width,
            height,
            fps: view?.timeline.render.fps ?? DEFAULT_RENDER.fps,
            crf: view?.timeline.render.crf ?? DEFAULT_RENDER.crf,
            preset,
            burnSubtitles,
            outputName: outputName.trim() === '' ? 'chatcut' : outputName.trim(),
          },
        }),
      );
      setJob(created);
      toast.notify('已开始渲染。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const cancelRender = async (): Promise<void> => {
    if (job === null) {
      return;
    }
    try {
      await unwrap(window.mediadesk.timeline.cancelRender({ jobId: job.id }));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const openFile = (relPath: string): void => {
    void window.mediadesk.media.openPath(projectId, relPath);
  };

  const applyStylePreset = (presetId: string): void => {
    const found = presets?.subtitlePresets.find((item) => item.id === presetId);
    if (found !== undefined) {
      setStyle({ ...found.style });
    }
  };

  if (projectId === '') {
    return <EmptyState icon="film" title="选择一个项目" description="进入项目后即可使用转写剪辑。" />;
  }
  if (loading && view === null) {
    return <EmptyState icon="clock" title="正在载入剪辑时间线…" />;
  }
  if (mediaAssets.length === 0) {
    return (
      <EmptyState
        icon="film"
        title="还没有可剪辑的素材"
        description="先在左侧「导入媒体」添加视频，再回到这里做转写驱动剪辑。"
      />
    );
  }

  const stats = view?.timeline.stats;
  const sourceDuration = stats?.sourceDurationMs ?? 0;
  const progressPercent =
    job === null ? 0 : Math.round(Math.max(0, Math.min(1, job.progress)) * 100);

  return (
    <div className="chatcut-panel" data-testid="chatcut-panel">
      <div className="chatcut-toolbar">
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <span className="field-label" style={{ margin: 0 }}>
            主素材
          </span>
          <select
            className="select"
            style={{ width: 280 }}
            value={sourceAssetId}
            onChange={(event) => setSourceAssetId(event.target.value)}
          >
            {mediaAssets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.filename} · {asset.kind === 'video' ? '视频' : '音频'}
              </option>
            ))}
          </select>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => void loadSource()}
          >
            载入为剪辑源
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void loadTimeline()}>
            <Icon name="refresh" size={13} />
            刷新
          </Button>
        </div>
        {primaryAsset !== null ? (
          <div className="chatcut-preview">
            {primaryAsset.kind === 'video' ? (
              <video
                key={primaryAsset.id}
                controls
                preload="metadata"
                src={mediaFileUrl(projectId, primaryAsset.relPath)}
              />
            ) : (
              <audio controls src={mediaFileUrl(projectId, primaryAsset.relPath)} />
            )}
            <div className="text-xs muted">
              源素材：{primaryAsset.filename}
              {sourceDuration > 0 ? ` · ${formatClock(sourceDuration)}` : ''}
            </div>
          </div>
        ) : null}
      </div>

      {view === null || view.timeline.primaryAssetId === '' ? (
        <EmptyState
          icon="film"
          title="尚未建立时间线"
          description="选择一个主素材并点击「载入为剪辑源」，系统会读取该素材的转写字幕。"
        />
      ) : (
        <>
          <div className="chatcut-stats">
            <span>
              清理前 <strong>{formatDuration(stats?.sourceDurationMs ?? 0)}</strong>
            </span>
            <span className="chatcut-arrow">→</span>
            <span>
              清理后 <strong>{formatDuration(stats?.outputDurationMs ?? 0)}</strong>
            </span>
            <span className="text-xs muted">
              已剪掉 {formatDuration(stats?.removedMs ?? 0)} · {stats?.cutCount ?? 0} 个保留区间
            </span>
            <span className="text-xs muted">
              口癖 {stats?.fillerCount ?? 0} · 静音 {stats?.silenceCount ?? 0} · 删除字幕{' '}
              {(stats?.removedCueMs ?? 0) > 0 ? `${(stats?.removedCueMs ?? 0) / 1000}s` : '0s'}
            </span>
          </div>

          <div className="chatcut-clean">
            <label className="chatcut-check">
              <input
                type="checkbox"
                checked={clean.removeFillers}
                onChange={(event) =>
                  setClean({ ...clean, removeFillers: event.target.checked })
                }
              />
              去口癖/填充词
            </label>
            <label className="chatcut-check">
              <input
                type="checkbox"
                checked={clean.removeSilence}
                onChange={(event) =>
                  setClean({ ...clean, removeSilence: event.target.checked })
                }
              />
              去静音（ffmpeg silencedetect）
            </label>
            <label className="field-label" style={{ margin: 0 }}>
              静音阈值 dB
            </label>
            <input
              className="input"
              style={{ width: 80 }}
              type="number"
              value={clean.silenceThresholdDb}
              onChange={(event) =>
                setClean({ ...clean, silenceThresholdDb: Number(event.target.value) })
              }
            />
            <label className="field-label" style={{ margin: 0 }}>
              最短静音 ms
            </label>
            <input
              className="input"
              style={{ width: 90 }}
              type="number"
              value={clean.silenceMinDurationMs}
              onChange={(event) =>
                setClean({ ...clean, silenceMinDurationMs: Number(event.target.value) })
              }
            />
            <input
              className="input"
              style={{ flex: 1, minWidth: 220 }}
              value={fillerWordsInput}
              placeholder="口癖词表，用逗号分隔（嗯，啊，那个，um…）"
              onChange={(event) => setFillerWordsInput(event.target.value)}
            />
            <Button
              variant="primary"
              size="sm"
              data-testid="chatcut-clean"
              disabled={busy !== null}
              onClick={() => void autoClean()}
            >
              {busy === 'clean' ? '清理中…' : '一键清理'}
            </Button>
          </div>

          <div className="chatcut-grid">
            <section className="chatcut-section">
              <div className="row-between">
                <h3 className="chatcut-title">转写文本（{view.timeline.cues.length} 段）</h3>
                <span className="text-xs muted">
                  取消勾选会剪掉整段；选中文字可局部删除
                </span>
              </div>
              <div className="chatcut-cues">
                {view.timeline.cues.length === 0 ? (
                  <div className="text-xs muted" style={{ padding: 12 }}>
                    该素材还没有转写字幕，请先在「字幕时间轴」里转写或手动添加。
                  </div>
                ) : (
                  view.timeline.cues.map((cue) => {
                    const text = cueTexts[cue.id] ?? cue.text;
                    const selectedHere =
                      selection !== null &&
                      selection.cueId === cue.id &&
                      selection.start < selection.end;
                    return (
                      <div
                        key={cue.id}
                        className={`chatcut-cue${cue.enabled ? '' : ' is-off'}`}
                      >
                        <input
                          type="checkbox"
                          checked={cue.enabled}
                          onChange={() => void toggleCue(cue)}
                          title={cue.enabled ? '取消保留（剪掉）' : '恢复保留'}
                        />
                        <div className="chatcut-cue-time">
                          {formatClock(cue.startMs)}
                          <br />
                          <span className="muted">{formatClock(cue.endMs)}</span>
                        </div>
                        <textarea
                          className="cue-text"
                          rows={2}
                          value={text}
                          onChange={(event) =>
                            setCueTexts({ ...cueTexts, [cue.id]: event.target.value })
                          }
                          onSelect={(event) => {
                            const el = event.currentTarget;
                            setSelection({
                              cueId: cue.id,
                              start: el.selectionStart,
                              end: el.selectionEnd,
                            });
                          }}
                        />
                        <div className="chatcut-cue-actions">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!selectedHere || busy !== null}
                            onClick={() => void removeSelectedText(cue)}
                          >
                            删除选中
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy !== null}
                            onClick={() => void deleteCue(cue)}
                          >
                            <Icon name="trash" size={12} />
                          </Button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              <div className="row">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void saveCurrentTimeline()}
                >
                  {busy === 'save' ? '保存中…' : '保存字幕文本与样式'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void exportSrt()}
                >
                  导出 SRT
                </Button>
                {exportedSrt !== null ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openFile(exportedSrt.relPath)}
                  >
                    {exportedSrt.fileName} · 打开
                  </Button>
                ) : null}
                <span className="text-xs muted">输出字幕共 {(view.outputCues ?? []).length} 条</span>
              </div>
            </section>

            <aside className="chatcut-side">
              <section className="chatcut-section">
                <h3 className="chatcut-title">字幕样式</h3>
                <div className="row">
                  <select
                    className="select"
                    value={style.preset}
                    onChange={(event) => applyStylePreset(event.target.value)}
                  >
                    {(presets?.subtitlePresets ?? []).map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                    {presets === null ? <option value={style.preset}>默认</option> : null}
                  </select>
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    value={style.fontFamily}
                    placeholder="字体（留空按系统 CJK 字体）"
                    onChange={(event) => setStyle({ ...style, fontFamily: event.target.value })}
                  />
                </div>
                <div className="row">
                  <label className="field-label" style={{ margin: 0 }}>
                    字号
                  </label>
                  <input
                    className="input"
                    style={{ width: 70 }}
                    type="number"
                    value={style.fontSize}
                    onChange={(event) =>
                      setStyle({ ...style, fontSize: Number(event.target.value) })
                    }
                  />
                  <label className="field-label" style={{ margin: 0 }}>
                    描边
                  </label>
                  <input
                    className="input"
                    style={{ width: 60 }}
                    type="number"
                    value={style.outlineWidth}
                    onChange={(event) =>
                      setStyle({ ...style, outlineWidth: Number(event.target.value) })
                    }
                  />
                  <label className="field-label" style={{ margin: 0 }}>
                    颜色
                  </label>
                  <input
                    type="color"
                    value={style.primaryColor.slice(0, 7)}
                    onChange={(event) =>
                      setStyle({ ...style, primaryColor: event.target.value.toUpperCase() })
                    }
                  />
                  <label className="field-label" style={{ margin: 0 }}>
                    描边色
                  </label>
                  <input
                    type="color"
                    value={style.outlineColor.slice(0, 7)}
                    onChange={(event) =>
                      setStyle({ ...style, outlineColor: event.target.value.toUpperCase() })
                    }
                  />
                </div>
                <div className="row">
                  <select
                    className="select"
                    style={{ width: 120 }}
                    value={style.position}
                    onChange={(event) => setStyle({ ...style, position: event.target.value })}
                  >
                    <option value="bottom">底部</option>
                    <option value="middle">居中</option>
                    <option value="top">顶部</option>
                  </select>
                  <label className="chatcut-check">
                    <input
                      type="checkbox"
                      checked={style.bold}
                      onChange={(event) => setStyle({ ...style, bold: event.target.checked })}
                    />
                    加粗
                  </label>
                  <label className="field-label" style={{ margin: 0 }}>
                    边距
                  </label>
                  <input
                    className="input"
                    style={{ width: 70 }}
                    type="number"
                    value={style.marginV}
                    onChange={(event) =>
                      setStyle({ ...style, marginV: Number(event.target.value) })
                    }
                  />
                </div>
                <div className="field-hint">
                  ASS 字号/边距按 1080p 参考自动缩放；字体留空时 Windows 用微软雅黑、macOS 用
                  PingFang SC。
                </div>
              </section>

              <section className="chatcut-section">
                <h3 className="chatcut-title">渲染导出</h3>
                <div className="row">
                  <select
                    className="select"
                    style={{ flex: 1 }}
                    value={resolution}
                    onChange={(event) => setResolution(event.target.value)}
                  >
                    {RESOLUTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <select
                    className="select"
                    style={{ width: 120 }}
                    value={preset}
                    onChange={(event) => setPreset(event.target.value)}
                  >
                    {PRESETS.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row">
                  <label className="chatcut-check">
                    <input
                      type="checkbox"
                      checked={burnSubtitles}
                      onChange={(event) => setBurnSubtitles(event.target.checked)}
                    />
                    烧录字幕
                  </label>
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    value={outputName}
                    placeholder="输出文件名"
                    onChange={(event) => setOutputName(event.target.value)}
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="chatcut-render"
                    disabled={busy !== null || job?.status === 'running' || job?.status === 'queued'}
                    onClick={() => void startRender()}
                  >
                    {busy === 'render' ? '准备中…' : '开始渲染'}
                  </Button>
                </div>
                {job !== null ? (
                  <div className="chatcut-job">
                    <div className="row-between">
                      <span className="text-xs">
                        {JOB_LABELS[job.status] ?? job.status}
                        {job.status === 'running'
                          ? ` · ${Math.round(job.outTimeMs / 1000)} / ${Math.round(
                              job.expectedDurationMs / 1000,
                            )} 秒`
                          : ''}
                      </span>
                      {job.status === 'running' || job.status === 'queued' ? (
                        <Button variant="ghost" size="sm" onClick={() => void cancelRender()}>
                          取消
                        </Button>
                      ) : null}
                    </div>
                    <div className="chatcut-progress">
                      <div style={{ width: `${progressPercent}%` }} />
                    </div>
                    {job.error !== undefined && job.error !== '' ? (
                      <div className="text-xs" style={{ color: 'var(--danger)' }}>
                        {job.error}
                      </div>
                    ) : null}
                    {job.status === 'succeeded' && job.relPath !== undefined ? (
                      <div className="chatcut-output">
                        <video controls src={mediaFileUrl(projectId, job.relPath)} />
                        <div className="row-between">
                          <span className="text-xs muted">
                            {job.relPath} · {((job.sizeBytes ?? 0) / 1024 / 1024).toFixed(1)} MB ·{' '}
                            {formatDuration(job.durationMs ?? 0)}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openFile(job.relPath ?? '')}
                          >
                            打开输出文件
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>

              <section className="chatcut-section">
                <div className="row-between">
                  <h3 className="chatcut-title">保留区间（cut list）</h3>
                  <span className="text-xs muted">{videoTrack?.clips.length ?? 0} 段</span>
                </div>
                <div className="chatcut-bar" aria-hidden="true">
                  {(view.cutList ?? []).map((range) => {
                    const total = sourceDuration > 0 ? sourceDuration : 1;
                    return (
                      <span
                        key={`${range.startMs}-${range.endMs}`}
                        style={{
                          left: `${(range.startMs / total) * 100}%`,
                          width: `${((range.endMs - range.startMs) / total) * 100}%`,
                        }}
                      />
                    );
                  })}
                </div>
                <table className="cue-table">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }}>#</th>
                      <th>入点</th>
                      <th>出点</th>
                      <th style={{ width: 80 }}>时长</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(view.cutList ?? []).map((range, index) => (
                      <tr key={`${range.startMs}-${range.endMs}`}>
                        <td>{index + 1}</td>
                        <td className="text-xs">{formatClock(range.startMs)}</td>
                        <td className="text-xs">{formatClock(range.endMs)}</td>
                        <td className="text-xs">
                          {((range.endMs - range.startMs) / 1000).toFixed(2)}s
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
