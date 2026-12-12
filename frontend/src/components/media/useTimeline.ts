import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditTimelineDto, RenderJobDto, TimelineViewDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { useToast } from '../ui/Toast';

type Timeline = EditTimelineDto;
type Document = TimelineViewDto;
type Draft = { base: Timeline; edited: Timeline };

// Stay in the current window. No raw transcript or media path is written to web storage.
const drafts = new Map<string, Draft>();
type Trail = { current: Timeline; history: Timeline[]; future: Timeline[] };
type Move = 'edit' | 'undo' | 'redo';
// Bound memory to the last three projects in this window. A reload, an
// explicit discard, or a change from another window invalidates the trail.
const trails = new Map<string, Trail>();
const pending = new Map<string, Promise<void>>();
const protect = (event: BeforeUnloadEvent) => {
  if (drafts.size || pending.size) event.preventDefault();
};
function guard() {
  window.removeEventListener('beforeunload', protect);
  if (drafts.size || pending.size) window.addEventListener('beforeunload', protect);
}

export function formatClock(value: number) {
  const ms = Math.round(Math.max(0, value || 0));
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return (
    pad(Math.floor(ms / 60000)) + ':' + pad(Math.floor(ms / 1000) % 60) + '.' + pad(ms % 1000, 3)
  );
}

export function mediaFileUrl(projectId: string, path: string) {
  return (
    '/project-media/' +
    [projectId, ...path.replaceAll('\\', '/').split('/')].map(encodeURIComponent).join('/')
  );
}

export function running(job: RenderJobDto | null) {
  return !!job && ['running', 'queued', 'cancelling'].includes(job.status);
}

// Rendering only touches stats, revision and updatedAt. Don't mistake that for
// a concurrent edit, but never re-use a stale revision number when saving.
function sameContents(a: Timeline, b: Timeline) {
  const body = ({ revision, updatedAt, stats, ...rest }: Timeline) => JSON.stringify(rest);
  return body(a) === body(b);
}

export function useTimeline(projectId: string) {
  const [view, setView] = useState<Document | null>(null);
  const [edited, setEdited] = useState<Timeline | null>(null);
  const [history, setHistory] = useState<Timeline[]>([]);
  const [future, setFuture] = useState<Timeline[]>([]);
  const [job, setJob] = useState<RenderJobDto | null>(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 2600);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const [pollError, setPollError] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState('载入时间线');
  const [srt, setSrt] = useState<{ relPath: string; fileName: string } | null>(null);
  const seq = useRef(0);
  const toast = useToast();
  const timeline = edited ?? view?.timeline;
  const api = window.mediadesk.timeline;
  const locked = !!busy || running(job);
  const busyRef = useRef(false);

  const load = useCallback(
    async (discard = false) => {
      const id = ++seq.current;
      setBusy('载入时间线');
      setError('');
      try {
        await pending.get(projectId);
        if (id !== seq.current) return;
        const [current, latest] = await Promise.all([
          unwrap(window.mediadesk.timeline.get(projectId)),
          unwrap(window.mediadesk.timeline.renderStatus({ projectId })).catch(() => null),
        ]);
        if (id !== seq.current || current.timeline.projectId !== projectId) return;
        if (discard) {
          drafts.delete(projectId);
          guard();
        }
        const draft = drafts.get(projectId);
        setView(current);
        setJob(latest);
        setEdited(draft?.edited ?? null);
        setConflict(!!draft && !sameContents(draft.base, current.timeline));
        const trail = trails.get(projectId);
        if (!discard && trail && sameContents(trail.current, current.timeline)) {
          setHistory(trail.history);
          setFuture(trail.future);
        } else {
          trails.delete(projectId);
          setHistory([]);
          setFuture([]);
        }
        setSrt(null);
      } catch (reason) {
        if (id === seq.current) setError(errorMessage(reason));
      } finally {
        if (id === seq.current) setBusy('');
      }
    },
    [projectId],
  );

  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const jobId = running(job) ? job?.id : undefined;
  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: number;
    const check = async () => {
      try {
        const result = await unwrap(window.mediadesk.timeline.renderStatus({ jobId }));
        if (!active || !result || result.projectId !== projectId || result.id !== jobId) return;
        setJob(result);
        setPollError(false);
        if (!running(result)) return;
      } catch {
        if (active) setPollError(true);
      }
      if (active) timer = window.setTimeout(check, 800);
    };
    timer = window.setTimeout(check, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [projectId, jobId]);

  const change = (patch: Partial<Timeline>) => {
    if (!timeline || !view || locked || conflict || busyRef.current) return;
    const updated = { ...timeline, ...patch };
    const changed = !sameContents(updated, view.timeline);
    if (changed) drafts.set(projectId, { base: view.timeline, edited: updated });
    else drafts.delete(projectId);
    guard();
    setEdited(changed ? updated : null);
    if (feedback) setFeedback('');
  };

  const accept = (doc: Document, before: Timeline, move: Move = 'edit') => {
    // Update synchronously: a pending save can finish after navigation, and
    // a single command can persist a draft before writing the edit itself.
    const trail = trails.get(projectId);
    const prior = trail && sameContents(trail.current, before) ? trail : null;
    const past = prior?.history ?? [];
    const next = prior?.future ?? [];
    const updated: Trail = {
      current: doc.timeline,
      history: move === 'undo' ? past.slice(0, -1) : [...past.slice(-19), before],
      future: move === 'undo' ? [...next, before] : move === 'redo' ? next.slice(0, -1) : [],
    };
    trails.delete(projectId);
    trails.set(projectId, updated);
    if (trails.size > 3) trails.delete(trails.keys().next().value!);
    setHistory(updated.history);
    setFuture(updated.future);
    drafts.delete(projectId);
    guard();
    setView(doc);
    setEdited(null);
    setSrt(null);
    setConflict(false);
  };

  // A project lock covers the initial save as well as the operation. A
  // subsequent mount waits for it before loading, including after quick navigation.
  const run = (title: string, operation: (baseline: Timeline) => Promise<void>) => {
    if (locked || conflict || busyRef.current || !timeline || !view || pending.has(projectId))
      return;
    busyRef.current = true;
    setBusy(title);
    setError('');
    setFeedback('');
    const action = (async () => {
      try {
        const latest = await unwrap(api.get(projectId));
        if (
          latest.timeline.projectId !== projectId ||
          !sameContents(latest.timeline, view.timeline)
        ) {
          setConflict(true);
          throw new Error(
            '时间线已在别处更新。本次没有覆盖它，请先复制需要保留的内容，再重新载入。',
          );
        }
        await operation(latest.timeline);
      } catch (reason) {
        setError(errorMessage(reason));
        toast.notify(errorMessage(reason), 'error');
      } finally {
        busyRef.current = false;
        pending.delete(projectId);
        guard();
        setBusy('');
      }
    })();
    pending.set(projectId, action);
    guard();
  };

  const save = async (next: Timeline, current: Timeline, move: Move = 'edit') => {
    const doc = await unwrap(
      api.save({
        projectId,
        timeline: {
          ...next,
          revision: current.revision,
          updatedAt: current.updatedAt,
          stats: { ...next.stats, lastRenderedAt: current.stats.lastRenderedAt },
        },
        rebuild: false,
      }),
    );
    accept(doc, current, move);
    return doc.timeline;
  };

  const flush = async (current: Timeline) => {
    if (!edited) return current;
    return save(edited, current);
  };

  const apply = (title: string, action: (current: Timeline) => Promise<Document>) =>
    run(title, async (base) => {
      const current = await flush(base);
      const next = await action(current);
      accept(next, current);
      setFeedback('已' + title + ' · 可撤销');
    });

  const undo = () => {
    if (edited) {
      if (!window.confirm('放弃本次未保存的字幕和设置，恢复上一次保存的状态？')) return;
      drafts.delete(projectId);
      guard();
      setEdited(null);
      return;
    }
    const prev = history.at(-1);
    if (!prev) return;
    run('撤销', async (base) => {
      await save(prev, base, 'undo');
    });
  };
  const redo = () => {
    const next = future.at(-1);
    if (!next || edited) return;
    run('重做', async (base) => {
      await save(next, base, 'redo');
    });
  };
  const reload = () => {
    if (locked || busyRef.current) return;
    if (
      (edited || history.length || future.length) &&
      !window.confirm('重新载入将清空当前撤销记录和未保存的字幕、样式。继续吗？')
    )
      return;
    void load(true);
  };
  const saveDraft = () =>
    run('保存', async (base) => {
      await flush(base);
      setFeedback('已保存到时间线');
    });
  const exportSrt = () =>
    run('导出字幕', async (base) => {
      const current = await flush(base);
      const result = await unwrap(
        api.exportSrt({ projectId, expectedRevision: current.revision }),
      );
      setSrt(result);
      setFeedback('字幕已导出');
    });
  const render = (outputName: string) =>
    run('准备渲染', async (base) => {
      const current = await flush(base);
      const created = await unwrap(
        api.render({
          projectId,
          options: {
            ...current.render,
            expectedRevision: current.revision,
            outputName: outputName.trim().replace(/\.mp4$/i, '') || 'chatcut',
          },
        }),
      );
      setPollError(false);
      setJob(created);
    });
  const cancel = async () => {
    if (!job || busy || !running(job) || job.status === 'cancelling' || busyRef.current) return;
    busyRef.current = true;
    setBusy('请求取消');
    try {
      const { cancelled } = await unwrap(api.cancelRender({ jobId: job.id }));
      if (cancelled)
        setJob((prev) =>
          prev && prev.id === job.id && running(prev) ? { ...prev, status: 'cancelling' } : prev,
        );
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      busyRef.current = false;
      setBusy('');
    }
  };
  return {
    view,
    timeline,
    change,
    apply,
    reload,
    undo,
    redo,
    saveDraft,
    exportSrt,
    render,
    cancel,
    job,
    srt,
    busy,
    locked,
    error,
    feedback,
    pollError,
    conflict,
    dirty: !!edited,
    canUndo: !!edited || history.length > 0,
    canRedo: !edited && future.length > 0,
  };
}
