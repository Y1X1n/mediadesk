import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  MdeskError,
  PUBLISH_STATUSES,
  atomicWriteJson,
  resolveSheetPath,
  resolveWorkspacePath,
  parsePublishTask,
  redactText,
  resolveAppStateDir,
  type PublishAdapterKind,
  type PublishPlatform,
  type PublishStatus,
  type PublishTask,
  type PublishTaskError,
} from '@mediadesk/core';
import { capabilityFor, createFixtureAdapter, type CapabilityOptions, type FixtureAdapterOptions } from './adapters.js';
import {
  publishError,
  PUBLISH_INVALID,
  PUBLISH_MEDIA_MISSING,
  PUBLISH_TASK_INVALID,
  PUBLISH_TASK_NOT_FOUND,
  PUBLISH_TITLE_TOO_LONG,
} from './errors.js';
import type { AdapterPrepareInput, PublishAdapter } from './types.js';

export const PUBLISH_RETRY_DELAYS_MS = [60_000, 300_000, 900_000] as const;
export const PUBLISH_MAX_ATTEMPTS = 3;
export const PUBLISH_PARALLEL_LIMIT = 3;

export interface PublishTaskInput {
  platform: PublishPlatform;
  platformAccountId?: string;
  accountId?: string;
  sheetId?: string;
  title: string;
  body: string;
  tags: string[];
  cover16x9: string;
  cover3x4: string;
  video: string;
  original: boolean;
  collection?: string | null;
  section?: string | null;
  scheduleAt: string;
  timezone: string;
  contentHash: string;
  adapter?: PublishAdapterKind;
  maxAttempts?: number;
}

export interface PublishQueueOptions extends CapabilityOptions {
  appDir?: string;
  /** 工作区根：用于把契约相对路径解析为绝对路径做存在性检查（经 path-guard）。 */
  root?: string;
  now?: () => Date;
  /** 注入适配器工厂；默认按平台生成 fixture 适配器（不发真实请求）。 */
  adapterFactory?: (platform: PublishPlatform, kind: PublishAdapterKind) => PublishAdapter;
  fixtureFailures?: Partial<Record<PublishPlatform, FixtureAdapterOptions['failWith']>>;
  /** 文件系统存在性检查；测试可注入以跳过真实媒体。 */
  fileExists?: (path: string) => Promise<boolean>;
  /** 自动启动定时器（默认真实调度）；测试可关。 */
  autoStart?: boolean;
  /** 退避序列（毫秒）；默认 PUBLISH_RETRY_DELAYS_MS（1m/5m/15m），测试可注入短序列。 */
  retryDelaysMs?: readonly number[];
}

function tasksDir(appDir?: string): string {
  return join(appDir ?? resolveAppStateDir(), 'publish', 'tasks');
}

function taskPath(appDir: string, taskId: string): string {
  if (!/^pt_[a-f0-9]{8}$/.test(taskId)) {
    throw publishError(PUBLISH_TASK_INVALID, 'task_id 非法', { details: { task_id: taskId } });
  }
  return join(tasksDir(appDir), `${taskId}.json`);
}

function newTaskId(): string {
  return `pt_${randomBytes(4).toString('hex')}`;
}

/** 幂等键：sha256(platform + account + content_hash + schedule_at + title)。 */
export function idempotencyKey(input: {
  platform: PublishPlatform;
  accountId: string;
  contentHash: string;
  scheduleAt: string;
  title: string;
}): string {
  return createHash('sha256')
    .update(
      `${input.platform}
${input.accountId}
${input.contentHash}
${input.scheduleAt}
${input.title}`,
    )
    .digest('hex');
}

function isRetryable(error: MdeskError): boolean {
  const details = error.details as { retryable?: unknown } | undefined;
  if (details?.retryable === true) {
    return true;
  }
  return error.code === 'MD_PUBLISH_RATE_LIMITED' || error.code === 'MD_PUBLISH_EXPORT_FAILED';
}

export interface PublishRunResult {
  task: PublishTask;
  adapter: PublishAdapterKind;
  attempted: boolean;
}

export interface PublishTickOptions {
  /** 仅执行 schedule_at ≤ now 的任务；默认按 now()。 */
  onlyDue?: boolean;
}

export class PublishQueue {
  private readonly appDir: string;
  private readonly now: () => Date;
  private readonly options: PublishQueueOptions;
  private readonly tasks = new Map<string, PublishTask>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private initialized = false;

  constructor(options: PublishQueueOptions = {}) {
    this.options = options;
    this.appDir = options.appDir ?? resolveAppStateDir();
    this.now = options.now ?? (() => new Date());
  }

  private adapterFor(platform: PublishPlatform, kind: PublishAdapterKind): PublishAdapter {
    if (this.options.adapterFactory !== undefined) {
      return this.options.adapterFactory(platform, kind);
    }
    const failure = this.options.fixtureFailures?.[platform];
    return createFixtureAdapter({
      platform,
      kind,
      ...(failure === undefined ? {} : { failWith: failure }),
      ...(this.options.titleLimits?.[platform] === undefined
        ? {}
        : { titleLimit: this.options.titleLimits[platform] as number }),
    });
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    const dir = tasksDir(this.appDir);
    await mkdir(dir, { recursive: true });
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      entries = [];
    }
    for (const entry of entries.sort()) {
      if (!/^pt_[a-f0-9]{8}\.json$/.test(entry)) {
        continue;
      }
      try {
        const task = parsePublishTask(JSON.parse(await readFile(join(dir, entry), 'utf8')) as unknown);
        this.tasks.set(task.task_id, task);
      } catch {
        // 损坏任务跳过；不阻断队列加载。
      }
    }
    // 重启恢复：为已持久化的待重试任务重新装载定时器。
    this.restoreRetryTimers();
  }

  private async persist(task: PublishTask): Promise<void> {
    await mkdir(dirname(taskPath(this.appDir, task.task_id)), { recursive: true });
    await atomicWriteJson(taskPath(this.appDir, task.task_id), task);
  }

  /** 媒体路径在契约中是工作区相对路径；存在性检查经 path-guard 解析，测试可注入。 */
  private async fileExists(relativePath: string, accountId?: string, sheetId?: string): Promise<boolean> {
    if (this.options.fileExists !== undefined) {
      return this.options.fileExists(relativePath);
    }
    if (this.options.root === undefined) {
      return false;
    }
    let absolute: string;
    try {
      absolute =
        accountId !== undefined && sheetId !== undefined
          ? resolveSheetPath(this.options.root, accountId, sheetId, relativePath, 'publish_media')
          : resolveWorkspacePath(this.options.root, relativePath, 'publish_media');
    } catch {
      return false;
    }
    try {
      return (await stat(absolute)).isFile();
    } catch {
      return false;
    }
  }

  /** 入队：校验标题/媒体/双封面/时间；幂等键相同则返回已存在任务（不重复发布）。 */
  async enqueue(input: PublishTaskInput): Promise<{ task: PublishTask; duplicate: boolean }> {
    await this.init();
    const capability = capabilityFor(input.platform, this.options);
    if (capability.adapter === 'none') {
      throw publishError('MD_PUBLISH_ADAPTER_UNAVAILABLE', '平台不可用', {
        details: { platform: input.platform },
      });
    }
    const titleLength = Array.from(input.title).length;
    if (titleLength > capability.titleLimit) {
      throw publishError(PUBLISH_TITLE_TOO_LONG, '标题超出平台上限', {
        remediation: `缩短到 ${String(capability.titleLimit)} 字以内`,
        details: { platform: input.platform, length: titleLength, limit: capability.titleLimit },
      });
    }
    if (!capability.supports.video) {
      throw publishError(PUBLISH_MEDIA_MISSING, '该平台不支持视频', {
        details: { platform: input.platform },
      });
    }
    for (const [field, path] of [
      ['video', input.video],
      ['cover_16x9', input.cover16x9],
      ['cover_3x4', input.cover3x4],
    ] as const) {
      if (!(await this.fileExists(path, input.accountId, input.sheetId))) {
        throw publishError(PUBLISH_MEDIA_MISSING, `缺少媒体文件：${field}`, {
          remediation: '先生成成片与双封面',
          details: { field, path },
        });
      }
    }
    if (input.original && !capability.supports.original) {
      throw publishError(PUBLISH_INVALID, '该平台不支持原创声明', {
        details: { platform: input.platform },
      });
    }
    if (input.collection != null && !capability.supports.collection) {
      throw publishError(PUBLISH_INVALID, '该平台不支持合集', {
        details: { platform: input.platform },
      });
    }
    if (input.section != null && !capability.supports.section) {
      throw publishError(PUBLISH_INVALID, '该平台不支持分区', {
        details: { platform: input.platform },
      });
    }
    if (Number.isNaN(Date.parse(input.scheduleAt))) {
      throw publishError(PUBLISH_INVALID, 'schedule_at 非法', {
        details: { field: 'schedule_at' },
      });
    }
    const accountId = input.accountId ?? input.platformAccountId ?? 'acc_default';
    const key = idempotencyKey({
      platform: input.platform,
      accountId,
      contentHash: input.contentHash,
      scheduleAt: input.scheduleAt,
      title: input.title,
    });
    const existing = [...this.tasks.values()].find((task) => task.idempotency_key === key);
    if (existing !== undefined) {
      return { task: existing, duplicate: true };
    }
    const stamp = this.now().toISOString();
    const maxAttempts = Math.min(Math.max(input.maxAttempts ?? PUBLISH_MAX_ATTEMPTS, 1), 3);
    const task = parsePublishTask({
      schema_version: 1,
      task_id: newTaskId(),
      platform: input.platform,
      ...(input.platformAccountId === undefined
        ? {}
        : { platform_account_id: input.platformAccountId }),
      ...(input.accountId === undefined ? {} : { account_id: input.accountId }),
      ...(input.sheetId === undefined ? {} : { sheet_id: input.sheetId }),
      adapter: input.adapter ?? capability.adapter,
      title: input.title,
      body: input.body,
      tags: input.tags,
      cover_16x9: input.cover16x9,
      cover_3x4: input.cover3x4,
      video: input.video,
      original: input.original,
      collection: input.collection ?? null,
      section: input.section ?? null,
      schedule_at: input.scheduleAt,
      timezone: input.timezone,
      content_hash: input.contentHash,
      idempotency_key: key,
      status: 'queued',
      attempts: 0,
      max_attempts: maxAttempts,
      created_at: stamp,
      updated_at: stamp,
    });
    this.tasks.set(task.task_id, task);
    await this.persist(task);
    return { task, duplicate: false };
  }

  async list(): Promise<PublishTask[]> {
    await this.init();
    return [...this.tasks.values()].sort((left, right) =>
      left.created_at.localeCompare(right.created_at),
    );
  }

  async get(taskId: string): Promise<PublishTask> {
    await this.init();
    if (!/^pt_[a-f0-9]{8}$/.test(taskId)) {
      throw publishError(PUBLISH_TASK_INVALID, 'task_id 非法', { details: { task_id: taskId } });
    }
    const task = this.tasks.get(taskId);
    if (task === undefined) {
      throw publishError(PUBLISH_TASK_NOT_FOUND, `发布任务不存在: ${taskId}`, {
        details: { task_id: taskId },
      });
    }
    return task;
  }

  private async update(
    task: PublishTask,
    patch: Partial<PublishTask>,
  ): Promise<PublishTask> {
    const next = parsePublishTask({ ...task, ...patch, updated_at: this.now().toISOString() });
    this.tasks.set(next.task_id, next);
    await this.persist(next);
    return next;
  }

  /** 取消：queued 直接取消；running 不可取消（返回 MD_PUBLISH_TASK_INVALID）。 */
  async cancel(taskId: string): Promise<PublishTask> {
    const task = await this.get(taskId);
    if (task.status !== 'queued') {
      throw publishError(PUBLISH_TASK_INVALID, '仅排队任务可取消', {
        details: { task_id: taskId, status: task.status },
      });
    }
    return this.update(task, { status: 'cancelled', finished_at: this.now().toISOString() });
  }

  /** 手动重试：仅 failed 且未达上限；uncertain 需人工核对，禁止自动/手动盲重试。 */
  async retry(taskId: string): Promise<PublishTask> {
    const task = await this.get(taskId);
    if (task.status === 'uncertain') {
      throw publishError(PUBLISH_TASK_INVALID, 'uncertain 任务需人工核对后重建，不自动重试', {
        details: { task_id: taskId },
      });
    }
    if (task.status !== 'failed') {
      throw publishError(PUBLISH_TASK_INVALID, '仅失败任务可重试', {
        details: { task_id: taskId, status: task.status },
      });
    }
    if (task.attempts >= task.max_attempts) {
      throw publishError(PUBLISH_TASK_INVALID, '任务已达最大重试次数', {
        details: { task_id: taskId, attempts: task.attempts, max: task.max_attempts },
      });
    }
    return this.update(task, {
      status: 'queued',
      error: null,
      started_at: null,
      finished_at: null,
      next_retry_at: null,
    });
  }

  private buildInput(task: PublishTask): AdapterPrepareInput {
    return {
      platform: task.platform,
      title: task.title,
      body: task.body,
      tags: task.tags,
      video: task.video,
      cover16x9: task.cover_16x9,
      cover3x4: task.cover_3x4,
      original: task.original,
      collection: task.collection ?? null,
      section: task.section ?? null,
      scheduleAt: task.schedule_at,
      timezone: task.timezone,
      idempotencyKey: task.idempotency_key,
    };
  }

  /** 执行单个任务（fixture）：attempts+1 → prepare → publish → 状态机。 */
  async runTask(taskId: string): Promise<PublishRunResult> {
    const task = await this.get(taskId);
    if (task.status !== 'queued') {
      throw publishError(PUBLISH_TASK_INVALID, '仅 queued 任务可执行', {
        details: { task_id: taskId, status: task.status },
      });
    }
    const attempts = task.attempts + 1;
    let running = await this.update(task, {
      status: 'running',
      attempts,
      started_at: this.now().toISOString(),
    });
    const adapter = this.adapterFor(running.platform, running.adapter);
    const input = this.buildInput(running);
    try {
      await adapter.prepare(input);
      const result = await adapter.publish(input);
      if (result.status === 'uncertain') {
        running = await this.update(running, {
          status: 'uncertain',
          external_id: result.externalId,
          finished_at: this.now().toISOString(),
          next_retry_at: null,
        });
        return { task: running, adapter: running.adapter, attempted: true };
      }
      running = await this.update(running, {
        status: 'succeeded',
        external_id: result.externalId,
        finished_at: this.now().toISOString(),
        next_retry_at: null,
      });
      return { task: running, adapter: running.adapter, attempted: true };
    } catch (error) {
      const normalized =
        error instanceof MdeskError
          ? error
          : publishError(PUBLISH_INVALID, '发布失败', { cause: error });
      const retryable = isRetryable(normalized);
      const canRetry = retryable && attempts < running.max_attempts;
      const taskError: PublishTaskError = {
        code: normalized.code,
        message: redactText(normalized.message),
        ...(normalized.remediation === undefined
          ? {}
          : { remediation: redactText(normalized.remediation) }),
        retryable,
      };
      // 可重试时写入 next_retry_at（落盘），保证定时器/重启都能据此恢复。
      const nextRetryAt = canRetry
        ? new Date(this.now().getTime() + this.retryDelay(attempts - 1)).toISOString()
        : null;
      running = await this.update(running, {
        status: 'failed',
        error: taskError,
        finished_at: this.now().toISOString(),
        next_retry_at: nextRetryAt,
      });
      if (canRetry) {
        this.scheduleRetry(running.task_id, attempts - 1);
      }
      return { task: running, adapter: running.adapter, attempted: true };
    }
  }

  /** 退避时长（毫秒）：默认 1m/5m/15m；测试可注入短序列。 */
  private retryDelay(delayIndex: number): number {
    const delays = this.options.retryDelaysMs ?? PUBLISH_RETRY_DELAYS_MS;
    const index = Math.min(Math.max(delayIndex, 0), delays.length - 1);
    return delays[index] as number;
  }

  /**
   * 指数退避重试（默认 1m/5m/15m）；仅可重试错误；最多 3 次。
   * 定时器到期执行 runDue，后者会把到期 failed 任务重新入队并执行。
   */
  private scheduleRetry(taskId: string, delayIndex: number): void {
    if (this.options.autoStart === false) {
      return;
    }
    this.armRetryTimer(taskId, this.retryDelay(delayIndex));
  }

  private armRetryTimer(taskId: string, delayMs: number): void {
    const existing = this.timers.get(taskId);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      this.timers.delete(taskId);
      void this.runDue().catch(() => undefined);
    }, Math.max(0, delayMs));
    timer.unref?.();
    this.timers.set(taskId, timer);
  }

  /** 重启恢复：为持久化的待重试任务重新装载定时器（到期立即触发）。 */
  private restoreRetryTimers(): void {
    if (this.options.autoStart === false) {
      return;
    }
    const nowMs = this.now().getTime();
    for (const task of this.tasks.values()) {
      if (task.status !== 'failed' || task.next_retry_at == null) {
        continue;
      }
      if (task.attempts >= task.max_attempts || task.error?.retryable !== true) {
        continue;
      }
      const at = Date.parse(task.next_retry_at);
      if (!Number.isFinite(at)) {
        continue;
      }
      this.armRetryTimer(task.task_id, at - nowMs);
    }
  }

  /**
   * 调度一轮：执行到期的 queued 任务，以及到期且可自动重试的 failed 任务
   * （failed + retryable + attempts < max_attempts + next_retry_at ≤ now）。
   * 自动重试先 retry（queued）再 runTask；并行上限 ≤3。
   */
  async runDue(options: PublishTickOptions = {}): Promise<PublishTask[]> {
    await this.init();
    const nowMs = this.now().getTime();
    const tasks = [...this.tasks.values()];
    const isDue = (task: PublishTask): boolean =>
      options.onlyDue === false || Date.parse(task.schedule_at) <= nowMs;
    const queued = tasks.filter((task) => task.status === 'queued' && isDue(task));
    const retryDue = tasks.filter((task) => {
      if (task.status !== 'failed' || task.error?.retryable !== true) {
        return false;
      }
      if (task.attempts >= task.max_attempts || task.next_retry_at == null) {
        return false;
      }
      const at = Date.parse(task.next_retry_at);
      return Number.isFinite(at) && (options.onlyDue === false || at <= nowMs);
    });
    const due = [...queued, ...retryDue]
      .sort((left, right) =>
        (left.next_retry_at ?? left.schedule_at).localeCompare(
          right.next_retry_at ?? right.schedule_at,
        ),
      )
      .slice(0, PUBLISH_PARALLEL_LIMIT);
    const results: PublishTask[] = [];
    for (const task of due) {
      let runnable = task;
      if (task.status === 'failed') {
        runnable = await this.retry(task.task_id);
      }
      const result = await this.runTask(runnable.task_id);
      results.push(result.task);
    }
    return results;
  }

  /** 状态回读（fixture）。 */
  async readStatus(taskId: string): Promise<{ task: PublishTask; status: string; readbackUrl?: string }> {
    const task = await this.get(taskId);
    if (task.external_id == null) {
      return { task, status: task.status };
    }
    const adapter = this.adapterFor(task.platform, task.adapter);
    const status = await adapter.status(task.external_id);
    return {
      task,
      status: status.status,
      ...(status.readbackUrl === undefined ? {} : { readbackUrl: status.readbackUrl }),
    };
  }

  /** 清理定时器（测试/退出）。 */
  dispose(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  /** 仅测试：清空任务（不影响磁盘）。 */
  async clearForTest(): Promise<void> {
    this.tasks.clear();
    await rm(tasksDir(this.appDir), { recursive: true, force: true });
  }
}

export type { PublishStatus };
export const PUBLISH_STATUS_LIST = PUBLISH_STATUSES;
