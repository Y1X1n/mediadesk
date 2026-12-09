import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreationEventDto, DeaiScanDto, ScriptVersionDto } from '../../../shared/types';
import { ORIGIN_LABELS, STAGE_LABELS, formatClock, formatDateTime } from '../../../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

interface VersionPreview {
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
  teleprompter: string;
  shotList: string;
  teleprompterPath: string;
  shotListPath: string;
}

function renderInlineBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return <span key={index}>{part}</span>;
  });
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
  const {
    activeProjectId,
    activeProject,
    projects,
    scriptRevision,
    setPage,
    openStudio,
    refreshProjects,
    setCopilotOpen,
    setCopilotPreset,
    markScriptChanged,
  } = useApp();
  const toast = useToast();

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
  const [prompterPlaying, setPrompterPlaying] = useState(false);
  const [prompterFont, setPrompterFont] = useState(30);

  const seqRef = useRef(0);
  const projectRef = useRef<string | null>(null);
  const contentRef = useRef('');
  const savedContentRef = useRef('');
  const updatedAtRef = useRef<string | null>(null);
  const prompterRef = useRef<HTMLDivElement | null>(null);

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
      setLoading(true);
      try {
        const [script, versionList] = await Promise.all([
          unwrap(window.mediadesk.script.read(projectId)),
          unwrap(window.mediadesk.script.versions(projectId)),
        ]);
        if (seq !== seqRef.current) {
          return;
        }
        setContent(script.content);
        setSavedContent(script.content);
        setUpdatedAt(script.updatedAt);
        setVersions(versionList);
        setConflict(null);
        setExternalNotice(false);
      } catch (error) {
        if (seq === seqRef.current) {
          toast.notify(errorMessage(error), 'error');
        }
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [toast],
  );

  useEffect(() => {
    if (activeProjectId === null) {
      projectRef.current = null;
      setContent('');
      setSavedContent('');
      setUpdatedAt(null);
      setVersions([]);
      return;
    }
    const projectChanged = projectRef.current !== activeProjectId;
    projectRef.current = activeProjectId;
    void loadProject(activeProjectId, !projectChanged);
    // scriptRevision 变化时，若本地有未保存修改则只提示，不覆盖编辑内容。
  }, [activeProjectId, scriptRevision, loadProject]);

  const refreshVersions = useCallback(
    async (projectId: string): Promise<void> => {
      try {
        const versionList = await unwrap(window.mediadesk.script.versions(projectId));
        setVersions(versionList);
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      }
    },
    [toast],
  );

  const saveContent = useCallback(
    async (next: string, expected: string | null, force = false): Promise<boolean> => {
      if (activeProjectId === null) {
        return false;
      }
      setSaving(true);
      try {
        const result = await unwrap(
          window.mediadesk.script.save({
            projectId: activeProjectId,
            content: next,
            expectedUpdatedAt: expected,
            origin: 'human',
            label: '人工保存',
            ...(force ? { forceSnapshot: true } : {}),
          }),
        );
        if (!result.saved) {
          if (result.conflict !== undefined) {
            setConflict(result.conflict.currentUpdatedAt);
          }
          return false;
        }
        setSavedContent(next);
        setUpdatedAt(result.updatedAt);
        setConflict(null);
        await refreshVersions(activeProjectId);
        await refreshProjects();
        return true;
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [activeProjectId, refreshVersions, refreshProjects, toast],
  );

  useEffect(() => {
    if (activeProjectId === null || content === savedContent || conflict !== null) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveContent(content, updatedAtRef.current);
    }, 900);
    return () => {
      window.clearTimeout(timer);
    };
  }, [content, savedContent, conflict, activeProjectId, saveContent]);

  useEffect(() => {
    if (activeProjectId === null) {
      return;
    }
    const timer = window.setInterval(() => {
      if (saving) {
        return;
      }
      void (async () => {
        try {
          const script = await unwrap(window.mediadesk.script.read(activeProjectId));
          if (script.updatedAt !== null && script.updatedAt !== updatedAtRef.current) {
            if (contentRef.current === savedContentRef.current) {
              await loadProject(activeProjectId, false);
            } else {
              setExternalNotice(true);
            }
          }
        } catch {
          // 轮询失败不打扰用户，下一轮继续。
        }
      })();
    }, 20_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [activeProjectId, saving, loadProject]);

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

  useEffect(() => {
    if (!prompterMode || !prompterPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      const node = prompterRef.current;
      if (node !== null) {
        node.scrollTop += 2;
      }
    }, 50);
    return () => {
      window.clearInterval(timer);
    };
  }, [prompterMode, prompterPlaying]);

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
    if (activeProjectId === null) {
      return;
    }
    try {
      const result = await unwrap(
        window.mediadesk.script.readVersion(activeProjectId, version.relPath),
      );
      setPreview({ relPath: version.relPath, label: version.label, content: result.content });
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const applyVersionRelPath = async (relPath: string, label: string): Promise<boolean> => {
    if (activeProjectId === null) {
      return false;
    }
    try {
      if (contentRef.current !== savedContentRef.current) {
        const saved = await saveContent(contentRef.current, updatedAtRef.current, true);
        if (!saved) {
          toast.notify('存在未保存修改且主稿被外部更新，请先处理冲突。', 'error');
          return false;
        }
      }
      const result = await unwrap(window.mediadesk.script.applyVersion(activeProjectId, relPath));
      if (!result.saved) {
        toast.notify('主稿在外部已被修改，请先处理冲突。', 'error');
        return false;
      }
      await loadProject(activeProjectId, false);
      await refreshProjects();
      markScriptChanged();
      toast.notify(`已应用「${label}」到主稿。`, 'success');
      return true;
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      return false;
    }
  };

  const applyPreview = async (): Promise<void> => {
    if (preview === null) {
      return;
    }
    const applied = await applyVersionRelPath(preview.relPath, preview.label);
    if (applied) {
      setPreview(null);
    }
  };

  const startVariants = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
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

  const openPrep = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setPrepOpen(true);
    setPrepTab('teleprompter');
    try {
      const docs = await unwrap(window.mediadesk.writing.readPrepDocs(activeProjectId));
      setPrepDocs(docs.teleprompter.length === 0 && docs.shotList.length === 0 ? null : docs);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      setPrepDocs(null);
    }
  };

  const runPrepDocs = async (): Promise<void> => {
    if (activeProjectId === null) {
      return;
    }
    setPrepBusy(true);
    try {
      const result = await unwrap(window.mediadesk.writing.prepDocs(activeProjectId));
      setPrepDocs(result);
      toast.notify('提词稿与拍摄清单已生成并写入项目文件夹。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setPrepBusy(false);
    }
  };

  const headerActions = (
    <>
      <Button
        variant="primary"
        size="sm"
        data-testid="studio-generate-variants"
        disabled={activeProjectId === null}
        onClick={() => void startVariants()}
      >
        <Icon name="spark" size={13} />
        AI 生成 3 版
      </Button>
      <Button
        variant="secondary"
        size="sm"
        data-testid="studio-deai"
        disabled={activeProjectId === null}
        onClick={() => void openDeai()}
      >
        <Icon name="alert" size={13} />去 AI 味
      </Button>
      <Button
        variant="secondary"
        size="sm"
        data-testid="studio-prep"
        disabled={activeProjectId === null}
        onClick={() => void openPrep()}
      >
        <Icon name="file" size={13} />
        提词 / 清单
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={activeProjectId === null}
        onClick={() => {
          setCopilotOpen(true);
          setCopilotPreset('请先读取当前项目主稿，再给我 3 个不同切入角的改写建议。');
        }}
      >
        <Icon name="panel-right" size={13} />
        交给副驾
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

  const saveStatus = saving
    ? '保存中…'
    : content === savedContent
      ? `已保存 ${formatClock(updatedAt)}`
      : '有未保存修改';

  return (
    <div
      data-testid="page-studio"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title={activeProject.title}
        subtitle={`${STAGE_LABELS[activeProject.stage]} · ${content.length} 字 · ${saveStatus}`}
        actions={headerActions}
      />
      <div className="studio" style={{ flex: 1, minHeight: 0 }}>
        <div className="studio-side">
          <div className="studio-side-head">
            <span className="studio-side-title">历史版本</span>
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
          <div className="version-list" data-testid="version-list">
            {versions.length === 0 ? (
              <div className="text-xs muted" style={{ padding: 8 }}>
                暂无历史版本
              </div>
            ) : (
              versions.map((version) => (
                <button
                  key={version.relPath}
                  type="button"
                  className="version-item"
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
                      void saveContent(content, conflict, true);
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
              value={content}
              placeholder={
                loading
                  ? '正在载入稿件…'
                  : '在这里直接写稿，或点「AI 生成 3 版」让副驾写入不同切入角。'
              }
              onChange={(event) => {
                setContent(event.target.value);
              }}
            />
            <div className="studio-status">
              <span>{saveStatus}</span>
              <span className="row">
                <span>路径：projects/{activeProject.folderRelPath}/script.md</span>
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
          onClose={() => {
            setPrepOpen(false);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={prepBusy || prepDocs === null}
                onClick={() => {
                  setPrompterPlaying(false);
                  setPrompterMode(true);
                }}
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
              <Button variant="ghost" size="sm" onClick={() => setPrepOpen(false)}>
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
          ) : (
            <>
              <div className="variant-tabs">
                <button
                  type="button"
                  className={`chip${prepTab === 'teleprompter' ? ' is-on' : ''}`}
                  onClick={() => setPrepTab('teleprompter')}
                >
                  提词稿
                </button>
                <button
                  type="button"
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

      {prompterMode && prepDocs !== null ? (
        <div className="prompter-overlay" data-testid="prompter-overlay">
          <div className="prompter-toolbar">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPrompterFont((value) => Math.max(20, value - 2))}
            >
              字号 −
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPrompterFont((value) => Math.min(56, value + 2))}
            >
              字号 +
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setPrompterPlaying((value) => !value)}
            >
              {prompterPlaying ? '暂停滚动' : '开始滚动'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setPrompterPlaying(false);
                setPrompterMode(false);
              }}
            >
              退出预览
            </Button>
          </div>
          <div className="prompter-body" ref={prompterRef} style={{ fontSize: prompterFont }}>
            {prepDocs.teleprompter.split(/\n{2,}/).map((segment, index) => (
              <p key={index}>{renderInlineBold(segment)}</p>
            ))}
          </div>
        </div>
      ) : null}

      {preview !== null ? (
        <Modal
          title={`版本预览：${preview.label}`}
          onClose={() => {
            setPreview(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setPreview(null);
                }}
              >
                关闭
              </Button>
              <Button
                variant="primary"
                data-testid="apply-version"
                onClick={() => void applyPreview()}
              >
                应用到主稿
              </Button>
            </>
          }
        >
          <div className="field-hint mono">{preview.relPath}</div>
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
