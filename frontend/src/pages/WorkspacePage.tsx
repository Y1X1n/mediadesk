import type { DragEvent, ReactNode } from 'react';
import { useLayoutEffect, useState } from 'react';
import type { ProjectDto, ProjectStage } from '../shared/types';
import { STAGE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { DirectorDesk } from '../components/director/DirectorDesk';
import { CurrentProject } from '../features/workspace/CurrentProject';
import type { DirectorTarget } from '../shared/composition';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

const BOARD_STAGES: ReadonlyArray<{ stage: ProjectStage; label: string }> = [
  { stage: 'idea', label: '灵感' },
  { stage: 'drafting', label: '写稿中' },
  { stage: 'shooting', label: '拍摄筹备' },
  { stage: 'editing', label: '剪辑中' },
  { stage: 'published', label: '已发布' },
];

export function WorkspacePage(): ReactNode {
  const {
    visibleProjects,
    handoff, setHandoff,
    projects: allProjects,
    workspaceView,
    updateWorkspaceView,
    projectLoadError,
    recordProjectMutation,
    newProjectOpen: showCreate,
    setNewProjectOpen: setShowCreate,
    accounts,
    loading,
    openStudio,
    setProjectStage,
    refreshProjects,
    activeAccountId,
    setActiveAccountId,
    openShortCopy,
    scriptDrafts,
    activeProjectId,
    setActiveProjectId,
    setPage,
  } = useApp();
  const toast = useToast();
  const { query, order, view, moving, movedId } = workspaceView;
  const [directorTab, setDirectorTab] = useState<DirectorTarget | null>(null);
  useLayoutEffect(() => {
    if (handoff && handoff.projectId === activeProjectId &&
        (handoff.route === 'materials' || handoff.route === 'structure' || handoff.route === 'goal')) {
      setDirectorTab(handoff.route);
      setHandoff(null);
    }
  }, [handoff, activeProjectId, setHandoff]);
  const [locateId, setLocateId] = useState<string | null>(activeProjectId);
  const [retrying, setRetrying] = useState(false);
  const [overStage, setOverStage] = useState<ProjectStage | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [accountId, setAccountId] = useState(activeAccountId === 'all' ? '' : activeAccountId);

  // The board remounts on return from the editor. Go to the same project,
  // even when saving has changed its sort position.
  useLayoutEffect(() => {
    if (!locateId || showCreate || loading) return;
    const target = document.getElementById('workspace-project-' + locateId);
    if (target) {
      target.focus({ preventScroll: true });
      target.closest('.project-card, .project-row')?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
      });
    }
    setLocateId(null);
  }, [locateId, showCreate, loading]);

  const reloadList = async (): Promise<void> => {
    setRetrying(true);
    try {
      await refreshProjects();
    } catch {
      // The persistent retry prompt is separate from the write receipt.
    } finally {
      setRetrying(false);
    }
  };

  const removeProject = async (): Promise<void> => {
    if (deleteTarget === null || deleting || scriptDrafts.current.has(deleteTarget.id)) return;
    setDeleting(true);
    try {
      await unwrap(window.mediadesk.projects.delete(deleteTarget.id));
      if (deleteTarget.id === activeProjectId) setActiveProjectId(null);
      recordProjectMutation({ deletedId: deleteTarget.id });
      setDeleteTarget(null);
      void reloadList();
      toast.notify('项目已删除（工作区中的项目文件夹仍保留在磁盘上）。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const accountName = (id: string | null): string => {
    if (id === null) {
      return '未关联账号';
    }
    return accounts.find((account) => account.id === id)?.name ?? '未知账号';
  };

  const changeStage = async (project: ProjectDto, stage: ProjectStage): Promise<void> => {
    if (project.stage === stage || moving) {
      return;
    }
    updateWorkspaceView({ moving: project.id });
    try {
      await setProjectStage(project.id, stage);
      updateWorkspaceView({ movedId: project.id });
      setLocateId(project.id);
      toast.notify(`「${project.title}」已移至${STAGE_LABELS[stage]}。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      updateWorkspaceView({ moving: null });
    }
  };

  const createProject = async (openAfter?: 'studio' | 'director'): Promise<void> => {
    if (creating) return;
    if (title.trim().length === 0) {
      toast.notify('请填写项目标题。', 'error');
      return;
    }
    setCreating(true);
    try {
      const project = await unwrap(
        window.mediadesk.projects.create({
          title: title.trim(),
          ...(accountId.length === 0 ? {} : { accountId }),
          ...(goal.trim().length === 0 ? {} : { goal: goal.trim() }),
        }),
      );
      recordProjectMutation(project);
      void reloadList();
      // Reset the saved filter before "创建并写稿" unmounts this page.
      updateWorkspaceView({ query: '', movedId: null });
      setLocateId(project.id);
      toast.notify(`已创建项目「${project.title}」。`, 'success');
      if (activeAccountId !== 'all' && activeAccountId !== project.accountId)
        setActiveAccountId(project.accountId ?? 'all');
      setActiveProjectId(project.id);
      setShowCreate(false);
      if (openAfter === 'studio') openStudio(project.id);
      if (openAfter === 'director') setDirectorTab(project.goal.trim() ? 'materials' : 'goal');
      setTitle('');
      setGoal('');
      setAccountId('');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setCreating(false);
    }
  };

  const knownStage = (stage: ProjectStage): boolean =>
    BOARD_STAGES.some((column) => column.stage === stage);
  const stageName = (stage: ProjectStage): string =>
    knownStage(stage) ? STAGE_LABELS[stage] : stage;
  const search = query.trim().toLowerCase();
  const matches = (item: ProjectDto): boolean =>
    [item.title, item.goal, accountName(item.accountId), stageName(item.stage)].some((text) =>
      text?.toLowerCase().includes(search),
    );

  const items = visibleProjects
    .filter(matches)
    .sort((a, b) =>
      order === 'title'
        ? a.title.localeCompare(b.title, 'zh-CN')
        : order === 'length'
          ? b.charCount - a.charCount
          : b.updatedAt.localeCompare(a.updatedAt),
    );
  const columns: ReadonlyArray<{ stage: ProjectStage | null; label: string }> = items.some(
    (project) => !knownStage(project.stage),
  )
    ? [...BOARD_STAGES, { stage: null, label: '其他阶段' }]
    : BOARD_STAGES;
  const hiddenMove = visibleProjects.find(
    (p) => p.id === movedId && !items.some((item) => item.id === p.id),
  );

  const stageControl = (project: ProjectDto): ReactNode => (
    <select
      className="stage-select"
      data-testid={'stage-select-' + project.id}
      value={project.stage}
      disabled={moving !== null}
      aria-busy={moving === project.id}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        e.stopPropagation();
        void changeStage(project, e.target.value as ProjectStage);
      }}
      aria-label={'修改项目阶段：' + project.title}
    >
      {!knownStage(project.stage) && (
        <option value={project.stage} disabled>
          {project.stage || '未设置阶段'}
        </option>
      )}
      {BOARD_STAGES.map((option) => (
        <option key={option.stage} value={option.stage}>
          {STAGE_LABELS[option.stage]}
        </option>
      ))}
    </select>
  );
  const tools = (project: ProjectDto): ReactNode => (
    <div className="project-tools" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="icon-btn"
        title="整理项目素材与编导结构"
        aria-label={'编导：' + project.title}
        onClick={() => {
          setActiveProjectId(project.id);
          setDirectorTab('materials');
        }}
      >
        <Icon name="folder" size={15} />
      </button>
      <button
        type="button"
        className="icon-btn"
        title="进入短视频创作台"
        aria-label={'写稿：' + project.title}
        onClick={() => openShortCopy(project.id)}
      >
        <Icon name="pen" size={15} />
      </button>
      <button
        type="button"
        className="icon-btn"
        title="进入 ChatCut"
        aria-label={'剪辑：' + project.title}
        onClick={() => {
          setActiveProjectId(project.id);
          setPage('media');
        }}
      >
        <Icon name="scissors" size={15} />
      </button>
      <button
        type="button"
        className="icon-btn"
        title="删除项目"
        aria-label={'删除项目：' + project.title}
        data-testid={'project-delete-' + project.id}
        disabled={moving === project.id}
        onClick={() => setDeleteTarget(project)}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  );

  if (directorTab) return <div data-testid="page-workspace"><DirectorDesk initial={directorTab} onClose={() => setDirectorTab(null)} /></div>;
  const current = items.find(p => p.id === activeProjectId) ?? items[0];
  return (
    <div
      className="workspace-page"
      data-testid="page-workspace"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="项目工作台"
        subtitle={
          (activeAccountId === 'all' ? '全部账号' : accountName(activeAccountId)) +
          ' · ' +
          items.length +
          ' 个项目'
        }
        actions={
          <>
            <div className="search-field">
              <Icon name="search" size={16} />
              <input
                className="input"
                type="search"
                aria-label="搜索项目"
                placeholder="标题、目标、阶段或账号"
                value={query}
                onChange={(e) => {
                  updateWorkspaceView({ query: e.target.value, movedId: null });
                }}
              />
            </div>
            <select
              className="select project-order"
              aria-label="项目排序"
              value={order}
              onChange={(e) => updateWorkspaceView({ order: e.target.value as typeof order })}
            >
              <option value="recent">最近更新</option>
              <option value="title">标题顺序</option>
              <option value="length">字数最多</option>
            </select>
            <div className="view-toggle" role="group" aria-label="项目显示方式">
              <button
                type="button"
                data-testid="view-board"
                aria-pressed={view === 'board'}
                className={view === 'board' ? 'is-active' : ''}
                onClick={() => {
                  updateWorkspaceView({ view: 'board' });
                }}
              >
                看板
              </button>
              <button
                type="button"
                data-testid="view-list"
                aria-pressed={view === 'list'}
                className={view === 'list' ? 'is-active' : ''}
                onClick={() => {
                  updateWorkspaceView({ view: 'list' });
                }}
              >
                列表
              </button>
            </div>
            <Button variant="secondary" data-testid="open-director" onClick={() => {
              if (current) setActiveProjectId(current.id);
              setDirectorTab('structure');
            }}>
              内容编导
            </Button>
            <Button
              variant="primary"
              data-testid="new-project"
              onClick={() => {
                setAccountId(activeAccountId === 'all' ? '' : activeAccountId);
                setShowCreate(true);
              }}
            >
              <Icon name="plus" size={14} />
              新建项目
            </Button>
          </>
        }
      />


      <div className="page-canvas">
        {!loading && current && <CurrentProject key={current.id} project={current}
          paused={!!directorTab || showCreate} openDirector={setDirectorTab} />}
        {projectLoadError && !loading && (
          <div className="workspace-notice" role="alert">
            <span>
              项目列表未完整刷新：{projectLoadError}。
              {allProjects.length > 0 && '已创建的项目无需重复新建。'}
            </span>
            <Button size="sm" disabled={retrying} onClick={() => void reloadList()}>
              {retrying ? '正在刷新…' : '重新加载项目'}
            </Button>
          </div>
        )}
        {hiddenMove && (
          <div className="workspace-notice" role="status">
            <span>
              「{hiddenMove.title}」已移至{stageName(hiddenMove.stage)}，当前搜索未显示。
            </span>
            <Button
              size="sm"
              onClick={() => {
                updateWorkspaceView({ query: '', movedId: null });
                setLocateId(hiddenMove.id);
              }}
            >
              定位此项目
            </Button>
          </div>
        )}
        {loading ? (
          <EmptyState icon="clock" title="正在载入工作台…" />
        ) : projectLoadError && !allProjects.length ? null : !visibleProjects.length &&
          allProjects.length > 0 ? (
          <EmptyState
            icon="grid"
            title="当前账号下没有项目"
            description="其他账号或未关联账号的项目仍在工作台。"
            action={
              <Button
                onClick={() => {
                  setActiveAccountId('all');
                  updateWorkspaceView({ query: '', movedId: null });
                  setLocateId(activeProjectId);
                }}
              >
                查看全部项目（{allProjects.length}）
              </Button>
            }
          />
        ) : visibleProjects.length === 0 ? (
          <EmptyState
            icon="grid"
            title="还没有项目"
            description="新建一个项目即可开始写稿。账号、人设与目标都是可选的，不会阻塞任何创作流程。"
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setAccountId(activeAccountId === 'all' ? '' : activeAccountId);
                  setShowCreate(true);
                }}
              >
                <Icon name="plus" size={14} />
                新建第一个项目
              </Button>
            }
          />
        ) : !items.length ? (
          <EmptyState
            icon="search"
            title="没有匹配的项目"
            description="试试搜索项目标题、目标、阶段或账号名称。"
            action={
              <>
                {activeAccountId !== 'all' && allProjects.some(matches) && (
                  <Button onClick={() => setActiveAccountId('all')}>在全部账号中查找</Button>
                )}
                <Button
                  onClick={() => {
                    updateWorkspaceView({ query: '', movedId: null });
                    document
                      .querySelector<HTMLInputElement>('.workspace-page [type=search]')
                      ?.focus();
                  }}
                >
                  清空筛选
                </Button>
              </>
            }
          />
        ) : view === 'board' ? (
          <div className="board" data-testid="workspace-board">
            {columns.map(({ stage, label }) => {
              const projects = items.filter((project) =>
                stage === null ? !knownStage(project.stage) : project.stage === stage,
              );
              return (
                <div
                  key={stage ?? 'other'}
                  data-stage={stage ?? 'other'}
                  className={`board-column${stage && overStage === stage ? ' is-over' : ''}`}
                  data-testid={`board-column-${stage ?? 'other'}`}
                  onDragOver={(event: DragEvent<HTMLDivElement>) => {
                    if (!stage) return;
                    event.preventDefault();
                    setOverStage(stage);
                  }}
                  onDragLeave={() => {
                    setOverStage((current) => (current === stage ? null : current));
                  }}
                  onDrop={(event: DragEvent<HTMLDivElement>) => {
                    event.preventDefault();
                    setOverStage(null);
                    const id = event.dataTransfer.getData('text/plain');
                    const project = visibleProjects.find((item) => item.id === id);
                    if (project !== undefined && stage) {
                      void changeStage(project, stage);
                    }
                  }}
                >
                  <div className="board-column-head">
                    <span className="board-column-title">{label}</span>
                    <span className="board-column-count">{projects.length}</span>
                  </div>
                  <div className="board-column-body">
                    {projects.length === 0 && <div className="board-empty">暂无项目</div>}
                    {projects.map((project) => (
                      <div
                        key={project.id}
                        className="project-card"
                        data-testid={`project-card-${project.id}`}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData('text/plain', project.id);
                        }}
                        onClick={() => {
                          openStudio(project.id);
                        }}
                      >
                        <button
                          type="button"
                          id={'workspace-project-' + project.id}
                          aria-current={activeProjectId === project.id ? 'true' : undefined}
                          className="project-card-title"
                          aria-label={'打开项目：' + project.title}
                        >
                          {project.title}
                        </button>
                        {scriptDrafts.current.has(project.id) && (
                          <span className="project-unsaved">草稿待保存</span>
                        )}
                        {project.goal && (
                          <p className="project-objective" title={project.goal}>
                            {project.goal}
                          </p>
                        )}
                        <div className="project-card-meta">
                          <span className="project-card-tag">{accountName(project.accountId)}</span>
                          <span>{project.charCount} 字</span>
                        </div>
                        <div className="project-card-meta">
                          <span>
                            更新 {formatDateTime(project.scriptUpdatedAt ?? project.updatedAt)}
                          </span>
                        </div>
                        <div className="project-quick">
                          {stageControl(project)}
                          {tools(project)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="project-list" data-testid="workspace-list">
            {items.map((project) => (
              <div
                key={project.id}
                className="project-row"
                data-testid={`project-row-${project.id}`}
                onClick={() => {
                  openStudio(project.id);
                }}
              >
                <button
                  type="button"
                  id={'workspace-project-' + project.id}
                  aria-current={activeProjectId === project.id ? 'true' : undefined}
                  className="project-row-title"
                  title={project.title}
                  aria-label={'打开项目：' + project.title}
                >
                  {project.title}
                </button>
                <div className="project-row-meta project-card-tag">
                  {accountName(project.accountId)}
                </div>
                <div className="project-row-meta">{project.charCount} 字</div>
                <div className="project-row-meta">
                  更新 {formatDateTime(project.scriptUpdatedAt ?? project.updatedAt)}
                </div>
                {stageControl(project)}
                {tools(project)}
              </div>
            ))}
          </div>
        )}
      </div>

      {deleteTarget !== null ? (
        <Modal
          title="删除项目"
          testId="delete-project-modal"
          onClose={() => !deleting && setDeleteTarget(null)}
          footer={
            <>
              <Button variant="ghost" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                取消
              </Button>
              <Button
                variant="danger"
                disabled={deleting || scriptDrafts.current.has(deleteTarget.id)}
                onClick={() => void removeProject()}
              >
                {deleting ? '删除中…' : '确认删除'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {scriptDrafts.current.has(deleteTarget.id) && (
              <strong role="alert">
                这个项目还有未处理的草稿，请先打开项目，保存或处理旧稿后再删除。
              </strong>
            )}
            将删除项目「{deleteTarget.title}」的索引与主稿记录。工作区 projects
            目录下的项目文件夹会保留在磁盘上，可手动清理。
          </p>
        </Modal>
      ) : null}

      {showCreate ? (
        <Modal
          title="新建项目"
          testId="create-project-modal"
          onClose={() => {
            if (!creating) setShowCreate(false);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={creating}
                onClick={() => {
                  setShowCreate(false);
                }}
              >
                取消
              </Button>
              <Button
                variant="secondary"
                disabled={creating || !title.trim()}
                data-testid="create-project-submit"
                onClick={() => {
                  void createProject();
                }}
              >
                {creating ? '创建中…' : '创建项目'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={creating || !title.trim()}
                onClick={() => void createProject('studio')}
              >
                创建并写稿
              </Button>
              <Button variant="primary" disabled={creating || !title.trim()}
                data-testid="create-with-director" onClick={() => void createProject('director')}>
                创建并编导
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label" htmlFor="project-title">
              项目标题
            </label>
            <input
              id="project-title"
              required
              className="input"
              data-testid="create-project-title"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void createProject(e.ctrlKey || e.metaKey ? 'studio' : undefined);
                }
              }}
              value={title}
              placeholder="如：冬季门店引流口播"
              onChange={(event) => {
                setTitle(event.target.value);
              }}
              autoFocus
            />
            <div className="field-hint">只需一个标题即可创建，其余均可留空。</div>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="project-account">
              关联账号（可选）
            </label>
            <select
              id="project-account"
              className="select"
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value);
              }}
            >
              <option value="">不关联账号</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="project-goal">
              项目目标（可选）
            </label>
            <textarea
              id="project-goal"
              className="textarea"
              rows={3}
              value={goal}
              placeholder="如：引流到店、建立个人品牌"
              onChange={(event) => {
                setGoal(event.target.value);
              }}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
