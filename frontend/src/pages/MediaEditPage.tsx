import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icons';
import { ChatCutPanel } from '../components/media/ChatCutPanel';
import { parseMediaPaths } from '../components/media/original';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage, unwrap } from '../lib/api';
import type {
  EditPlanDto,
  MediaAssetDto,
  MediaToolsStatusDto
} from '../shared/types';
import { useApp } from '../state/AppContext';
import { KIND_ICONS, KIND_LABELS } from '../features/media/mediaAssetLabels';
import { MediaAssetSidebar } from '../features/media/MediaAssetSidebar';
import type { CueDraft, MediaTab, OriginalSrt, PlanClipDraft, SubtitleTarget } from '../features/media/mediaContracts';
import { mediaRPC } from '../features/media/mediaContracts';
import { MediaImportDialog } from '../features/media/MediaImportDialog';
import { beginWrite, guardDrafts, originalDrafts, pendingWrites, planDrafts, updateDraft, versionOf } from '../features/media/mediaLocalDrafts';
import { MediaProjectPicker } from '../features/media/MediaProjectPicker';
import { MediaProjectToolbar } from '../features/media/MediaProjectToolbar';
import { MediaSelectedAssetEditor } from '../features/media/MediaSelectedAssetEditor';
import { MediaStartPane } from '../features/media/MediaStartPane';
import { OriginalDownload } from '../features/media/OriginalSubtitleDownload';
import { formatClockTime, formatCueTime, mergeCueDraft, parseCueTime, splitCueDraft, toCues, toDrafts } from '../features/media/subtitleCueEditor';

export function MediaEditPage(): ReactNode {
  const { activeProjectId } = useApp();
  return <MediaProject key={activeProjectId ?? 'none'} />;
}

function MediaProject(): ReactNode {
  const { activeProjectId, activeProject, projects, setActiveProjectId, setNewProjectOpen } =
    useApp();
  const toast = useToast();

  const [previousWrite, setPreviousWrite] = useState(() =>
    activeProjectId ? pendingWrites.get(activeProjectId) : undefined,
  );
  const [assets, setAssets] = useState<MediaAssetDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<MediaTab>('chatcut');
  const [status, setStatus] = useState<MediaToolsStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importPaths, setImportPaths] = useState('');
  const [importing, setImporting] = useState(false);

  const [cues, setCueState] = useState<CueDraft[]>([]);
  const [cutBusy, setCutBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [originalFile, setOriginalFile] = useState<OriginalSrt | null>(null);
  const [subtitleIssue, setSubtitleIssue] = useState('');
  const [markedCover, setMarkedCover] = useState<string | null>(null);
  const assetSeq = useRef(0);
  const [loadError, setLoadError] = useState('');
  const [importNotice, setImportNotice] = useState('');
  const [transcribing, setTranscribing] = useState<string | null>(null);

  const [coverPrompt, setCoverPrompt] = useState('');
  const [coverRatio, setCoverRatio] = useState('3:4');
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});

  const planLoaded = useRef(false);
  const planBase = useRef('null');
  const [planDirty, setPlanDirty] = useState(false);
  const [planReadError, setPlanReadError] = useState('');
  const [planFetch, setPlanFetch] = useState(0);
  const [plan, setPlan] = useState<PlanClipDraft[] | null>(null);
  const [planSynopsis, setPlanSynopsis] = useState('');

  const revisePlan = (next: PlanClipDraft[], synopsis = planSynopsis) => {
    if (!activeProjectId) return;
    setPlan(next);
    setPlanSynopsis(synopsis);
    setPlanDirty(true);
    planDrafts.set(activeProjectId, { clips: next, synopsis, base: planBase.current });
    guardDrafts();
  };
  const resetPlan = () => {
    if (!activeProjectId || !window.confirm('清除当前剪辑计划的未保存调整，重新读取已保存版本？'))
      return;
    planDrafts.delete(activeProjectId);
    guardDrafts();
    planLoaded.current = false;
    setPlan(null);
    setPlanDirty(false);
    setPlanFetch((f) => f + 1);
  };
  const selected = assets.find((asset) => asset.id === selectedId) ?? null;
  const key = activeProjectId + ':' + selectedId;
  const draft = originalDrafts.get(key);
  const dirty = !!draft;
  const conflict =
    !!selected &&
    !!draft &&
    (draft.version
      ? draft.version !== versionOf(selected)
      : draft.original !== JSON.stringify(toDrafts(selected.asr ?? [])));
  const target = (asset: MediaAssetDto): SubtitleTarget => ({
    projectId: asset.projectId,
    assetId: asset.id,
    expectedVersion: draft?.version ?? versionOf(asset),
  });
  const setCues = (items: CueDraft[]) => {
    if (!selected) return;
    const base = toDrafts(selected.asr ?? []);
    updateDraft(
      key,
      JSON.stringify(base) === JSON.stringify(items)
        ? undefined
        : {
            cues: items,
            original: draft?.original ?? JSON.stringify(base),
            version: draft?.version ?? versionOf(selected),
          },
    );
    setCueState(items);
    setOriginalFile(null);
    setSubtitleIssue('');
    setSavedNotice('');
  };
  const preoccupied = saving || transcribing !== null || cutBusy || importing || !!busy;
  const imageAssets = useMemo(
    () => assets.filter((asset) => asset.kind === 'image' || asset.kind === 'cover'),
    [assets],
  );
  const coverAsset =
    imageAssets.find((asset) => asset.id === markedCover) ??
    imageAssets.find((asset) => asset.kind === 'cover' || asset.meta?.['isCover'] === true) ??
    imageAssets[0] ??
    null;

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
      const request = ++assetSeq.current;
      setLoading(true);
      try {
        const result = await unwrap(window.mediadesk.media.list(projectId));
        if (request !== assetSeq.current) return;
        const list = (result ?? []).filter(
          (item) => !item.projectId || item.projectId === projectId,
        );
        setLoadError('');
        setAssets(list);
        setSelectedId((current) => {
          if (current !== null && list.some((asset) => asset.id === current)) {
            return current;
          }
          return (
            list.find((item) => item.kind === 'video')?.id ??
            list.find((item) => item.kind === 'audio')?.id ??
            list[0]?.id ??
            null
          );
        });
      } catch (error) {
        if (request === assetSeq.current) setLoadError(errorMessage(error));
      } finally {
        if (request === assetSeq.current) setLoading(false);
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
    if (previousWrite) {
      let live = true;
      void previousWrite.done.then(() => {
        if (live) setPreviousWrite(undefined);
      });
      return () => {
        live = false;
      };
    }
    setPlan(null);
    void loadAssets(activeProjectId);
  }, [activeProjectId, loadAssets, previousWrite]);

  useEffect(() => {
    if (selected === null) {
      setCueState([]);
      return;
    }
    setCueState(originalDrafts.get(key)?.cues ?? toDrafts(selected.asr ?? []));
  }, [selected, key]);
  useEffect(() => {
    setSavedNotice('');
    setOriginalFile(null);
    setSubtitleIssue('');
  }, [key, selected && versionOf(selected)]);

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
    if (previousWrite || activeProjectId === null || tab !== 'edit' || planLoaded.current) return;
    let live = true;
    setBusy('plan-load');
    setPlanReadError('');
    void (async () => {
      try {
        const result = await unwrap(mediaRPC().readPlan(activeProjectId));
        if (!live) return;
        const existing = result && ('plan' in result ? result.plan : result);
        const local = planDrafts.get(activeProjectId);
        if (existing && !Array.isArray(existing.clips))
          throw new Error('无法识别原有剪辑计划，请检查 edit_plan.json。');
        planBase.current = local?.base ?? JSON.stringify(existing ?? null);
        planLoaded.current = true;
        setPlanSynopsis(local?.synopsis ?? existing?.synopsis ?? '');
        setPlan(
          local?.clips ?? existing?.clips.map((clip) => ({ ...clip, included: true })) ?? null,
        );
        setPlanDirty(!!local);
      } catch (error) {
        if (live) setPlanReadError(errorMessage(error));
      } finally {
        if (live) setBusy(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [activeProjectId, tab, planFetch, previousWrite]);

  const refreshAssets = async (): Promise<void> => {
    if (activeProjectId !== null) {
      await loadAssets(activeProjectId);
    }
  };

  const importMedia = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    const paths = parseMediaPaths(importPaths);
    if (!paths) {
      setImportNotice('路径引号没有配对，请每行粘贴一个完整路径。');
      return;
    }
    if (paths.length === 0) {
      toast.notify('请先填写素材的绝对路径。', 'info');
      return;
    }
    const finish = beginWrite(activeProjectId);
    if (!finish) return;
    setImporting(true);
    setImportNotice('');
    try {
      const result = await unwrap(window.mediadesk.media.import(activeProjectId, paths));
      if (result === null) {
        return;
      }
      await refreshAssets();
      if (result.warnings.length > 0) {
        setImportNotice(result.warnings.join('；'));
        toast.notify(result.warnings.join('；'), 'info');
      }
      if (result.assets.length > 0) {
        setSelectedId(result.assets[0]?.id ?? null);
        setTab(
          result.assets[0]?.kind === 'image' || result.assets[0]?.kind === 'cover'
            ? 'cover'
            : 'chatcut',
        );
        toast.notify(`已导入 ${result.assets.length} 个素材。`, 'success');
        setImportOpen(false);
        setImportPaths('');
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setImporting(false);
      finish();
    }
  };

  const subtitleError = async (error: unknown) => {
    const message = errorMessage(error);
    if (error instanceof ApiError && error.code === 'ERR_SUBTITLE_CONFLICT') await refreshAssets();
    setSubtitleIssue(message);
    toast.notify(
      message,
      error instanceof ApiError && error.code === 'ERR_CANCELLED' ? 'info' : 'error',
    );
  };
  const transcribe = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    if (
      !window.confirm(
        '将「' +
          selected.filename +
          '」发往已配置的转写服务。成功后会替换该素材的原始字幕' +
          (dirty ? '及未保存的校对' : '') +
          '，不会自动改写 ChatCut 时间线。继续吗？',
      )
    )
      return;
    const requestId = 'asr-' + crypto.randomUUID();
    const finish = beginWrite(activeProjectId, selected.id, requestId);
    if (!finish) return;
    setSubtitleIssue('');
    setSavedNotice('');
    setTranscribing(requestId);
    try {
      const result = await unwrap(
        window.mediadesk.media.transcribe({ ...target(selected), requestId }),
      );
      if (
        result.asset?.id !== selected.id ||
        result.asset.projectId !== selected.projectId ||
        !result.cues?.length
      )
        throw new Error('未收到此素材的有效字幕，校对草稿已保留。');
      updateDraft(key);
      setAssets((previous) => previous.map((a) => (a.id === selected.id ? result.asset : a)));
      await refreshAssets();
      setTab('subtitle');
      toast.notify(
        `转写完成（${result.provider} / ${result.timingMode}）：${result.cues.length} 段字幕。`,
        'success',
      );
    } catch (error) {
      await subtitleError(error);
    } finally {
      setTranscribing(null);
      finish();
    }
  };

  const stopTranscribe = (assetId: string, requestId: string): void => {
    void unwrap(mediaRPC().abortTranscribe({ assetId, requestId }))
      .then((result) => {
        if (!result.aborted) toast.notify('此转写已结束或正在保存，请核对最新结果。', 'info');
      })
      .catch((error) => toast.notify(errorMessage(error), 'error'));
  };

  const saveSubtitles = async (): Promise<void> => {
    if (selected === null) {
      return;
    }
    if (conflict) return;
    const numeric = toCues(cues);
    if (numeric === null) {
      toast.notify('时间码格式应为 mm:ss.mmm，例如 00:01.200。', 'error');
      return;
    }
    if (numeric.length === 0) {
      toast.notify('至少需要一个字幕片段。', 'error');
      return;
    }
    const invalid = numeric.findIndex(
      (c, i) =>
        !c.text ||
        c.endMs <= c.startMs ||
        (selected.durationMs && c.endMs > selected.durationMs) ||
        (i > 0 && c.startMs < numeric[i - 1].startMs),
    );
    if (invalid !== -1) {
      toast.notify(
        '请检查第 ' + (invalid + 1) + ' 行：文字不能为空，时间须递增且不超出素材时长。',
        'error',
      );
      return;
    }
    const finish = beginWrite(activeProjectId);
    if (!finish) return;
    setSaving(true);
    try {
      const remote = (await unwrap(window.mediadesk.media.list(selected.projectId))).find(
        (a) => a.id === selected.id,
      );
      const original =
        originalDrafts.get(key)?.original ?? JSON.stringify(toDrafts(selected.asr ?? []));
      if (!remote || original !== JSON.stringify(toDrafts(remote.asr ?? []))) {
        await refreshAssets();
        throw new Error('原始字幕已在其他窗口更新，请对照新版后再保存。');
      }
      const saved = await unwrap(mediaRPC().saveSubtitles({ ...target(selected), cues: numeric }));
      if (saved.id !== selected.id || saved.projectId !== selected.projectId)
        throw new Error('保存返回了其他素材，校对稿已保留。');
      updateDraft(key);
      setAssets((previous) => previous.map((a) => (a.id === selected.id ? saved : a)));
      await refreshAssets();
      setSavedNotice('原始字幕已保存。已有剪辑请回到 ChatCut，点「重载字幕」更新。');
      toast.notify('已保存原始字幕。可单独导出 SRT。', 'success');
    } catch (error) {
      await subtitleError(error);
    } finally {
      setSaving(false);
      finish();
    }
  };

  const exportSrt = async (): Promise<void> => {
    if (!selected || dirty) return;
    const finish = beginWrite(activeProjectId);
    if (!finish) return;
    setSaving(true);
    setSavedNotice('');
    setSubtitleIssue('');
    setOriginalFile(null);
    try {
      const result = await unwrap(mediaRPC().exportSrt(target(selected)));
      if (
        result.assetId !== selected.id ||
        result.projectId !== activeProjectId ||
        !result.content ||
        !result.fileName.endsWith('.srt')
      )
        throw new Error('未收到当前素材的原始字幕。');
      setOriginalFile(result);
    } catch (error) {
      await subtitleError(error);
    } finally {
      setSaving(false);
      finish();
    }
  };

  const addCue = (): void => {
    const last = cues[cues.length - 1];
    const startMs = last === undefined ? 0 : (parseCueTime(last.endText) ?? 0);
    if (selected?.durationMs && startMs >= selected.durationMs) {
      toast.notify('已到素材末尾，可拆分上一句。', 'info');
      return;
    }
    setCues([
      ...cues,
      {
        startText: formatCueTime(startMs),
        endText: formatCueTime(Math.min(selected?.durationMs || Infinity, startMs + 2000)),
        text: '',
      },
    ]);
  };


  const mergeCue = (index: number) => {
    const next = mergeCueDraft(cues,index);
    if (next) setCues(next);
  };

  const splitCue = (index: number) => {
    const next = splitCueDraft(cues,index);
    if (next === 'short-time') toast.notify('片段太短，无法拆分。','error');
    else if (next === 'short-text') toast.notify('至少需要两个字才能拆分。','info');
    else if (next) setCues(next);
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
      await unwrap(mediaRPC().setCover({ assetId: asset.id }));
      setMarkedCover(asset.id);
      await refreshAssets();
      toast.notify('已设为项目封面。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const runPlan = () => {
    if (!selected?.asr?.length) {
      toast.notify('请先在「原始字幕」里转写并保存此素材。', 'info');
      return;
    }
    if (
      plan?.length &&
      !window.confirm('用当前素材的原始字幕重建计划草稿？已保存的计划在再次保存前不变。')
    )
      return;
    planLoaded.current = true;
    revisePlan(
      selected.asr.map((c, i) => ({
        ...c,
        assetId: selected.id,
        order: i + 1,
        included: true,
        reason: '原字幕顺序',
      })),
      selected.filename + ' · 按原始字幕编排',
    );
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
    revisePlan(next);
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
    const finish = beginWrite(activeProjectId);
    if (!finish) return null;
    setBusy('plan-save');
    try {
      const raw = await unwrap(mediaRPC().readPlan(activeProjectId));
      const latest = raw && ('plan' in raw ? raw.plan : raw);
      if (JSON.stringify(latest ?? null) !== planBase.current)
        throw new Error('已保存的计划被其他窗口更新。本次未覆盖，请核对后重新载入。');
      const saved = await unwrap(window.mediadesk.media.savePlan(activeProjectId, payload));
      planDrafts.delete(activeProjectId);
      guardDrafts();
      setPlanDirty(false);
      // Go serializes JSON object keys in sorted order; compare the next
      // write against the persisted representation rather than request order.
      planBase.current = JSON.stringify(saved);
      setPlan(saved.clips.map((clip) => ({ ...clip, included: true })));
      toast.notify('剪辑计划已保存。', 'success');
      return saved;
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      return null;
    } finally {
      setBusy(null);
      finish();
    }
  };

  const headerActions = (
    <MediaProjectToolbar model={{ projects, activeProjectId, preoccupied, setActiveProjectId, previousWrite, setImportOpen, setStatus, toast }} />
  );

  if (activeProject === null) {
    return (
      <MediaProjectPicker model={{ headerActions, setNewProjectOpen, projects, setActiveProjectId }} />
    );
  }

  const toolSummary =
    status === null
      ? '工具状态载入中'
      : !status.tools?.ffmpegPath
        ? '未检测到 FFmpeg，静音分析和成片渲染需要它'
        : !status.tools?.ffprobePath
          ? '未检测到 ffprobe，部分素材时长可能缺失'
          : undefined;

  return (
    <div data-testid="page-media" className="cc-page" data-media-tab={tab}>
      <PageHeader title="剪辑与素材" subtitle={toolSummary} actions={headerActions} />
      <div className="media-tabs cc-tabs" role="group" aria-label="剪辑与素材">
        {(
          [
            ['chatcut', 'ChatCut 转写剪辑'],
            ['subtitle', '原始字幕'],
            ['cover', '封面与配图'],
            ['edit', '剪辑计划'],
          ] as const
        ).map(([id, label]) => (
          <button
            type="button"
            key={id}
            data-testid={'media-' + id + '-tab'}
            className={'chip' + (tab === id ? ' is-on' : '')}
            aria-pressed={tab === id}
            disabled={preoccupied}
            onClick={() => setTab(id)}
          >
            {id === 'chatcut' && <Icon name="scissors" size={15} />}
            {label}
            {id === 'subtitle' && dirty ? ' · 未保存' : ''}
          </button>
        ))}
      </div>
      {loadError && (
        <div role="alert" className="cc-notice danger">
          {loadError}
          <Button size="sm" onClick={() => void refreshAssets()}>
            重试
          </Button>
        </div>
      )}
      {importNotice && !importOpen && (
        <div role="status" className="cc-notice">
          {importNotice}
          <Button size="sm" variant="ghost" onClick={() => setImportNotice('')}>
            知道了
          </Button>
        </div>
      )}
      <div
        className={'media-layout' + (tab === 'chatcut' || !assets.length ? ' cc-single' : '')}
        style={{ flex: 1, minHeight: 0 }}
      >
        {tab !== 'chatcut' && assets.length > 0 && (
          <>
            <MediaAssetSidebar model={{ assets, preoccupied, refreshAssets, selectedId, setSelectedId, KIND_ICONS, KIND_LABELS, formatClockTime, originalDrafts, activeProjectId }} />
          </>
        )}
        <div className="media-main">
          {previousWrite ? (
            <div role="status">
              <EmptyState
                icon="clock"
                title={
                  previousWrite.transcribingAsset ? '正在转写原始字幕…' : '正在保存上次的修改…'
                }
                description="完成后会自动载入最新内容。"
                action={
                  previousWrite.transcribingAsset && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        stopTranscribe(previousWrite.transcribingAsset!, previousWrite.requestId!)
                      }
                    >
                      停止转写
                    </Button>
                  )
                }
              />
            </div>
          ) : loading && assets.length === 0 ? (
            <EmptyState icon="clock" title="正在载入素材…" />
          ) : selected === null ? (
            <MediaStartPane model={{ setImportOpen }} />
          ) : tab === 'chatcut' ? (
            <ChatCutPanel
              projectId={activeProject.id}
              assets={assets}
              selectedId={selectedId}
              selectAsset={setSelectedId}
              editSubtitles={(id) => {
                setSelectedId(id);
                setTab('subtitle');
              }}
              importMedia={() => setImportOpen(true)}
              canRender={status ? !!status.tools?.ffmpegPath : null}
              onBusy={setCutBusy}
            />
          ) : (
            <MediaSelectedAssetEditor model={{ selected, KIND_LABELS, formatClockTime, transcribing, saving, busy, conflict, transcribe, stopTranscribe, setCover, tab, subtitleIssue, originalFile, dirty, OriginalDownload, draft, formatCueTime, updateDraft, key, toDrafts, versionOf, setCueState, cues, setSubtitleIssue, savedNotice, setTab, refreshAssets, addCue, saveSubtitles, exportSrt, setCues, mergeCue, splitCue, coverPrompt, setCoverPrompt, coverRatio, setCoverRatio, suggestCoverPrompt, generateCover, coverAsset, imageUrls, imageAssets, planReadError, setPlanFetch, planDirty, resetPlan, runPlan, plan, planSynopsis, assets, revisePlan, moveClip, savePlanAdjustments }} />
          )}
        </div>
      </div>

      {importOpen ? (
        <MediaImportDialog model={{ importing, setImportOpen, importMedia, importNotice, importPaths, setImportPaths }} />
      ) : null}
    </div>
  );
}
