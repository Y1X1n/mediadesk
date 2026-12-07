import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  MdeskError,
  atomicWriteFile,
  atomicWriteJson,
  redactText,
  resolveAppStateDir,
  toMdeskError,
} from '@mediadesk/core';
import type {
  TaskDto,
  TaskFilterInput,
  TaskLogDto,
  TaskStatus,
  TaskType,
} from '../shared/ipc.js';

export const TASK_HEARTBEAT_MS = 2_000;
export const TASK_STALE_MS = 30_000;
export const SCRIPT_CONCURRENCY = 3;
export const OTHER_CONCURRENCY = 1;

export interface TaskRecord {
  schema_version: 1;
  task_id: string;
  type: TaskType;
  status: TaskStatus;
  progress: number;
  attempts: number;
  max_retries: number;
  account_id: string | null;
  sheet_id: string | null;
  input: Record<string, unknown>;
  result: Record<string, unknown> | null;
  last_error: { code: string; message: string; remediation?: string } | null;
  logs: TaskLogDto[];
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  heartbeat_at: string | null;
}

export interface TaskExecutorContext {
  signal: AbortSignal;
  report(progress: number, event: string, message?: string): Promise<void>;
}

export type TaskExecutor = (
  task: TaskRecord,
  context: TaskExecutorContext,
) => Promise<Record<string, unknown> | void>;

export type TaskExecutorMap = Partial<Record<TaskType, TaskExecutor>>;

export interface TaskQueueOptions {
  root: string;
  appDir?: string;
  executors: TaskExecutorMap;
  now?: () => Date;
  onEvent?: (task: TaskDto) => void;
  heartbeatMs?: number;
  staleMs?: number;
  /** 测试注入：避免启动真实定时器。 */
  autoStart?: boolean;
}

export function tasksDir(appDir?: string): string {
  return join(appDir ?? resolveAppStateDir(), 'tasks');
}

export function taskLogPath(appDir: string, taskId: string): string {
  return join(appDir, 'logs', 'tasks', `${taskId}.jsonl`);
}

function isTaskId(value: unknown): value is string {
  return typeof value === 'string' && /^t_[a-f0-9]{8}$/.test(value);
}

function logLine(level: TaskLogDto['level'], event: string, message: string, now: Date): TaskLogDto {
  return {
    ts: now.toISOString(),
    level,
    event: redactText(event),
    message: redactText(message),
  };
}

function taskId(): string {
  return `t_${randomBytes(4).toString('hex')}`;
}

function toUiError(error: unknown): { code: string; message: string; remediation?: string } {
  const normalized = toMdeskError(error);
  return {
    code: normalized.code,
    message: normalized.message,
    ...(normalized.remediation === undefined ? {} : { remediation: normalized.remediation }),
  };
}

function toDto(task: TaskRecord): TaskDto {
  return {
    taskId: task.task_id,
    type: task.type,
    status: task.status,
    progress: task.progress,
    attempts: task.attempts,
    maxRetries: task.max_retries,
    accountId: task.account_id,
    sheetId: task.sheet_id,
    result: task.result,
    lastError: task.last_error,
    logs: task.logs,
    createdAt: task.created_at,
    startedAt: task.started_at,
    finishedAt: task.finished_at,
  };
}

function emptyRecord(
  type: TaskType,
  input: Record<string, unknown>,
  now: Date,
): TaskRecord {
  return {
    schema_version: 1,
    task_id: taskId(),
    type,
    status: 'queued',
    progress: 0,
    attempts: 0,
    max_retries: 1,
    account_id: typeof input['accountId'] === 'string' ? input['accountId'] : null,
    sheet_id: typeof input['sheetId'] === 'string' ? input['sheetId'] : null,
    input,
    result: null,
    last_error: null,
    logs: [logLine('info', 'queued', '任务已入队', now)],
    created_at: now.toISOString(),
    started_at: null,
    finished_at: null,
    heartbeat_at: null,
  };
}

function isTaskType(value: unknown): value is TaskType {
  return (
    value === 'sheet_new' ||
    value === 'script_generate' ||
    value === 'sheet_select' ||
    value === 'prep_generate'
  );
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return (
    value === 'queued' ||
    value === 'running' ||
    value === 'succeeded' ||
    value === 'failed' ||
    value === 'cancelled'
  );
}

export class TaskQueue {
  private readonly root: string;
  private readonly appDir: string;
  private readonly executors: TaskExecutorMap;
  private readonly now: () => Date;
  private readonly onEvent: ((task: TaskDto) => void) | undefined;
  private readonly heartbeatMs: number;
  private readonly staleMs: number;
  private readonly autoStart: boolean;
  private readonly tasks = new Map<string, TaskRecord>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly runs = new Map<string, { attempt: number; token: string }>();
  private readonly writeChains = new Map<string, Promise<void>>();
  private initialized = false;
  /** 最近一次启动恢复统计（running→failed / queued 保留）。 */
  private recovery: { failedFromRunning: number; queuedKept: number; at: string } | null = null;

  constructor(options: TaskQueueOptions) {
    this.root = options.root;
    this.appDir = options.appDir ?? resolveAppStateDir();
    this.executors = options.executors;
    this.now = options.now ?? (() => new Date());
    this.onEvent = options.onEvent;
    this.heartbeatMs = options.heartbeatMs ?? TASK_HEARTBEAT_MS;
    this.staleMs = options.staleMs ?? TASK_STALE_MS;
    this.autoStart = options.autoStart ?? true;
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await mkdir(tasksDir(this.appDir), { recursive: true });
    let failedFromRunning = 0;
    let queuedKept = 0;
    let files: string[];
    try {
      files = await readdir(tasksDir(this.appDir));
    } catch {
      files = [];
    }
    for (const file of files.filter((name) => /^t_[a-f0-9]{8}\.json$/.test(name))) {
      try {
        const fileTaskId = file.slice(0, -'.json'.length);
        const raw = JSON.parse(
          await readFile(join(tasksDir(this.appDir), file), 'utf8'),
        ) as Partial<TaskRecord>;
        if (
          !isTaskId(raw.task_id) ||
          raw.task_id !== fileTaskId ||
          !isTaskType(raw.type) ||
          !isTaskStatus(raw.status) ||
          typeof raw.progress !== 'number' ||
          typeof raw.created_at !== 'string'
        ) {
          continue;
        }
        const task: TaskRecord = {
          schema_version: 1,
          task_id: raw.task_id,
          type: raw.type,
          status: raw.status,
          progress: raw.progress,
          attempts: typeof raw.attempts === 'number' ? raw.attempts : 0,
          max_retries: typeof raw.max_retries === 'number' ? raw.max_retries : 1,
          account_id: typeof raw.account_id === 'string' ? raw.account_id : null,
          sheet_id: typeof raw.sheet_id === 'string' ? raw.sheet_id : null,
          input: typeof raw.input === 'object' && raw.input !== null ? raw.input : {},
          result: typeof raw.result === 'object' && raw.result !== null ? raw.result : null,
          last_error:
            typeof raw.last_error === 'object' && raw.last_error !== null
              ? (raw.last_error as TaskRecord['last_error'])
              : null,
          logs: Array.isArray(raw.logs) ? (raw.logs as TaskLogDto[]) : [],
          created_at: raw.created_at,
          started_at: typeof raw.started_at === 'string' ? raw.started_at : null,
          finished_at: typeof raw.finished_at === 'string' ? raw.finished_at : null,
          heartbeat_at: typeof raw.heartbeat_at === 'string' ? raw.heartbeat_at : null,
        };
        if (task.status === 'running') {
          // 崩溃/重启后不自动重烧：标记失败，保留输入供人工重试。
          const lastBeat = Date.parse(
            task.heartbeat_at ?? task.started_at ?? task.created_at,
          );
          const stale =
            task.heartbeat_at === null ||
            !Number.isFinite(lastBeat) ||
            this.now().getTime() - lastBeat >= this.staleMs;
          task.status = 'failed';
          task.finished_at = this.now().toISOString();
          task.last_error = {
            code: 'MD_TASK_INTERRUPTED',
            message: stale
              ? '任务心跳超时，未自动重试'
              : '任务在重启时仍在运行，未自动重试',
            remediation: '检查任务输入后点击重试',
          };
          task.logs.push(
            logLine(
              'warn',
              'recovered',
              stale
                ? '检测到心跳超时 running 任务，已标记失败'
                : '检测到重启时 running 任务，已标记失败',
              this.now(),
            ),
          );
          failedFromRunning += 1;
          await this.write(task);
        } else if (task.status === 'queued') {
          queuedKept += 1;
        }
        this.tasks.set(task.task_id, task);
      } catch {
        // 损坏任务文件不阻塞其他任务；保留文件供诊断。
      }
    }
    this.initialized = true;
    this.recovery = { failedFromRunning, queuedKept, at: this.now().toISOString() };
    if (this.autoStart) {
      this.pump();
    }
  }

  private async write(task: TaskRecord): Promise<void> {
    if (!isTaskId(task.task_id)) {
      throw new MdeskError('MD_SCHEMA_INVALID', '任务 ID 非法，拒绝写入', {
        details: { taskId: task.task_id },
      });
    }
    const path = join(tasksDir(this.appDir), `${task.task_id}.json`);
    await mkdir(dirname(path), { recursive: true });
    await atomicWriteJson(path, task);
    const logPath = taskLogPath(this.appDir, task.task_id);
    await mkdir(dirname(logPath), { recursive: true });
    await atomicWriteFile(
      logPath,
      task.logs.length === 0
        ? ''
        : `${task.logs.map((log) => JSON.stringify(log)).join('\n')}\n`,
    );
  }

  private isCurrentRun(
    task: TaskRecord,
    run: { attempt: number; token: string },
  ): boolean {
    const active = this.runs.get(task.task_id);
    return (
      task.attempts === run.attempt &&
      active !== undefined &&
      active.attempt === run.attempt &&
      active.token === run.token
    );
  }

  private async enqueueWrite<T>(taskId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.writeChains.get(taskId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(work);
    const settled = current.then(
      () => undefined,
      () => undefined,
    );
    this.writeChains.set(taskId, settled);
    try {
      return await current;
    } finally {
      if (this.writeChains.get(taskId) === settled) {
        this.writeChains.delete(taskId);
      }
    }
  }

  private emit(task: TaskRecord): void {
    this.onEvent?.(toDto(task));
  }

  private async persist(
    task: TaskRecord,
    run?: { attempt: number; token: string },
    emit = true,
  ): Promise<void> {
    await this.enqueueWrite(task.task_id, async () => {
      if (run !== undefined && !this.isCurrentRun(task, run)) {
        return;
      }
      const snapshot = structuredClone(task) as TaskRecord;
      await this.write(snapshot);
      if (emit) {
        this.emit(snapshot);
      }
    });
  }

  private async updateLog(
    task: TaskRecord,
    level: TaskLogDto['level'],
    event: string,
    message: string,
  ): Promise<void> {
    task.logs.push(logLine(level, event, message, this.now()));
    if (task.logs.length > 200) {
      task.logs = task.logs.slice(-200);
    }
    await this.persist(task);
  }

  async create(type: TaskType, input: Record<string, unknown>): Promise<TaskDto> {
    await this.init();
    if (!isTaskType(type)) {
      throw new MdeskError('MD_SCHEMA_INVALID', '任务类型非法', { details: { type } });
    }
    const task = emptyRecord(type, input, this.now());
    this.tasks.set(task.task_id, task);
    await this.persist(task);
    this.pump();
    return toDto(task);
  }

  /** 最近一次启动恢复统计（首次 init 后可用；未初始化返回 null）。 */
  recoverySummary(): { failedFromRunning: number; queuedKept: number; at: string } | null {
    return this.recovery;
  }

  async list(filter: TaskFilterInput = {}): Promise<TaskDto[]> {
    await this.init();
    await Promise.allSettled([...this.writeChains.values()]);
    return [...this.tasks.values()]
      .filter(
        (task) =>
          (filter.status === undefined || task.status === filter.status) &&
          (filter.type === undefined || task.type === filter.type),
      )
      .sort((left, right) => right.created_at.localeCompare(left.created_at))
      .map(toDto);
  }

  async get(id: string): Promise<TaskDto> {
    await this.init();
    await this.writeChains.get(id)?.catch(() => undefined);
    const task = this.tasks.get(id);
    if (task === undefined) {
      throw new MdeskError('MD_TASK_NOT_FOUND', `任务不存在: ${id}`, {
        details: { taskId: id },
      });
    }
    return toDto(task);
  }

  async cancel(id: string): Promise<TaskDto> {
    await this.init();
    const task = this.tasks.get(id);
    if (task === undefined) {
      throw new MdeskError('MD_TASK_NOT_FOUND', `任务不存在: ${id}`, { details: { taskId: id } });
    }
    if (task.status === 'queued') {
      task.status = 'cancelled';
      task.finished_at = this.now().toISOString();
      task.logs.push(logLine('warn', 'cancelled', '排队任务已取消', this.now()));
      await this.persist(task);
      return toDto(task);
    }
    if (task.status === 'running') {
      this.runs.delete(id);
      task.status = 'cancelled';
      task.finished_at = this.now().toISOString();
      task.logs.push(logLine('warn', 'cancelled', '运行任务已请求取消', this.now()));
      this.controllers.get(id)?.abort();
      await this.persist(task);
      return toDto(task);
    }
    throw new MdeskError('MD_TASK_INVALID', '当前任务不可取消', {
      details: { taskId: id, status: task.status },
    });
  }

  async retry(id: string): Promise<TaskDto> {
    await this.init();
    const task = this.tasks.get(id);
    if (task === undefined) {
      throw new MdeskError('MD_TASK_NOT_FOUND', `任务不存在: ${id}`, { details: { taskId: id } });
    }
    if (task.status !== 'failed' && task.status !== 'cancelled') {
      throw new MdeskError('MD_TASK_INVALID', '仅失败/取消任务可重试', {
        details: { taskId: id, status: task.status },
      });
    }
    if (task.attempts >= task.max_retries) {
      throw new MdeskError('MD_TASK_INVALID', '任务已达到最大重试次数', {
        details: { taskId: id, attempts: task.attempts, maxRetries: task.max_retries },
      });
    }
    this.runs.delete(task.task_id);
    task.attempts += 1;
    task.status = 'queued';
    task.progress = 0;
    task.last_error = null;
    task.result = null;
    task.finished_at = null;
    task.started_at = null;
    task.logs.push(logLine('info', 'retry', '任务重新入队', this.now()));
    await this.persist(task);
    this.pump();
    return toDto(task);
  }

  async exportLogs(format: 'csv' | 'json', taskId?: string): Promise<string> {
    await this.init();
    const tasks =
      taskId === undefined
        ? [...this.tasks.values()]
        : [this.tasks.get(taskId)].filter((task): task is TaskRecord => task !== undefined);
    const rows = tasks.flatMap((task) =>
      task.logs.map((log) => ({
        task_id: task.task_id,
        type: task.type,
        status: task.status,
        ts: log.ts,
        level: log.level,
        event: log.event,
        message: log.message,
      })),
    );
    if (format === 'json') {
      return `${JSON.stringify(rows, null, 2)}\n`;
    }
    const header = ['task_id', 'type', 'status', 'ts', 'level', 'event', 'message'];
    return `${[
      header.join(','),
      ...rows.map((row) =>
        header
          .map((key) => `"${String(row[key as keyof typeof row]).replaceAll('"', '""')}"`)
          .join(','),
      ),
    ].join('\n')}\n`;
  }

  private pump(): void {
    if (!this.autoStart) {
      return;
    }
    const running = [...this.tasks.values()].filter((task) => task.status === 'running');
    let scriptRunning = running.filter((task) => task.type === 'script_generate').length;
    let otherRunning = running.length - scriptRunning;
    const queued = [...this.tasks.values()]
      .filter((task) => task.status === 'queued')
      .sort((left, right) => left.created_at.localeCompare(right.created_at));
    for (const task of queued) {
      if (task.type === 'script_generate') {
        if (scriptRunning >= SCRIPT_CONCURRENCY) {
          continue;
        }
        scriptRunning += 1;
      } else {
        if (otherRunning >= OTHER_CONCURRENCY) {
          continue;
        }
        otherRunning += 1;
      }
      void this.run(task).catch(() => undefined);
    }
  }

  private async run(task: TaskRecord): Promise<void> {
    if (task.status !== 'queued') {
      return;
    }
    const executor = this.executors[task.type];
    if (executor === undefined) {
      task.status = 'failed';
      task.last_error = { code: 'MD_TASK_INVALID', message: '任务执行器未注册' };
      task.finished_at = this.now().toISOString();
      await this.persist(task);
      return;
    }
    const run = { attempt: task.attempts, token: randomBytes(8).toString('hex') };
    this.runs.set(task.task_id, run);
    const controller = new AbortController();
    this.controllers.set(task.task_id, controller);
    task.status = 'running';
    task.started_at = this.now().toISOString();
    task.heartbeat_at = this.now().toISOString();
    task.logs.push(logLine('info', 'started', '任务开始', this.now()));
    await this.persist(task, run);
    const heartbeat = setInterval(() => {
      if (task.status === 'running' && this.isCurrentRun(task, run)) {
        task.heartbeat_at = this.now().toISOString();
        void this.persist(task, run, false).catch(() => undefined);
      }
    }, this.heartbeatMs);
    try {
      const result = await executor(task, {
        signal: controller.signal,
        report: async (progress, event, message) => {
          if (task.status !== 'running' || !this.isCurrentRun(task, run)) {
            return;
          }
          task.progress = Math.max(task.progress, Math.min(100, Math.round(progress)));
          if (message !== undefined) {
            task.logs.push(logLine('info', event, message, this.now()));
          }
          await this.persist(task, run);
        },
      });
      if (this.isCurrentRun(task, run) && task.status === 'running') {
        task.status = 'succeeded';
        task.progress = 100;
        task.finished_at = this.now().toISOString();
        task.result = (result as Record<string, unknown> | undefined) ?? {};
        task.logs.push(logLine('info', 'succeeded', '任务完成', this.now()));
        await this.persist(task, run);
      }
    } catch (error) {
      if (!this.isCurrentRun(task, run)) {
        // 已被取消/重试的新 run 接管，旧 run 不得覆盖终态。
        return;
      }
      if ((task.status as TaskStatus) === 'cancelled' || controller.signal.aborted) {
        task.status = 'cancelled';
        task.finished_at = this.now().toISOString();
        task.logs.push(logLine('warn', 'cancelled', '任务已取消', this.now()));
      } else {
        task.status = 'failed';
        task.finished_at = this.now().toISOString();
        task.last_error = toUiError(error);
        task.logs.push(
          logLine('error', 'failed', `${task.last_error.code}: ${task.last_error.message}`, this.now()),
        );
      }
      await this.persist(task, run);
    } finally {
      clearInterval(heartbeat);
      if (this.controllers.get(task.task_id) === controller) {
        this.controllers.delete(task.task_id);
      }
      if (this.isCurrentRun(task, run)) {
        this.runs.delete(task.task_id);
      }
      this.pump();
    }
  }
}
