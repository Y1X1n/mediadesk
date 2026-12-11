import type { DragEvent, ReactNode } from 'react';
import { useState } from 'react';
import type { ProjectDto, ProjectStage } from '../shared/types';
import { STAGE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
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
    accounts,
    loading,
    openStudio,
    setProjectStage,
    refreshProjects,
    activeAccountId,
  } = useApp();
  const toast = useToast();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [overStage, setOverStage] = useState<ProjectStage | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [accountId, setAccountId] = useState('');

  const removeProject = async (): Promise<void> => {
    if (deleteTarget === null) return;
    setDeleting(true);
    try {
      await unwrap(window.mediadesk.projects.delete(deleteTarget.id));
      setDeleteTarget(null);
      await refreshProjects();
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
    if (project.stage === stage) {
      return;
    }
    try {
      await setProjectStage(project.id, stage);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const createProject = async (): Promise<void> => {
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
      await refreshProjects();
      toast.notify(`已创建项目「${project.title}」。`, 'success');
      setShowCreate(false);
      setTitle('');
      setGoal('');
      setAccountId('');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      data-testid="page-workspace"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="工作台"
        subtitle={activeAccountId === 'all' ? '全部账号的项目' : '当前账号的项目'}
        actions={
          <>
            <div className="view-toggle">
              <button
                type="button"
                data-testid="view-board"
                className={view === 'board' ? 'is-active' : ''}
                onClick={() => {
                  setView('board');
                }}
              >
                看板
              </button>
              <button
                type="button"
                data-testid="view-list"
                className={view === 'list' ? 'is-active' : ''}
                onClick={() => {
                  setView('list');
                }}
              >
                列表
              </button>
            </div>
            <Button
              variant="primary"
              data-testid="new-project"
              onClick={() => {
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
        {loading ? (
          <EmptyState icon="clock" title="正在载入工作台…" />
        ) : visibleProjects.length === 0 ? (
          <EmptyState
            icon="grid"
            title="还没有项目"
            description="新建一个项目即可开始写稿。账号、人设与目标都是可选的，不会阻塞任何创作流程。"
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setShowCreate(true);
                }}
              >
                <Icon name="plus" size={14} />
                新建第一个项目
              </Button>
            }
          />
        ) : view === 'board' ? (
          <div className="board" data-testid="workspace-board">
            {BOARD_STAGES.map((column) => {
              const projects = visibleProjects.filter((project) => project.stage === column.stage);
              return (
                <div
                  key={column.stage}
                  className={`board-column${overStage === column.stage ? ' is-over' : ''}`}
                  data-testid={`board-column-${column.stage}`}
                  onDragOver={(event: DragEvent<HTMLDivElement>) => {
                    event.preventDefault();
                    setOverStage(column.stage);
                  }}
                  onDragLeave={() => {
                    setOverStage((current) => (current === column.stage ? null : current));
                  }}
                  onDrop={(event: DragEvent<HTMLDivElement>) => {
                    event.preventDefault();
                    setOverStage(null);
                    const id = event.dataTransfer.getData('text/plain');
                    const project = visibleProjects.find((item) => item.id === id);
                    if (project !== undefined) {
                      void changeStage(project, column.stage);
                    }
                  }}
                >
                  <div className="board-column-head">
                    <span className="board-column-title">{column.label}</span>
                    <span className="board-column-count">{projects.length}</span>
                  </div>
                  <div className="board-column-body">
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
                        <div className="project-card-title">{project.title}</div>
                        <div className="project-card-meta">
                          <span className="project-card-tag">{accountName(project.accountId)}</span>
                          <span>{project.charCount} 字</span>
                        </div>
                        <div className="project-card-meta">
                          <span>
                            更新 {formatDateTime(project.scriptUpdatedAt ?? project.updatedAt)}
                          </span>
                        </div>
                        <div className="row">
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid={`project-delete-${project.id}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setDeleteTarget(project);
                            }}
                          >
                            删除
                          </Button>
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
            {visibleProjects.map((project) => (
              <div
                key={project.id}
                className="project-row"
                data-testid={`project-row-${project.id}`}
                onClick={() => {
                  openStudio(project.id);
                }}
              >
                <div className="project-row-title">{project.title}</div>
                <div className="project-row-meta project-card-tag">
                  {accountName(project.accountId)}
                </div>
                <div className="project-row-meta">{project.charCount} 字</div>
                <div className="project-row-meta">
                  更新 {formatDateTime(project.scriptUpdatedAt ?? project.updatedAt)}
                </div>
                <select
                  className="stage-select"
                  data-testid={`stage-select-${project.id}`}
                  value={project.stage}
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                  onChange={(event) => {
                    event.stopPropagation();
                    void changeStage(project, event.target.value as ProjectStage);
                  }}
                  aria-label="修改项目阶段"
                >
                  {BOARD_STAGES.map((option) => (
                    <option key={option.stage} value={option.stage}>
                      {STAGE_LABELS[option.stage]}
                    </option>
                  ))}
                </select>
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid={`project-delete-${project.id}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setDeleteTarget(project);
                  }}
                >
                  删除
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {deleteTarget !== null ? (
        <Modal
          title="删除项目"
          onClose={() => setDeleteTarget(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Button>
              <Button variant="primary" disabled={deleting} onClick={() => void removeProject()}>
                {deleting ? '删除中…' : '确认删除'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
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
            setShowCreate(false);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setShowCreate(false);
                }}
              >
                取消
              </Button>
              <Button
                variant="primary"
                disabled={creating}
                data-testid="create-project-submit"
                onClick={() => {
                  void createProject();
                }}
              >
                {creating ? '创建中…' : '创建项目'}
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
              className="input"
              data-testid="create-project-title"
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
