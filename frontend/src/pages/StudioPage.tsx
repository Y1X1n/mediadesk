import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { ScriptReviewPanel } from '../components/ScriptReviewPanel';
import { TeleprompterModal } from '../components/TeleprompterModal';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage, unwrap } from '../lib/api';
import {
  beginScriptWrite,
  finishSave,
  pendingScriptWrite,
  recoverScript,
  rememberScript,
  sameScript,
} from '../lib/scriptDraft';
import type { DeaiScanDto, ScriptVersionDto } from '../shared/types';
import { ORIGIN_LABELS, STAGE_LABELS, formatClock, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { CompositionDialog } from '../features/drafts/CompositionDialog';
import type { WritingBrief, WritingKind } from '../shared/composition';
import type { PrepDocsView, VersionPreview } from '../features/drafts/manuscriptModels';
import { ManuscriptProjectPicker } from '../features/drafts/ManuscriptProjectPicker';
import { ManuscriptReviewDialog } from '../features/drafts/ManuscriptReviewDialog';
import { ManuscriptToolbar } from '../features/drafts/ManuscriptToolbar';
import { ManuscriptVersionPreview } from '../features/drafts/ManuscriptVersionPreview';
import { ManuscriptWorkArea } from '../features/drafts/ManuscriptWorkArea';
import { ShootingPreparationDialog } from '../features/drafts/ShootingPreparationDialog';
import { ShotListTable } from '../features/drafts/ShotListTable';

export function StudioPage(): ReactNode {
  const { activeProjectId, activeAccountId, info } = useApp();
  return <StudioEditor key={JSON.stringify([info?.engine.workspaceRoot, activeAccountId, activeProjectId])} />;
}

function StudioEditor(): ReactNode {
  const {
    activeProjectId: selectedId,
    handoff, setHandoff,
    scriptDrafts,
    setNewProjectOpen,
    visibleProjects: projects,
    scriptRevision,
    setPage,
    openStudio,
    refreshProjects,
    markScriptChanged,
  } = useApp();
  const activeProject = projects.find((p) => p.id === selectedId) ?? null;
  const activeProjectId = activeProject?.id ?? null;
  const toast = useToast();

  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [manual, setManual] = useState(false);
  const [assisted, setAssisted] = useState(false);
  const [previousDrafts, setPreviousDrafts] = useState<string[]>([]);
  const [findVersion, setFindVersion] = useState('');
  const pendingSave = useRef(false);
  const applyingRef = useRef(false);
  const previewSequence = useRef(0);
  const versionsSequence = useRef(0);
  const [applying, setApplying] = useState(false);
  const [backupReady, setBackupReady] = useState(false);
  const conflictBase = useRef<string | null>(null);
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [versions, setVersions] = useState<ScriptVersionDto[]>([]);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [externalNotice, setExternalNotice] = useState(false);
  const [preview, setPreview] = useState<VersionPreview | null>(null);
  const [review, setReview] = useState(false);

  const [selection,setSelection]=useState<{start:number;end:number;text:string}>();
  const [composition, setComposition] = useState<WritingKind | null>(null);

  const [deaiOpen, setDeaiOpen] = useState(false);
  const [deaiScan, setDeaiScan] = useState<DeaiScanDto | null>(null);
  const [deaiBusy, setDeaiBusy] = useState(false);
  const [deaiResult, setDeaiResult] = useState<{
    version: ScriptVersionDto;
    text: string;
    scan: DeaiScanDto;
  } | null>(null);

  const [prepOpen, setPrepOpen] = useState(false);
  const [prepDocs, setPrepDocs] = useState<PrepDocsView | null>(null);
  const [prepTab, setPrepTab] = useState<'teleprompter' | 'shotList'>('teleprompter');
  const [prepBusy, setPrepBusy] = useState(false);
  const [prompterMode, setPrompterMode] = useState(false);
  const prepSequence = useRef(0);

  const seqRef = useRef(0);
  const projectRef = useRef<string | null>(null);
  const contentRef = useRef('');
  const savedContentRef = useRef('');
  const updatedAtRef = useRef<string | null>(null);
  const revisionRef = useRef<string | undefined>(undefined);
  const conflictRevision = useRef<string | undefined>(undefined);
  contentRef.current = content;
  savedContentRef.current = savedContent;
  updatedAtRef.current = updatedAt;

  const loadProject = useCallback(
    async (projectId: string, checkDirty: boolean) => {
      if (checkDirty && contentRef.current !== savedContentRef.current) {
        setExternalNotice(true);
        return;
      }
      const seq = ++seqRef.current;
      const versionsRequest = ++versionsSequence.current;
      previewSequence.current++;
      setLoading(true);
      setReadFailed(false);
      try {
        const pending = pendingScriptWrite(scriptDrafts.current, projectId);
        if (pending) await pending;
        if (seq !== seqRef.current) return;
        const [script, versionList] = await Promise.all([
          unwrap(window.mediadesk.script.read(projectId)),
          unwrap(window.mediadesk.script.versions(projectId)),
        ]);
        if (seq !== seqRef.current) {
          return;
        }
        const draft = recoverScript(scriptDrafts.current.get(projectId), script);
        setLoadedId(projectId);
        setContent(draft.content);
        setManual(draft.manual);
        setAssisted(!!draft.assisted);
        setPreviousDrafts(draft.previous);
        setReadFailed(false);
        revisionRef.current = script.revision;
        conflictRevision.current = undefined;
        setSavedContent(script.content);
        setUpdatedAt(script.updatedAt);
        if (versionsRequest === versionsSequence.current) setVersions(versionList);
        setConflict(null);
        setExternalNotice(false);
      } catch (error) {
        if (seq === seqRef.current) {
          setReadFailed(true);
          toast.notify(errorMessage(error), 'error');
        }
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [toast, scriptDrafts],
  );

  useEffect(() => {
    if (!loadedId || loadedId !== activeProjectId || loading || readFailed) return;
    const backedUp = rememberScript(
      scriptDrafts.current,
      loadedId,
      content,
      savedContent,
      updatedAt,
      previousDrafts,
      manual,
      assisted,
    );
    setBackupReady(backedUp);
  }, [
    loadedId,
    activeProjectId,
    scriptDrafts,
    loading,
    readFailed,
    content,
    savedContent,
    updatedAt,
    previousDrafts,
    manual,
    assisted,
  ]);
  useEffect(
    () => () => {
      seqRef.current++;
      previewSequence.current++;
      prepSequence.current++;
      projectRef.current = null;
    },
    [],
  );
  useEffect(() => {
    if (activeProjectId === null) {
      projectRef.current = null;
      setLoadedId(null);
      setPreviousDrafts([]);
      setContent('');
      setSavedContent('');
      setUpdatedAt(null);
      setVersions([]);
      return;
    }
    const projectChanged = projectRef.current !== activeProjectId;
    if (projectChanged) {
      setComposition(null);
      setVersions([]);
      setFindVersion('');
      setPreview(null);
      setPreviousDrafts([]);
      setContent('');
      setSavedContent('');
      setLoadedId(null);
    }
    projectRef.current = activeProjectId;
    void loadProject(activeProjectId, !projectChanged);
    // scriptRevision 变化时，若本地有未保存修改则只提示，不覆盖编辑内容。
  }, [activeProjectId, scriptRevision, loadProject]);

  const refreshVersions = useCallback(
    async (projectId: string): Promise<void> => {
      const request = ++versionsSequence.current;
      try {
        const versionList = await unwrap(window.mediadesk.script.versions(projectId));
        if (projectRef.current === projectId && request === versionsSequence.current)
          setVersions(versionList);
      } catch (error) {
        if (projectRef.current === projectId && request === versionsSequence.current)
          toast.notify(errorMessage(error), 'error');
      }
    },
    [toast],
  );

  const ready = Boolean(
    activeProjectId && activeProjectId === loadedId && !loading && !readFailed && !applying,
  );
  const saveContent = useCallback(
    async (
      next: string,
      expected: string | null,
      force = false,
      overwrite = false,
    ): Promise<boolean> => {
      if (!activeProjectId || !ready || pendingSave.current) return false;
      const id = activeProjectId;
      const done = beginScriptWrite(scriptDrafts.current, id);
      if (!done) return false;
      pendingSave.current = true;
      setSaving(true);
      try {
        const disk = await unwrap(window.mediadesk.script.read(id));
        if (projectRef.current !== id) return false;
        const base = overwrite ? conflictBase.current : savedContentRef.current;
        const revision = overwrite ? conflictRevision.current : revisionRef.current;
        if (base === null || !sameScript(disk, base, expected) || (revision && disk.revision !== revision)) {
          conflictBase.current = disk.content;
          conflictRevision.current = disk.revision;
          setConflict(disk.updatedAt ?? '');
          setExternalNotice(false);
          return false;
        }
        const result = await unwrap(
          window.mediadesk.script.save({
            projectId: id,
            content: next,
            expectedUpdatedAt: disk.updatedAt,
            expectedContent: disk.content,
            expectedRevision: revision,
            ...(overwrite || (manual && !!disk.content) ? { preserveBefore: true } : {}),
            origin: assisted && next !== disk.content ? 'ai' : 'human',
            label: assisted && next !== disk.content ? 'AI 辅助稿' : '人工保存',
            ...(force ? { forceSnapshot: true } : {}),
          }),
        );
        if (!result.saved) {
          if (projectRef.current === id) {
            setConflict(result.conflict?.currentUpdatedAt ?? '');
            conflictBase.current = null;
          }
          return false;
        }
        finishSave(scriptDrafts.current, id, next, result.updatedAt, savedContentRef.current);
        done(); // Only the on-disk write needs serialization, not the subsequent UI refresh.
        if (projectRef.current !== id) return false;
        setSavedContent(next);
        setUpdatedAt(result.updatedAt);
        setConflict(null);
        savedContentRef.current = next;
        updatedAtRef.current = result.updatedAt;
        revisionRef.current = result.revision;
        conflictRevision.current = undefined;
        setExternalNotice(false);
        setManual(false);
        setAssisted(false);
        await Promise.all([refreshVersions(id), refreshProjects()]);
        return true;
      } catch (error) {
        // A failed auto-save stays recoverable, but never retry in a tight loop.
        if (projectRef.current === id) {
          setManual(true);
          if (error instanceof ApiError && error.code === 'ERR_CONFLICT') setExternalNotice(true);
          toast.notify(errorMessage(error), 'error');
        }
        return false;
      } finally {
        done();
        pendingSave.current = false;
        setSaving(false);
      }
    },
    [activeProjectId, ready, scriptDrafts, refreshVersions, refreshProjects, toast, manual, assisted],
  );

  useEffect(() => {
    if (
      !ready ||
      saving ||
      externalNotice ||
      manual ||
      content === savedContent ||
      conflict !== null
    )
      return;
    const timer = window.setTimeout(() => {
      void saveContent(content, updatedAtRef.current);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [ready, saving, manual, externalNotice, content, savedContent, conflict, saveContent]);

  const ensureSaved = async (): Promise<boolean> => {
    if (!activeProjectId || !ready || saving || conflict !== null || externalNotice) {
      toast.notify('请先处理主稿的保存状态。', 'info');
      return false;
    }
    if (contentRef.current !== savedContentRef.current) {
      if (manual) {
        toast.notify('请先保存编辑器里的修改，再继续。', 'info');
        return false;
      }
      return saveContent(contentRef.current, updatedAtRef.current, true);
    }
    try {
      const disk = await unwrap(window.mediadesk.script.read(activeProjectId));
      if (projectRef.current !== activeProjectId) return false;
      if (!sameScript(disk, savedContentRef.current, updatedAtRef.current) || (revisionRef.current && disk.revision !== revisionRef.current)) {
        setExternalNotice(true);
        toast.notify('主稿已在外部更新，请先重新加载。', 'error');
        return false;
      }
      return true;
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      return false;
    }
  };

  useEffect(() => {
    if (!activeProjectId || !ready || saving || conflict !== null || externalNotice) return;
    let alive = true;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const disk = await unwrap(window.mediadesk.script.read(activeProjectId));
          if (!alive || projectRef.current !== activeProjectId || pendingSave.current) return;
          if (!sameScript(disk, savedContentRef.current, updatedAtRef.current) || (revisionRef.current && disk.revision !== revisionRef.current)) {
            if (contentRef.current === savedContentRef.current)
              await loadProject(activeProjectId, false);
            else setExternalNotice(true);
          }
        } catch {
          /* Allow a transient disk error to recover on the next refresh. */
        }
      })();
    }, 20000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [activeProjectId, ready, saving, conflict, externalNotice, loadProject]);

  const openFolder = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    try {
      await unwrap(window.mediadesk.projects.openFolder(activeProjectId));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const openVersion = async (version: ScriptVersionDto): Promise<void> => {
    if (!activeProjectId || applyingRef.current) return;
    const request = ++previewSequence.current;
    const source = contentRef.current;
    const revision = revisionRef.current;
    try {
      const result = await unwrap(
        window.mediadesk.script.readVersion(activeProjectId, version.relPath),
      );
      if (
        request !== previewSequence.current ||
        projectRef.current !== activeProjectId ||
        (source !== contentRef.current || revision !== revisionRef.current)
      ) return;
      setPreview({
        revision,
        relPath: version.relPath,
        label: version.label,
        content: typeof result === 'string' ? result : result.content,
        source,
        updatedAt: updatedAtRef.current,
      });
    } catch (error) {
      if (request === previewSequence.current) toast.notify(errorMessage(error), 'error');
    }
  };

  const applyVersionRelPath = async (
    relPath: string,
    label: string,
    target: string,
  ): Promise<boolean> => {
    if (!activeProjectId || applyingRef.current) return false;
    const source = contentRef.current;
    if (preview && (preview.source !== source || preview.updatedAt !== updatedAtRef.current || preview.revision !== revisionRef.current)) {
      setPreview(null);
      toast.notify('主稿已更新，请重新预览后再恢复。', 'error');
      return false;
    }
    applyingRef.current = true;
    setApplying(true);
    let done: (() => void) | null = null;
    try {
      if (!(await ensureSaved()) || projectRef.current !== activeProjectId) return false;
      if (source !== contentRef.current || source !== savedContentRef.current) return false;
      done = beginScriptWrite(scriptDrafts.current, activeProjectId);
      if (!done) return false;
      const result = await unwrap(
        window.mediadesk.script.applyVersion(activeProjectId, relPath, source, {
          content: target,
          updatedAt: updatedAtRef.current,
          revision: revisionRef.current,
        }),
      );
      done();
      if (projectRef.current !== activeProjectId) return false;
      if (!result.saved) {
        setExternalNotice(true);
        toast.notify('主稿已更新，未应用历史版本。', 'error');
        return false;
      }
      await loadProject(activeProjectId, false);
      await refreshProjects();
      markScriptChanged();
      toast.notify(`已应用「${label}」到主稿。`, 'success');
      return true;
    } catch (error) {
      done?.(); // Re-reading a conflict must not wait on our own pending write.
      if (projectRef.current === activeProjectId) {
        if (error instanceof ApiError && error.code === 'ERR_CONFLICT') {
          setPreview(null);
          setExternalNotice(true);
        }
        toast.notify(errorMessage(error), 'error');
      }
      return false;
    } finally {
      done?.();
      applyingRef.current = false;
      setApplying(false);
    }
  };

  const applyPreview = async (): Promise<void> => {
    if (!preview) return;
    const applied = await applyVersionRelPath(preview.relPath, preview.label, preview.content);
    if (applied) setPreview(null);
  };

  const startWriting = async (kind?: WritingKind, range?: typeof selection): Promise<void> => {
    if (!activeProjectId || !(await ensureSaved()) || projectRef.current !== activeProjectId) return;
    if (range && savedContentRef.current.slice(range.start,range.end)!==range.text) {
      toast.notify('选中文字已变化，请重新选择。','error');
      return;
    }
    setSelection(range);
    setComposition(kind ?? (savedContentRef.current.trim() ? 'variants' : 'draft'));
  };

  const useCandidate = (text: string, brief: WritingBrief) => {
    if (projectRef.current !== activeProjectId || !ready || externalNotice || conflict !== null ||
      pendingSave.current || contentRef.current !== savedContentRef.current || revisionRef.current !== brief.scriptRevision)
      throw new Error('主稿已发生变化，请重新打开写稿页。');
    if (text === contentRef.current) throw new Error('候选与主稿相同，稿件未改变。');
    setAssisted(true);
    setManual(true);
    setContent(text);
    setComposition(null);
    toast.notify('已放入编辑器。核对内容后点击「保存版本」。', 'success');
  };

  const openDeai = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setDeaiOpen(true);
    setDeaiResult(null);
    setDeaiScan(null);
    setDeaiBusy(true);
    try {
      const scan = await unwrap(
        window.mediadesk.writing.deaiScan(activeProjectId, contentRef.current),
      );
      setDeaiScan(scan);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setDeaiBusy(false);
    }
  };

  const runDeaiRewrite = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setDeaiBusy(true);
    try {
      const result = await unwrap(
        window.mediadesk.writing.deaiRewrite(activeProjectId, contentRef.current),
      );
      setDeaiResult(result);
      await refreshVersions(activeProjectId);
      toast.notify(`改写完成，已保存版本「${result.version.label}」。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setDeaiBusy(false);
    }
  };

  const closePrep = () => {
    prepSequence.current++;
    setPrompterMode(false);
    setPrepOpen(false);
  };

  // A saved teleprompter can outlive the manuscript. Recheck the on-disk
  // source and the two generated files before each rehearsal.
  const openPrep = async (rehearse = false): Promise<void> => {
    if (!activeProjectId || !(await ensureSaved()) || projectRef.current !== activeProjectId) return;
    const seq = ++prepSequence.current;
    if (!rehearse) {
      setPrepOpen(true);
      setPrepBusy(true);
      setPrepDocs(null);
      setPrepTab('teleprompter');
    }
    try {
      const [docs, disk] = await Promise.all([
        unwrap(window.mediadesk.writing.readPrepDocs(activeProjectId)),
        unwrap(window.mediadesk.script.read(activeProjectId)),
      ]);
      if (seq !== prepSequence.current || projectRef.current !== activeProjectId) return;
      const current = !!docs.current && disk.content === contentRef.current;
      setPrepDocs(
        !docs.teleprompter && !docs.shotList ? null : { ...docs, current, source: disk.content },
      );
      if (rehearse && current && docs.teleprompter.trim()) setPrompterMode(true);
    } catch (error) {
      if (seq !== prepSequence.current) return;
      toast.notify(errorMessage(error), 'error');
      setPrepDocs(null);
    } finally {
      if (seq === prepSequence.current) setPrepBusy(false);
    }
  };

  const runPrepDocs = async (): Promise<void> => {
    if (!activeProjectId) return;
    const seq = ++prepSequence.current;
    setPrepBusy(true);
    try {
      if (!(await ensureSaved()) || seq !== prepSequence.current) return;
      await unwrap(window.mediadesk.writing.prepDocs(activeProjectId, savedContentRef.current));
      if (seq !== prepSequence.current) return;
      toast.notify('提词稿与拍摄清单已生成并写入项目文件夹。', 'success');
      await openPrep();
    } catch (error) {
      if (seq === prepSequence.current) toast.notify(errorMessage(error), 'error');
    } finally {
      if (seq === prepSequence.current) setPrepBusy(false);
    }
  };

  const currentPrep = prepDocs?.current && prepDocs.source === content && content === savedContent;

  const goNewProject = () => { setNewProjectOpen(true); setPage('workspace'); };
  const openReview = async () => {
    if (await ensureSaved()) setReview(true);
  };
  const visitDirector = async () => {
    if (!activeProjectId || !(await ensureSaved())) return;
    setHandoff({projectId:activeProjectId,route:'materials'});
    setPage('workspace');
  };
  const handOff = async (target: 'media' | 'publish' | 'wechat') => {
    if (await ensureSaved()) setPage(target);
  };

  useEffect(() => {
    if (!ready || !handoff || handoff.projectId !== activeProjectId) return;
    setHandoff(null);
    if (contentRef.current !== savedContentRef.current || externalNotice || conflict !== null) return;
    if (handoff.route === 'prep') void openPrep();
    if (handoff.route === 'draft' || handoff.route === 'audit') {
      setComposition(savedContentRef.current.trim() ? 'audit' : 'draft');
    }
  }, [ready, handoff, activeProjectId, setHandoff]);

  const headerActions = (
    <ManuscriptToolbar model={{ activeProjectId, openStudio, projects, goNewProject, setPage, ready, saving, openReview, startWriting, hasText: !!content.trim(), openDeai, openPrep }} />
  );

  if (activeProjectId === null || activeProject === null) {
    return (
      <ManuscriptProjectPicker model={{ headerActions, projects, openStudio, setPage }} />
    );
  }

  const filteredVersions = versions.filter((v) =>
    (v.label + ' ' + (ORIGIN_LABELS[v.origin] ?? '') + ' ' + formatDateTime(v.createdAt))
      .toLowerCase()
      .includes(findVersion.trim().toLowerCase()),
  );
  const saveStatus = readFailed
    ? '读取失败'
    : !ready
      ? '正在读取…'
      : saving
        ? '保存中…'
        : content === savedContent
          ? `已保存 ${formatClock(updatedAt)}`
          : '有未保存修改';

  return (
    <div data-testid="page-studio" className="studio-page">
      <PageHeader
        title={activeProject.title}
        subtitle={`${STAGE_LABELS[activeProject.stage]} · ${content.length} 字 · ${saveStatus}`}
        actions={headerActions}
      />
      <ManuscriptWorkArea key={activeProject.id} model={{ visitDirector, startWriting, versions, refreshVersions, activeProject, findVersion, setFindVersion, filteredVersions, ready, openVersion, saveStatus, setPage, saving, conflict, externalNotice, saveContent, content, updatedAt, readFailed, loadProject, backupReady, savedContent, manual, previousDrafts, setPreviousDrafts, setExternalNotice, loading, setContent, handOff, openFolder }} />

      {review && activeProjectId && <ScriptReviewPanel
        projectId={activeProjectId}
        initial={{ content: savedContent, updatedAt, revision: revisionRef.current }}
        onClose={() => setReview(false)}
        onWritten={async () => {
          await loadProject(activeProjectId, false);
          await refreshProjects();
        }}
      />}
      {composition && <CompositionDialog project={activeProject} initial={composition} selection={composition==='selection'?selection:undefined}
        source={savedContent} scriptRevision={revisionRef.current} onClose={() => setComposition(null)} onApply={useCandidate} />}

      {deaiOpen ? (
        <ManuscriptReviewDialog model={{ setDeaiOpen, deaiBusy, setDeaiBusy, activeProject, contentRef, setDeaiScan, toast, runDeaiRewrite, deaiResult, applyVersionRelPath, deaiScan }} />
      ) : null}

      {prepOpen ? (
        <ShootingPreparationDialog key={activeProject.id} model={{ projectId:activeProject.id, script:content, closePrep, prepBusy, currentPrep, prepDocs, openPrep, runPrepDocs, ShotListTable, prepTab, setPrepTab }} />
      ) : null}

      {prompterMode && currentPrep && prepDocs && (
        <TeleprompterModal studio text={prepDocs.teleprompter} onClose={() => setPrompterMode(false)} />
      )}

      {preview !== null ? (
        <ManuscriptVersionPreview model={{ preview, applying, setPreview, ready, saving, content, applyPreview }} />
      ) : null}
    </div>
  );
}
