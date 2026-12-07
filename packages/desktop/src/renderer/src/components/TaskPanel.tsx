import { useMemo, useState } from 'react';
import type { CrashSummaryDto, RecoverySummaryDto, TaskDto, TaskStatus } from '../../../shared/ipc';

interface Props {
  tasks: TaskDto[];
  selectedTaskId: string | null;
  onSelect(task: TaskDto): void;
  onCancel(task: TaskDto): void;
  onRetry(task: TaskDto): void;
  recovery?: RecoverySummaryDto | null;
  crashNotice?: CrashSummaryDto | null;
  onDismissCrash?: () => void;
}

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队',
  running: '运行中',
  succeeded: '成功',
  failed: '失败',
  cancelled: '取消',
};

export function TaskPanel({
  tasks,
  selectedTaskId,
  onSelect,
  onCancel,
  onRetry,
  recovery = null,
  crashNotice = null,
  onDismissCrash,
}: Props) {
  const [filter, setFilter] = useState<'all' | TaskStatus>('all');
  const visible = useMemo(
    () => tasks.filter((task) => filter === 'all' || task.status === filter),
    [tasks, filter],
  );
  const selected = tasks.find((task) => task.taskId === selectedTaskId) ?? null;

  const exportLogs = async (format: 'csv' | 'json'): Promise<void> => {
    const result = await window.mdesk.tasks.export({
      format,
      ...(selected === null ? {} : { taskId: selected.taskId }),
    });
    if (!result.ok) {
      return;
    }
    const blob = new Blob([result.data.content], { type: format === 'json' ? 'application/json' : 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mdesk-task-logs.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="task-panel" data-testid="task-panel" aria-label="任务与日志">
      <div className="panel-heading">
        <h3>任务与日志</h3>
        <div className="task-actions">
          <button type="button" className="text-button" data-testid="task-export-json" onClick={() => void exportLogs('json')}>导出 JSON</button>
          <button type="button" className="text-button" data-testid="task-export-csv" onClick={() => void exportLogs('csv')}>导出 CSV</button>
        </div>
      </div>
      {crashNotice !== null && (
        <div className="error-panel" role="alert" data-testid="crash-notice">
          <strong>上次异常退出</strong>
          <p className="muted">
            {crashNotice.at.slice(0, 19).replace('T', ' ')} · {crashNotice.kind} · {crashNotice.message}
          </p>
          <p className="muted">{crashNotice.hint}</p>
          {onDismissCrash !== undefined && (
            <button type="button" className="text-button" data-testid="crash-dismiss" onClick={onDismissCrash}>
              知道了
            </button>
          )}
        </div>
      )}
      {recovery !== null && (
        <p className="form-hint" data-testid="recovery-summary">
          启动恢复：running 标记失败 {recovery.failedFromRunning} 条（需重试）· queued 保留 {recovery.queuedKept} 条
        </p>
      )}
      <label className="task-filter">
        筛选
        <select data-testid="task-filter" value={filter} onChange={(event) => setFilter(event.target.value as 'all' | TaskStatus)}>
          <option value="all">全部</option>
          <option value="queued">排队</option>
          <option value="running">运行中</option>
          <option value="succeeded">成功</option>
          <option value="failed">失败</option>
          <option value="cancelled">取消</option>
        </select>
      </label>
      <ul className="task-list">
        {visible.length === 0 ? <li className="muted" data-testid="task-empty">暂无任务</li> : visible.slice(0, 10).map((task) => (
          <li key={task.taskId}>
            <button
              type="button"
              className={`task-row${task.taskId === selectedTaskId ? ' selected' : ''}`}
              data-testid="task-item"
              data-task-id={task.taskId}
              data-status={task.status}
              onClick={() => onSelect(task)}
            >
              <span className="task-type">{task.type}</span>
              <span className={`task-status status-${task.status}`}>{STATUS_LABEL[task.status]}</span>
              {task.logs.some((log) => log.event === 'recovered') && (
                <span className="waiting-badge" data-testid="task-recovered-badge">已恢复</span>
              )}
              <progress max={100} value={task.progress} aria-label={`${task.taskId} 进度`} />
              <span className="task-progress">{task.progress}%</span>
            </button>
            <div className="task-row-actions">
              {(task.status === 'queued' || task.status === 'running') && (
                <button type="button" className="text-button" data-testid="task-cancel" onClick={() => onCancel(task)}>取消</button>
              )}
              {(task.status === 'failed' || task.status === 'cancelled') && task.attempts < task.maxRetries && (
                <button type="button" className="text-button" data-testid="task-retry" onClick={() => onRetry(task)}>重试</button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {selected !== null && (
        <div className="task-logs" data-testid="task-logs">
          <div className="task-logs-title">日志 · {selected.taskId}</div>
          {selected.logs.length === 0 ? <p className="muted">暂无日志</p> : selected.logs.slice(-12).map((log) => (
            <div className="task-log-line" key={`${log.ts}-${log.event}`}>
              <span className={`log-level log-${log.level}`}>{log.level}</span>
              <span>{log.event}</span>
              <span className="muted">{log.message}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
