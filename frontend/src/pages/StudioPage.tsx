import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreationEventDto, DeaiScanDto, ScriptVersionDto } from '../shared/types';
import { ORIGIN_LABELS, STAGE_LABELS, formatClock, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import {
  recoverScript,
  rememberScript,
  sameScript,
  finishSave,
  pendingScriptWrite,
  beginScriptWrite,
} from '../lib/scriptDraft';
import { PreviousDrafts } from '../components/PreviousDrafts';
import { PageHeader } from '../components/PageHeader';
import { TeleprompterModal } from '../components/TeleprompterModal';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { ApiError, errorMessage, unwrap } from '../lib/api';

interface VersionPreview {
  source: string;
  updatedAt: string | null;
  relPath: string;
  label: string;
  content: string;
}

interface VariantView {
  index: number;
  label: string;
  text: string;
  done: boolean;
  version?: ScriptVersionDto;
}

interface VariantRun {
  requestId: string;
  running: boolean;
  variants: VariantView[];
  error: string | null;
}

interface PrepDocsView {
  current: boolean;
  source: string;
  teleprompter: string;
  shotList: string;
  teleprompterPath: string;
  shotListPath: string;
}

function ShotListTable({ markdown }: { markdown: string }): ReactNode {
  const lines = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|'));
  if (lines.length === 0) {
    return (
      <pre className="text-sm" style={{ whiteSpace: 'pre-wrap', margin: 0, lineHeight: 1.8 }}>
        {markdown}
      </pre>
    );
  }
  const rows = lines
    .filter((line) => !/^\|[\s:|-]+\|$/.test(line))
    .map((line) =>
      line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim()),
    );
  const header = rows[0] ?? [];
  const body = rows.slice(1);
  return (
    <table className="shot-table">
      <thead>
        <tr>
          {header.map((cell, index) => (
            <th key={index}>{cell}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, cellIndex) => (
              <td key={cellIndex}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function StudioPage(): ReactNode {
  const { activeProjectId, activeAccountId, info } = useApp();
  return <StudioEditor key={JSON.stringify([info?.engine.workspaceRoot, activeAccountId, activeProjectId])} />;
}

function StudioEditor(): ReactNode {
  const {
    activeProjectId: selectedId,
    scriptDrafts,
    openShortCopy,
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

  const [variantRun, setVariantRun] = useState<VariantRun | null>(null);
  const [activeVariant, setActiveVariant] = useState(0);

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
        setPreviousDrafts(draft.previous);
        setReadFailed(false);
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
        if (base === null || !sameScript(disk, base, expected)) {
          conflictBase.current = disk.content;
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
            origin: 'human',
            label: '人工保存',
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
        setExternalNotice(false);
        setManual(false);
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
    [activeProjectId, ready, scriptDrafts, refreshVersions, refreshProjects, toast],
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
        toast.notify('请先保存当前恢复的草稿，再应用其他版本。', 'info');
        return false;
      }
      return saveContent(contentRef.current, updatedAtRef.current, true);
    }
    try {
      const disk = await unwrap(window.mediadesk.script.read(activeProjectId));
      if (projectRef.current !== activeProjectId) return false;
      if (!sameScript(disk, savedContentRef.current, updatedAtRef.current)) {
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
          if (!sameScript(disk, savedContentRef.current, updatedAtRef.current)) {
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

  useEffect(() => {
    const unsubscribe = window.mediadesk.writing.onVariantEvent((event: CreationEventDto) => {
      setVariantRun((current) => {
        if (current === null || current.requestId !== event.requestId) {
          return current;
        }
        if (event.type === 'variant_start') {
          return {
            ...current,
            variants: [
              ...current.variants.filter((variant) => variant.index !== event.index),
              { index: event.index, label: event.label, text: '', done: false },
            ].sort((a, b) => a.index - b.index),
          };
        }
        if (event.type === 'variant_delta') {
          return {
            ...current,
            variants: current.variants.map((variant) =>
              variant.index === event.index
                ? { ...variant, text: variant.text + event.text }
                : variant,
            ),
          };
        }
        if (event.type === 'variant_done') {
          return {
            ...current,
            variants: current.variants.map((variant) =>
              variant.index === event.index
                ? { ...variant, done: true, version: event.version }
                : variant,
            ),
          };
        }
        if (event.type === 'variants_done') {
          return { ...current, running: false };
        }
        if (event.type === 'variants_error') {
          return { ...current, running: false, error: event.message };
        }
        return current;
      });
      if (event.type === 'variant_done' && activeProjectId !== null) {
        void refreshVersions(activeProjectId);
      }
    });
    return unsubscribe;
  }, [activeProjectId, refreshVersions]);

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
    try {
      const result = await unwrap(
        window.mediadesk.script.readVersion(activeProjectId, version.relPath),
      );
      if (
        request !== previewSequence.current ||
        projectRef.current !== activeProjectId ||
        source !== contentRef.current
      ) return;
      setPreview({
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
    if (preview && (preview.source !== source || preview.updatedAt !== updatedAtRef.current)) {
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
          await loadProject(activeProjectId, false);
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

  const startVariants = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    if (!(await ensureSaved())) return;
    const requestId = `variants-${Date.now()}`;
    setActiveVariant(0);
    setVariantRun({ requestId, running: true, variants: [], error: null });
    try {
      const result = await window.mediadesk.writing.variants({
        projectId: activeProjectId,
        requestId,
      });
      if (!result.ok) {
        setVariantRun((current) =>
          current === null || current.requestId !== requestId
            ? current
            : { ...current, running: false, error: result.error.message },
        );
      } else {
        // Wails may miss some push events while a view reattaches. The RPC
        // result is authoritative: close the running state and show saved takes.
        const completed = result.data.versions ?? [];
        const restored = await Promise.all(
          completed.map(async (version, index) => {
            const read = await window.mediadesk.script.readVersion(
              activeProjectId,
              version.relPath,
            );
            const text = read.ok
              ? typeof read.data === 'string'
                ? read.data
                : read.data.content
              : '';
            return { index, label: version.label, version, text, done: true };
          }),
        );
        setVariantRun((current) => {
          if (!current || current.requestId !== requestId) return current;
          const variants = restored.length
            ? restored.map((item) => {
                const existing = current.variants.find(
                  (v) => v.version?.relPath === item.version.relPath,
                );
                return {
                  ...item,
                  label: existing?.label ?? item.label,
                  text: item.text || existing?.text || '',
                };
              })
            : current.variants.filter((v) => v.done);
          return {
            ...current,
            running: false,
            variants,
            error: variants.length ? null : '生成已结束，没有可用版本。',
          };
        });
        await refreshVersions(activeProjectId);
      }
    } catch (error) {
      setVariantRun((current) =>
        current === null || current.requestId !== requestId
          ? current
          : { ...current, running: false, error: errorMessage(error) },
      );
    }
  };

  const stopVariants = (): void => {
    if (variantRun !== null) {
      void window.mediadesk.writing.abort(variantRun.requestId);
    }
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
    if (!activeProjectId) return;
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

  const headerActions = (
    <>
      <Button
        variant="primary"
        size="sm"
        data-testid="studio-generate-variants"
        disabled={!ready || saving}
        onClick={() => void startVariants()}
      >
        <Icon name="spark" size={13} />
        AI 生成 3 版
      </Button>
      <Button
        variant="secondary"
        size="sm"
        data-testid="studio-deai"
        disabled={!ready || saving}
        onClick={() => void openDeai()}
      >
        <Icon name="alert" size={13} />去 AI 味
      </Button>
      <Button
        variant="secondary"
        size="sm"
        data-testid="studio-prep"
        disabled={!ready || saving}
        onClick={() => void openPrep()}
      >
        <Icon name="file" size={13} />
        提词 / 清单
      </Button>
    </>
  );

  if (activeProjectId === null || activeProject === null) {
    return (
      <div
        data-testid="page-studio"
        style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      >
        <PageHeader title="创作室" subtitle="选择一个项目开始写稿" actions={headerActions} />
        <div className="page-canvas">
          <EmptyState
            icon="pen"
            title="尚未选择项目"
            description="从工作台进入项目，或在下方直接选择。"
            action={
              <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                {projects.slice(0, 6).map((project) => (
                  <Button
                    key={project.id}
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      openStudio(project.id);
                    }}
                  >
                    {project.title} · {STAGE_LABELS[project.stage]}
                  </Button>
                ))}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setPage('workspace');
                  }}
                >
                  去工作台选择
                </Button>
              </div>
            }
          />
        </div>
      </div>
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
      <div className="studio" style={{ flex: 1, minHeight: 0 }}>
        <div className="studio-side">
          <div className="studio-side-head">
            <span className="studio-side-title">历史版本 · {versions.length}</span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              title="刷新版本列表"
              onClick={() => {
                void refreshVersions(activeProject.id);
              }}
            >
              <Icon name="refresh" size={13} />
            </button>
          </div>
          {versions.length > 4 && (
            <input
              type="search"
              className="input version-query"
              aria-label="查找历史版本"
              placeholder="查找名称或日期"
              value={findVersion}
              onChange={(e) => setFindVersion(e.target.value)}
            />
          )}
          <div className="version-list" data-testid="version-list">
            {versions.length > 0 && !filteredVersions.length && (
              <Button size="sm" variant="ghost" onClick={() => setFindVersion('')}>
                无匹配 · 清空查找
              </Button>
            )}
            {versions.length === 0 ? (
              <div className="text-xs muted" style={{ padding: 8 }}>
                暂无历史版本
              </div>
            ) : (
              filteredVersions.map((version) => (
                <button
                  key={version.relPath}
                  type="button"
                  className="version-item"
                  title={'预览 ' + version.label}
                  disabled={!ready}
                  onClick={() => {
                    void openVersion(version);
                  }}
                >
                  <span className="version-item-label">{version.label}</span>
                  <span className="version-item-meta">
                    {ORIGIN_LABELS[version.origin]} · {version.charCount} 字
                  </span>
                  <span className="version-item-meta">{formatDateTime(version.createdAt)}</span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="studio-main">
          <div className="studio-editor-wrap">
            <div className="studio-author">
              <div className="studio-author-title">
                <h2>项目主稿</h2>
                <span className="text-xs muted" role="status">
                  {saveStatus}
                </span>
              </div>
              <div className="studio-author-controls">
                <Button size="sm" variant="ghost" onClick={() => setPage('workspace')}>
                  项目工作台
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => openShortCopy(activeProject.id)}
                >
                  短视频创作台
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!ready || saving || conflict !== null || externalNotice}
                  title="保存为一个历史版本（Ctrl+S）"
                  onClick={() => void saveContent(content, updatedAt, true)}
                >
                  保存版本
                </Button>
              </div>
            </div>
            {readFailed && (
              <div className="conflict-banner" role="alert">
                <span>暂时无法读取这个项目，未写入任何改动。</span>
                <Button size="sm" onClick={() => void loadProject(activeProject.id, false)}>
                  重新读取
                </Button>
              </div>
            )}
            {!backupReady && content !== savedContent && (
              <p className="text-sm muted">临时备份不可用，请先保存或复制，勿刷新或关闭。</p>
            )}
            {manual && content !== savedContent && (
              <p className="text-sm muted">
                这份草稿尚未写入文件。确认后点击「保存版本」，再继续自动保存。
              </p>
            )}
            <PreviousDrafts
              items={previousDrafts}
              discard={(i) => setPreviousDrafts((items) => items.filter((_, index) => index !== i))}
            />
            {externalNotice ? (
              <div className="conflict-banner" data-testid="external-banner">
                <span>检测到本地 script.md 已被外部修改。</span>
                <span className="row">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void loadProject(activeProject.id, false);
                    }}
                  >
                    重新加载
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setExternalNotice(false);
                    }}
                  >
                    保留当前编辑
                  </Button>
                </span>
              </div>
            ) : null}
            {conflict !== null ? (
              <div className="conflict-banner" data-testid="conflict-banner">
                <span>主稿在外部已被修改，你的改动尚未保存。</span>
                <span className="row">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void loadProject(activeProject.id, false);
                    }}
                  >
                    重新加载
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      void saveContent(content, conflict || null, true, true);
                    }}
                  >
                    保留当前并覆盖
                  </Button>
                </span>
              </div>
            ) : null}
            <textarea
              className="script-editor"
              data-testid="script-editor"
              aria-label="项目主稿"
              disabled={!ready}
              onKeyDown={(e) => {
                if (
                  !e.nativeEvent.isComposing &&
                  (e.ctrlKey || e.metaKey) &&
                  e.key.toLowerCase() === 's'
                ) {
                  e.preventDefault();
                  if (!saving && !externalNotice && conflict === null)
                    void saveContent(content, updatedAt, true);
                }
              }}
              value={content}
              placeholder={
                loading
                  ? '正在载入稿件…'
                  : '在这里直接写稿，或点「AI 生成 3 版」生成不同切入角版本。'
              }
              onChange={(event) => {
                setContent(event.target.value);
              }}
            />
            <div className="studio-status">
              <span>
                {content.length} 字 · 约{' '}
                {content ? Math.max(1, Math.floor(Array.from(content).length / 5)) : 0} 秒
              </span>
              <span className="row">
                <span
                  className="studio-path"
                  title={'projects/' + activeProject.folderRelPath + '/script.md'}
                >
                  projects/{activeProject.folderRelPath}/script.md
                </span>
                <Button variant="ghost" size="sm" onClick={() => void openFolder()}>
                  <Icon name="folder" size={13} />
                  打开项目文件夹
                </Button>
              </span>
            </div>
          </div>
        </div>
      </div>

      {variantRun !== null ? (
        <Modal
          title="3 版不同切入角脚本"
          testId="variants-modal"
          onClose={() => {
            if (!variantRun.running) {
              setVariantRun(null);
            }
          }}
          footer={
            <>
              {variantRun.running ? (
                <Button variant="secondary" size="sm" onClick={stopVariants}>
                  <Icon name="stop" size={13} />
                  停止生成
                </Button>
              ) : null}
              {variantRun.variants[activeVariant]?.version === undefined ? null : (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    void (async () => {
                      const variant = variantRun.variants[activeVariant];
                      if (variant?.version === undefined) {
                        return;
                      }
                      const applied = await applyVersionRelPath(
                        variant.version.relPath,
                        variant.version.label,
                        variant.text,
                      );
                      if (applied) {
                        setVariantRun(null);
                      }
                    })();
                  }}
                >
                  应用到主稿
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => setVariantRun(null)}>
                关闭
              </Button>
            </>
          }
        >
          <div className="variant-tabs">
            {variantRun.variants.map((variant) => (
              <button
                key={variant.index}
                type="button"
                className={`chip${variant.index === activeVariant ? ' is-on' : ''}`}
                onClick={() => setActiveVariant(variant.index)}
              >
                {variant.label}
                {variant.done ? '' : ' · 生成中'}
              </button>
            ))}
            {variantRun.running && variantRun.variants.length === 0 ? (
              <span className="text-xs muted">正在等待模型返回…</span>
            ) : null}
          </div>
          {variantRun.error === null ? null : (
            <div
              className="conflict-banner"
              style={{
                borderColor: 'var(--danger)',
                background: 'var(--danger-bg)',
                color: 'var(--danger)',
              }}
            >
              {variantRun.error}
            </div>
          )}
          <div className="variant-preview" data-testid="variant-preview">
            {variantRun.variants[activeVariant]?.text === undefined ||
            variantRun.variants[activeVariant]?.text.length === 0
              ? '生成结果会实时出现在这里。'
              : variantRun.variants[activeVariant]?.text}
          </div>
        </Modal>
      ) : null}

      {deaiOpen ? (
        <Modal
          title="去 AI 味扫描与重写"
          testId="deai-modal"
          onClose={() => {
            setDeaiOpen(false);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={deaiBusy}
                onClick={() => {
                  void (async () => {
                    setDeaiBusy(true);
                    try {
                      const scan = await unwrap(
                        window.mediadesk.writing.deaiScan(activeProject.id, contentRef.current),
                      );
                      setDeaiScan(scan);
                    } catch (error) {
                      toast.notify(errorMessage(error), 'error');
                    } finally {
                      setDeaiBusy(false);
                    }
                  })();
                }}
              >
                重新扫描
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="deai-rewrite"
                disabled={deaiBusy}
                onClick={() => void runDeaiRewrite()}
              >
                {deaiBusy ? '处理中…' : '去 AI 味重写'}
              </Button>
              {deaiResult === null ? null : (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    void (async () => {
                      const applied = await applyVersionRelPath(
                        deaiResult.version.relPath,
                        deaiResult.version.label,
                        deaiResult.text,
                      );
                      if (applied) {
                        setDeaiOpen(false);
                      }
                    })();
                  }}
                >
                  应用到主稿
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => setDeaiOpen(false)}>
                关闭
              </Button>
            </>
          }
        >
          <div className="row-between">
            <span className="text-sm">扫描当前编辑内容</span>
            {deaiScan === null ? null : (
              <span
                className={`badge${
                  deaiScan.risk === 'clean'
                    ? ' is-success'
                    : deaiScan.risk === 'high'
                      ? ' is-danger'
                      : ' is-warning'
                }`}
              >
                {deaiScan.risk === 'clean'
                  ? '未命中套话'
                  : `命中 ${deaiScan.termCount + deaiScan.patternCount} 处 · ${
                      deaiScan.risk === 'high'
                        ? '风险高'
                        : deaiScan.risk === 'medium'
                          ? '风险中'
                          : '风险低'
                    }`}
              </span>
            )}
          </div>
          {deaiScan === null ? (
            <div className="text-xs muted">扫描中…</div>
          ) : deaiScan.hits.length === 0 ? (
            <div className="text-xs muted">没有命中黑名单套话，保持当前写法即可。</div>
          ) : (
            <div className="deai-hits">
              {deaiScan.hits.map((hit, index) => (
                <div key={`${hit.text}-${index}`} className="deai-hit">
                  <span className="badge is-warning">
                    {hit.kind === 'term' ? '套话词' : '机械句式'}
                  </span>
                  <span className="text-sm">{hit.text}</span>
                  <span className="text-xs muted">{hit.excerpt}</span>
                </div>
              ))}
            </div>
          )}
          {deaiResult === null ? null : (
            <div className="deai-compare">
              <div className="card-title">改写后（仍命中 {deaiResult.scan.hits.length} 处）</div>
              <pre className="deai-pre">{deaiResult.text}</pre>
            </div>
          )}
        </Modal>
      ) : null}

      {prepOpen ? (
        <Modal
          title="提词稿与拍摄清单"
          testId="prep-modal"
          onClose={closePrep}
          footer={
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={prepBusy || !currentPrep || !prepDocs?.teleprompter.trim()}
                onClick={() => void openPrep(true)}
              >
                提词器预览
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={prepBusy}
                onClick={() => void runPrepDocs()}
              >
                {prepBusy ? '生成中…' : prepDocs === null ? '生成提词稿与清单' : '重新生成'}
              </Button>
              <Button variant="ghost" size="sm" onClick={closePrep}>
                关闭
              </Button>
            </>
          }
        >
          {prepDocs === null ? (
            <EmptyState
              icon="file"
              title="还没有提词稿与拍摄清单"
              description="基于当前主稿真实调用模型生成 teleprompter.md 与 shot_list.md，写入项目文件夹。"
              action={
                <Button variant="primary" disabled={prepBusy} onClick={() => void runPrepDocs()}>
                  {prepBusy ? '生成中…' : '立即生成'}
                </Button>
              }
            />
          ) : !currentPrep ? (
            <>
              <p role="status">这份材料未匹配当前主稿，不能直接提词。请先保存主稿，再重新生成。</p>
              <details>
                <summary>查看旧稿与拍摄清单（仅供参考）</summary>
                <pre className="prep-pre">{prepDocs.teleprompter}</pre>
                <ShotListTable markdown={prepDocs.shotList} />
              </details>
            </>
          ) : (
            <>
              <div className="variant-tabs">
                <button
                  type="button"
                  aria-pressed={prepTab === 'teleprompter'}
                  className={`chip${prepTab === 'teleprompter' ? ' is-on' : ''}`}
                  onClick={() => setPrepTab('teleprompter')}
                >
                  提词稿
                </button>
                <button
                  type="button"
                  aria-pressed={prepTab === 'shotList'}
                  className={`chip${prepTab === 'shotList' ? ' is-on' : ''}`}
                  onClick={() => setPrepTab('shotList')}
                >
                  拍摄清单
                </button>
              </div>
              {prepTab === 'teleprompter' ? (
                <pre className="prep-pre">{prepDocs.teleprompter}</pre>
              ) : (
                <ShotListTable markdown={prepDocs.shotList} />
              )}
              <div className="text-xs muted">
                文件：{prepDocs.teleprompterPath} · {prepDocs.shotListPath}
              </div>
            </>
          )}
        </Modal>
      ) : null}

      {prompterMode && currentPrep && prepDocs && (
        <TeleprompterModal studio text={prepDocs.teleprompter} onClose={() => setPrompterMode(false)} />
      )}

      {preview !== null ? (
        <Modal
          title={`版本预览：${preview.label}`}
          onClose={() => {
            if (!applying) setPreview(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={applying}
                onClick={() => {
                  setPreview(null);
                }}
              >
                关闭
              </Button>
              <Button
                variant="primary"
                data-testid="apply-version"
                disabled={!ready || saving || preview.content === content}
                onClick={() => void applyPreview()}
              >
                应用到主稿
              </Button>
            </>
          }
        >
          <div className="field-hint mono">{preview.relPath}</div>
          <p className="text-sm muted">
            {preview.content === content ? '这份内容与当前主稿相同。' : '应用前会先备份当前主稿，可在历史版本中找回。'}
          </p>
          <pre
            className="text-sm"
            style={{
              whiteSpace: 'pre-wrap',
              margin: 0,
              lineHeight: 1.8,
              maxHeight: 420,
              overflow: 'auto',
            }}
          >
            {preview.content.length === 0 ? '（空版本）' : preview.content}
          </pre>
        </Modal>
      ) : null}
    </div>
  );
}
