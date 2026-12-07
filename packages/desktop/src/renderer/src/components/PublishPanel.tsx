import { useCallback, useEffect, useState } from 'react';
import type { PublishCapabilityDto, PublishTaskSummaryDto, UiError } from '../../../shared/ipc';

const STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
  uncertain: '结果不确定',
};

function errorFromUnknown(error: unknown): UiError {
  return {
    code: 'MD_INTERNAL',
    message: error instanceof Error ? error.message : String(error),
  };
}

/**
 * 发布中心（V22-PUB3）：按平台能力展示官方/导出/不可用；
 * 只做导出包与人工兜底，**小红书/视频号/未获批平台绝不显示可点的“直发”按钮**。
 */
export function PublishPanel() {
  const [capabilities, setCapabilities] = useState<PublishCapabilityDto[]>([]);
  const [tasks, setTasks] = useState<PublishTaskSummaryDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [caps, list] = await Promise.all([
        window.mdesk.publish.capabilities(),
        window.mdesk.publish.list(),
      ]);
      if (!caps.ok) {
        setError(caps.error);
        return;
      }
      setCapabilities(caps.data.capabilities);
      if (!list.ok) {
        setError(list.error);
        return;
      }
      setTasks(list.data.tasks);
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runExport = async (task: PublishTaskSummaryDto): Promise<void> => {
    setBusyTaskId(task.taskId);
    setError(null);
    setMessage(null);
    try {
      const response = await window.mdesk.publish.export({ taskId: task.taskId });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setMessage(
        `导出完成（${response.data.reused ? '复用既有包' : '新建'}）：${response.data.relativeDir}；校验和 ${response.data.checksum.slice(0, 12)}…`,
      );
      await load();
    } catch (caught) {
      setError(errorFromUnknown(caught));
    } finally {
      setBusyTaskId(null);
    }
  };

  const copyText = async (task: PublishTaskSummaryDto): Promise<void> => {
    const response = await window.mdesk.publish.exportText({ taskId: task.taskId });
    if (!response.ok) {
      setError(response.error);
      return;
    }
    if (response.data === null) {
      setError({ code: 'MD_PUBLISH_EXPORT_FAILED', message: '尚无导出包，请先导出' });
      return;
    }
    await window.mdesk.clipboard.write({
      text: `${response.data.title}\n\n${response.data.description}`,
    });
    setMessage(`已复制文案（${task.label}）`);
  };

  const reveal = async (task: PublishTaskSummaryDto): Promise<void> => {
    const response = await window.mdesk.publish.reveal({ taskId: task.taskId });
    if (!response.ok) {
      setError(response.error);
      return;
    }
    setMessage(response.data.opened ? '已打开导出目录' : '无法自动打开目录，请手动前往导出路径');
  };

  const manualComplete = async (task: PublishTaskSummaryDto): Promise<void> => {
    setBusyTaskId(task.taskId);
    setError(null);
    try {
      const response = await window.mdesk.publish.manualComplete({ taskId: task.taskId });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setMessage(
        `已标记人工完成（${task.label}）${response.data.duplicate ? '；此前已标记（幂等）' : ''}`,
      );
      await load();
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <section className="publish-panel" data-testid="publish-page" aria-label="发布中心">
      <div className="panel-heading">
        <h2>发布中心</h2>
        <span className="panel-hint">导出包 + 人工发布兜底；不提供网页自动化或未获批直发</span>
        <button type="button" className="text-button" data-testid="publish-refresh" onClick={() => void load()}>
          刷新
        </button>
      </div>

      {error !== null && (
        <div className="error-panel" role="alert" data-testid="publish-error">
          <code className="error-code">{error.code}</code>
          <p className="error-message">{error.message}</p>
          {error.remediation !== undefined && <p className="error-hint">修复建议：{error.remediation}</p>}
        </div>
      )}
      {message !== null && (
        <p className="form-hint" data-testid="publish-message">
          {message}
        </p>
      )}

      <div className="panel-heading">
        <h3>平台能力</h3>
        <span className="panel-hint">{capabilities.length} 个平台</span>
      </div>
      <table className="publish-capabilities" data-testid="publish-capabilities">
        <thead>
          <tr>
            <th>平台</th>
            <th>发布方式</th>
            <th>资质</th>
            <th>OAuth</th>
            <th>标题上限</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          {capabilities.map((capability) => (
            <tr key={capability.platform} data-testid="publish-capability" data-platform={capability.platform}>
              <td>{capability.label}</td>
              <td>
                <span
                  className={`status-badge${
                    capability.publish === 'official_api'
                      ? ' success'
                      : capability.publish === 'none'
                        ? ' danger'
                        : ''
                  }`}
                  data-testid="publish-capability-mode"
                >
                  {capability.publish === 'official_api'
                    ? '官方直发（需授权）'
                    : capability.publish === 'none'
                      ? '不可用'
                      : '仅导出包'}
                </span>
              </td>
              <td>{capability.requiresQualification ? '需企业资质' : '—'}</td>
              <td>{capability.requiresOauth ? '需 OAuth' : '—'}</td>
              <td>{capability.titleLimit}</td>
              <td className="muted">{capability.requirements.join('；')}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="panel-heading">
        <h3>发布任务</h3>
        <span className="panel-hint">{tasks.length} 个任务</span>
      </div>
      {loading ? (
        <p className="muted" data-testid="publish-loading">加载中…</p>
      ) : tasks.length === 0 ? (
        <p className="muted" data-testid="publish-empty">
          暂无发布任务；在 CLI/流水线入队后刷新（本页只做导出与人工兜底）。
        </p>
      ) : (
        <ul className="publish-tasks" data-testid="publish-tasks">
          {tasks.map((task) => (
            <li
              key={task.taskId}
              className="publish-task"
              data-testid="publish-task"
              data-task-id={task.taskId}
              data-platform={task.platform}
            >
              <div className="publish-task-head">
                <strong>{task.label}</strong>
                <code>{task.taskId}</code>
                <span className="status-badge">{STATUS_LABELS[task.status] ?? task.status}</span>
                <span className="muted">{task.exportOnly ? '仅导出包' : '官方适配器'}</span>
                {task.manualCompleted && (
                  <span className="status-badge success" data-testid="publish-manual-done">
                    人工完成
                  </span>
                )}
              </div>
              <p className="publish-task-title">{task.title}</p>
              <p className="muted">
                计划 {task.scheduledAt.slice(0, 16).replace('T', ' ')} · 标题上限 {task.titleLimit} 字
                {task.exportReady ? ' · 导出包已就绪' : ' · 未导出'}
                {task.error === null ? '' : ` · 失败：${task.error}`}
              </p>
              <div className="publish-task-actions">
                {/* 官方直发：仅在 canDirectPublish 时显示（PUB2 另行接入）；导出-only 平台绝不显示。 */}
                {task.canDirectPublish && (
                  <button type="button" className="secondary-button" data-testid="publish-direct-button" disabled>
                    官方直发（待 PUB2 接线）
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  data-testid="publish-export-button"
                  disabled={busyTaskId === task.taskId}
                  onClick={() => void runExport(task)}
                >
                  {task.exportReady ? '重新校验导出包' : '生成导出包'}
                </button>
                <button
                  type="button"
                  className="text-button"
                  data-testid="publish-copy-button"
                  disabled={!task.exportReady}
                  onClick={() => void copyText(task)}
                >
                  复制文案
                </button>
                <button
                  type="button"
                  className="text-button"
                  data-testid="publish-reveal-button"
                  disabled={!task.exportReady}
                  onClick={() => void reveal(task)}
                >
                  打开目录
                </button>
                <button
                  type="button"
                  className="text-button"
                  data-testid="publish-manual-button"
                  disabled={busyTaskId === task.taskId || task.manualCompleted}
                  onClick={() => void manualComplete(task)}
                >
                  {task.manualCompleted ? '已人工完成' : '标记人工完成'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
