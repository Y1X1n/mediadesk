import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScriptVersionDto } from '../../../shared/types';
import { ORIGIN_LABELS, STAGE_LABELS, formatDateTime } from '../../../shared/types';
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
  }, [activeProjectId, scriptRevision]);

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
    async (next: string, expected: string | null, force = false): Promise<void> => {
      if (activeProjectId === null) {
        return;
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
          return;
        }
        setSavedContent(next);
        setUpdatedAt(result.updatedAt);
        setConflict(null);
        await refreshVersions(activeProjectId);
        await refreshProjects();
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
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

  const applyVersion = async (): Promise<void> => {
    if (activeProjectId === null || preview === null) {
      return;
    }
    try {
      const result = await unwrap(
        window.mediadesk.script.applyVersion(activeProjectId, preview.relPath),
      );
      if (!result.saved) {
        toast.notify('主稿在外部已被修改，请先处理冲突。', 'error');
        return;
      }
      await loadProject(activeProjectId, false);
      await refreshProjects();
      markScriptChanged();
      setPreview(null);
      toast.notify(`已应用版本「${preview.label}」。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const headerActions = (
    <>
      {activeProject === null ? null : (
        <Button variant="secondary" size="sm" onClick={() => void openFolder()}>
          <Icon name="folder" size={13} />
          打开项目文件夹
        </Button>
      )}
      <Button
        variant="secondary"
        size="sm"
        disabled={activeProjectId === null}
        onClick={() => {
          setCopilotOpen(true);
          setCopilotPreset(
            '请先读取当前项目主稿，然后给出 3 个不同切入角的口播稿版本，并保存为项目版本。',
          );
        }}
      >
        <Icon name="spark" size={13} />
        AI 写稿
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
      ? `已保存 ${formatDateTime(updatedAt)}`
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
                loading ? '正在载入稿件…' : '在这里直接写稿，或让右侧 AI 编导副驾帮你生成初稿。'
              }
              onChange={(event) => {
                setContent(event.target.value);
              }}
            />
            <div className="studio-status">
              <span>{saveStatus}</span>
              <span>路径：projects/{activeProject.folderRelPath}/script.md</span>
            </div>
          </div>
        </div>
      </div>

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
                onClick={() => void applyVersion()}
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
