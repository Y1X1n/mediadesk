import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  EditPlanDto,
  IpcResult,
  MediaAssetDto,
  MediaToolsStatusDto,
  ProjectDto,
  SubtitleCueDto,
} from '../shared/types';
import { STAGE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon, type IconName } from '../components/Icons';
import { ChatCutPanel } from '../components/media/ChatCutPanel';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage, unwrap } from '../lib/api';
import { parseMediaPaths } from '../components/media/original';

type MediaTab = 'subtitle' | 'cover' | 'edit' | 'chatcut';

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

// Go's bridge passes through the actual RPC arguments. These handlers take
// an object, unlike the legacy flat preload signatures in shared/types.
interface OriginalSrt {
  assetId: string;
  projectId: string;
  fileName: string;
  relPath: string;
  content: string;
}
interface SubtitleTarget {
  assetId: string;
  projectId: string;
  expectedVersion?: string;
}
interface MediaRPC {
  abortTranscribe(input: {
    assetId: string;
    requestId: string;
  }): Promise<IpcResult<{ aborted: boolean }>>;
  saveSubtitles(
    input: SubtitleTarget & {
      cues: SubtitleCueDto[];
    },
  ): Promise<IpcResult<MediaAssetDto>>;
  setCover(input: { assetId: string }): Promise<IpcResult<MediaAssetDto>>;
  exportSrt(input: SubtitleTarget): Promise<IpcResult<OriginalSrt>>;
  readPlan(id: string): Promise<IpcResult<{ plan: EditPlanDto } | EditPlanDto | null>>;
}
const mediaRPC = () => window.mediadesk.media as unknown as MediaRPC;
interface PlanDraft {
  clips: PlanClipDraft[];
  synopsis: string;
  base: string;
}
const planDrafts = new Map<string, PlanDraft>();
type OriginalDraft = { cues: CueDraft[]; original: string; version?: string };
const originalDrafts = new Map<string, OriginalDraft>();
const versionOf = (asset: MediaAssetDto) =>
  (asset as MediaAssetDto & { subtitleVersion?: string }).subtitleVersion;
function OriginalDownload({ result }: { result: OriginalSrt }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const local = URL.createObjectURL(
      new Blob([result.content], { type: 'application/x-subrip;charset=utf-8' }),
    );
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [result]);
  return (
    <div className="cc-notice" role="status">
      已生成原始字幕：{result.relPath}
      {url && (
        <a className="btn btn-secondary btn-sm" download={result.fileName} href={url}>
          下载原始 SRT
        </a>
      )}
    </div>
  );
}

// Saving can outlive this route. A new mount must read the persisted version
// *after* the original submit finishes, never expose its stale draft to edits.
// Keep independent projects usable and allow an in-flight ASR to be stopped.
type ProjectWrite = { done: Promise<void>; transcribingAsset?: string; requestId?: string };
const pendingWrites = new Map<string, ProjectWrite>();
function beginWrite(projectId: string | null, transcribingAsset?: string, requestId?: string) {
  if (!projectId || pendingWrites.has(projectId)) return;
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  pendingWrites.set(projectId, { done, transcribingAsset, requestId });
  guardDrafts();
  return () => {
    pendingWrites.delete(projectId);
    guardDrafts();
    finish();
  };
}
const warn = (event: BeforeUnloadEvent) => {
  if (originalDrafts.size || planDrafts.size || pendingWrites.size) event.preventDefault();
};
function updateDraft(key: string, value?: OriginalDraft) {
  if (value) originalDrafts.set(key, value);
  else originalDrafts.delete(key);
  guardDrafts();
}
function guardDrafts() {
  window.removeEventListener('beforeunload', warn);
  if (originalDrafts.size || planDrafts.size || pendingWrites.size)
    window.addEventListener('beforeunload', warn);
}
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
  return (
    (clamped >= 3600000 ? pad(Math.floor(clamped / 3600000)) + ':' : '') +
    `${pad(Math.floor(clamped / 60_000) % 60)}:${pad(
      Math.floor((clamped % 60_000) / 1000),
    )}.${pad(clamped % 1000, 3)}`
  );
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
  if (
    seconds >= 60 ||
    (match[1] !== undefined && minutes >= 60) ||
    !Number.isFinite(hours + minutes + seconds + millis)
  ) {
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
    if (chars.length < 2) {
      toast.notify('至少需要两个字才能拆分。', 'info');
      return;
    }
    const cut = Math.floor(chars.length / 2);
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
    <>
      {projects.length > 0 && (
        <select
          className="select cc-project"
          aria-label="剪辑项目"
          value={activeProjectId ?? ''}
          disabled={preoccupied}
          onChange={(e) => setActiveProjectId(e.target.value || null)}
        >
          <option value="">选择项目</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      )}
      <Button
        variant="primary"
        size="sm"
        data-testid="media-import"
        disabled={activeProjectId === null || preoccupied || !!previousWrite}
        onClick={() => setImportOpen(true)}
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
      <div data-testid="page-media" className="cc-page cc-project-picker">
        <PageHeader title="剪辑与素材" subtitle="选择一个项目开始" actions={headerActions} />
        <div className="page-canvas">
          <EmptyState
            icon="film"
            title="尚未选择项目"
            description="选择已有项目或新建项目，导入素材后就能在 ChatCut 按字幕剪辑。"
            action={
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                <Button variant="primary" onClick={() => setNewProjectOpen(true)}>
                  新建项目
                </Button>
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
            <div className="media-side">
              <div className="media-side-head">
                <span className="text-xs secondary">素材 {assets.length}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={preoccupied}
                  onClick={() => void refreshAssets()}
                >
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
                      disabled={preoccupied}
                      aria-pressed={asset.id === selectedId}
                      title={asset.filename}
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
                          {originalDrafts.has(activeProjectId + ':' + asset.id) ? ' · 有草稿' : ''}
                          {asset.kind === 'image' && asset.meta['isCover'] === true
                            ? ' · 封面'
                            : ''}
                        </span>
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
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
            <div className="cc-start">
              <div className="cc-start-art" aria-hidden="true">
                <div>
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <span>
                  <Icon name="scissors" size={32} />
                </span>
                <div className="cc-start-track">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
              <h2>从一段素材开始</h2>
              <p>先导入视频或音频。将声音转成文字，勾掉不需要的句子，再对照原片试播。</p>
              <Button variant="primary" onClick={() => setImportOpen(true)}>
                <Icon name="plus" size={15} />
                导入第一个素材
              </Button>
              <small>原文件不变 · 媒体复制到当前项目 · 单个文件不超过 2 GB</small>
            </div>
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
                      disabled={transcribing !== null || saving || !!busy || conflict}
                      onClick={() => void transcribe()}
                    >
                      {transcribing !== null ? '转写中…' : '语音转写'}
                    </Button>
                  ) : null}
                  {transcribing !== null ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => stopTranscribe(selected.id, transcribing)}
                    >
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

              <div className="media-tab-body">
                {tab === 'subtitle' && (selected.kind === 'video' || selected.kind === 'audio') ? (
                  <fieldset
                    className="subtitle-editor"
                    data-testid="subtitle-editor"
                    disabled={transcribing !== null || saving}
                  >
                    {subtitleIssue && !conflict && (
                      <div role="status" className="cc-notice">
                        {subtitleIssue}
                      </div>
                    )}
                    {originalFile?.assetId === selected.id && !dirty && (
                      <OriginalDownload key={originalFile.fileName} result={originalFile} />
                    )}
                    {conflict && draft && (
                      <div
                        role="alert"
                        className="cc-notice danger"
                        data-testid="subtitle-conflict"
                      >
                        原始字幕已有新版，下方仍是你的校对稿。核对后再选择，不会自动覆盖。
                        <details style={{ width: '100%', overflowWrap: 'anywhere' }}>
                          <summary>查看已保存的新版（{selected.asr?.length ?? 0} 段）</summary>
                          <div
                            style={{ maxHeight: '10rem', overflow: 'auto', whiteSpace: 'pre-wrap' }}
                          >
                            {(selected.asr ?? [])
                              .map(
                                (c) =>
                                  formatCueTime(c.startMs) +
                                  ' → ' +
                                  formatCueTime(c.endMs) +
                                  '  ' +
                                  c.text,
                              )
                              .join('\n')}
                          </div>
                        </details>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            if (
                              !window.confirm(
                                '保留你的校对稿？下一次点击保存字幕才会替换已核对的新版。',
                              )
                            )
                              return;
                            updateDraft(key, {
                              ...draft,
                              original: JSON.stringify(toDrafts(selected.asr ?? [])),
                              version: versionOf(selected),
                            });
                            setCueState([...cues]);
                            setSubtitleIssue('已保留当前校对稿，点击「保存字幕」后才会替换新版。');
                          }}
                        >
                          保留我的校对稿
                        </Button>
                      </div>
                    )}
                    {savedNotice && (
                      <div className="cc-notice" role="status">
                        {savedNotice}
                        <Button size="sm" onClick={() => setTab('chatcut')}>
                          回到 ChatCut
                        </Button>
                      </div>
                    )}
                    {dirty && (
                      <div className="cc-notice" role="status">
                        未保存的原始字幕仅存在当前窗口。
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (window.confirm('放弃此素材的原始字幕修改并重新载入？')) {
                              updateDraft(key);
                              setSubtitleIssue('');
                              setCueState(toDrafts(selected.asr ?? []));
                              void refreshAssets();
                            }
                          }}
                        >
                          放弃修改
                        </Button>
                      </div>
                    )}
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
                          disabled={conflict}
                          onClick={() => void saveSubtitles()}
                        >
                          保存字幕
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="subtitle-export"
                          disabled={dirty || !cues.length}
                          onClick={() => void exportSrt()}
                        >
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
                                  aria-label={'第 ' + (index + 1) + ' 行开始时间'}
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
                                  aria-label={'第 ' + (index + 1) + ' 行结束时间'}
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
                                  aria-label={'第 ' + (index + 1) + ' 行原始字幕'}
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
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={index === cues.length - 1}
                                    onClick={() => mergeCue(index)}
                                  >
                                    合并
                                  </Button>
                                  <Button variant="ghost" size="sm" onClick={() => splitCue(index)}>
                                    拆分
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      if (
                                        !window.confirm(
                                          '删除第 ' +
                                            (index + 1) +
                                            ' 行原始字幕？保存前可放弃全部修改。',
                                        )
                                      )
                                        return;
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
                      原始字幕按素材保存，和 ChatCut 剪后字幕分开。导出到项目 media
                      目录，遇到同名文件自动编号，不覆盖原件。
                    </div>
                  </fieldset>
                ) : tab === 'subtitle' ? (
                  <EmptyState
                    icon="film"
                    title="请选择可转写的视频或音频"
                    description={
                      selected.kind === 'subtitle'
                        ? '导入的字幕文件仅作为素材保留，不会自动替换音视频原稿。'
                        : '图片可切换到「封面与配图」查看。'
                    }
                  />
                ) : null}

                {tab === 'cover' ? (
                  <div className="cover-panel" data-testid="cover-panel">
                    <div className="cover-form">
                      <div className="field">
                        <label className="field-label">画面提示词</label>
                        <textarea
                          className="textarea"
                          rows={3}
                          aria-label="画面提示词"
                          value={coverPrompt}
                          placeholder="如：冬日傍晚的火锅店门口，暖色灯光，老板在第一人称视角讲述"
                          onChange={(event) => setCoverPrompt(event.target.value)}
                        />
                      </div>
                      <div className="row">
                        <select
                          className="select"
                          style={{ width: 140 }}
                          aria-label="封面比例"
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
                  <fieldset
                    className="edit-panel"
                    data-testid="edit-panel"
                    disabled={!!busy || transcribing !== null}
                  >
                    {planReadError && (
                      <div role="alert" className="cc-notice danger">
                        {planReadError}{' '}
                        <Button size="sm" onClick={() => setPlanFetch((x) => x + 1)}>
                          重试读取
                        </Button>
                      </div>
                    )}
                    {planDirty && (
                      <div className="cc-notice" role="status">
                        剪辑调整仅在本窗口保留，请及时保存。
                        <Button size="sm" variant="ghost" disabled={!!busy} onClick={resetPlan}>
                          放弃调整
                        </Button>
                      </div>
                    )}
                    <div className="row">
                      <Button
                        variant="primary"
                        size="sm"
                        data-testid="edit-plan"
                        disabled={!!busy || !!planReadError || !selected.asr?.length || dirty}
                        onClick={runPlan}
                      >
                        按原始字幕编排
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setTab('subtitle')}>
                        查看原始字幕
                      </Button>
                    </div>
                    <p className="text-xs muted">
                      在本地筛选和调整片段顺序，保存为 edit_plan.json。计划与 ChatCut
                      时间线相互独立，不会直接改变成片。
                    </p>
                    {plan === null ? (
                      <EmptyState
                        icon="film"
                        title="还没有剪辑计划"
                        description="选择有原始字幕的素材，即可编排片段。当前 Go 版不支持 AI 自动重排。"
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
                                      aria-label={'保留片段 ' + (index + 1)}
                                      checked={clip.included}
                                      onChange={(event) => {
                                        const next = [...plan];
                                        next[index] = {
                                          ...clip,
                                          included: event.target.checked,
                                        };
                                        revisePlan(next);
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
                                        aria-label={'上移片段 ' + (index + 1)}
                                        disabled={index === 0}
                                        onClick={() => moveClip(index, -1)}
                                      >
                                        ↑
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-label={'下移片段 ' + (index + 1)}
                                        disabled={index === plan.length - 1}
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
                          disabled={!planDirty || !!busy}
                          onClick={() => void savePlanAdjustments()}
                        >
                          保存剪辑调整
                        </Button>
                      </div>
                    )}
                  </fieldset>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>

      {importOpen ? (
        <Modal
          title="导入媒体"
          testId="media-import-modal"
          onClose={() => {
            if (!importing) {
              setImportOpen(false);
            }
          }}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={importing}
                onClick={() => setImportOpen(false)}
              >
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="media-import-confirm"
                disabled={importing}
                onClick={() => void importMedia()}
              >
                {importing ? '导入中…' : '导入'}
              </Button>
            </>
          }
        >
          <div className="field">
            {importNotice && (
              <div role="status" className="cc-notice">
                {importNotice}
              </div>
            )}
            <label className="field-label">素材绝对路径</label>
            <textarea
              className="textarea"
              rows={4}
              aria-label="素材绝对路径"
              data-testid="media-import-paths"
              value={importPaths}
              placeholder={
                'C:\\Users\\you\\Videos\\clip.mp4\n/Users/you/Movies/clip.mov\n多个文件用换行或分号分隔，路径含分号时请用双引号包住'
              }
              onChange={(event) => setImportPaths(event.target.value)}
            />
            <div className="field-hint">
              在资源管理器选择文件，按 Ctrl+Shift+C
              复制路径，再粘贴到这里。每行一个文件，可带引号；单个文件不超过 2 GB。
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
