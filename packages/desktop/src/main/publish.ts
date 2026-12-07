import { join } from 'node:path';
import { PublishQueue, publishCapabilityMatrix, type PublishCapabilityView } from '@mediadesk/publisher';
import {
  exportTask,
  markManualCompleted,
  readExportManifest,
  readExportText,
  readManualCompletions,
} from '@mediadesk/publisher';
import type {
  PublishCapabilityDto,
  PublishExportDto,
  PublishManualCompleteDto,
  PublishTaskSummaryDto,
} from '../shared/ipc.js';

export interface PublishDataOptions {
  root: string;
  appDir: string;
  now?: () => Date;
}

function toCapabilityDto(view: PublishCapabilityView): PublishCapabilityDto {
  return {
    platform: view.platform,
    label: view.label,
    publish: view.publish,
    metrics: view.metrics,
    requiresQualification: view.requires_qualification,
    requiresOauth: view.requires_oauth,
    exportOnly: view.export_only,
    canDirectPublish: view.can_direct_publish,
    titleLimit: view.title_limit,
    requirements: view.requirements,
    unavailableReason: view.unavailable_reason,
  };
}

/**
 * 桌面发布中心数据层（V22-PUB3）：队列任务列表 + 能力矩阵 + 导出/人工完成。
 * 只做导出包与人工兜底，不做官方直发（PUB2 已合并，另路）。
 */
export class PublishData {
  private readonly root: string;
  private readonly appDir: string;
  private readonly now: () => Date;
  private queue: PublishQueue | undefined;

  constructor(options: PublishDataOptions) {
    this.root = options.root;
    this.appDir = options.appDir;
    this.now = options.now ?? (() => new Date());
  }

  private async queueInstance(): Promise<PublishQueue> {
    if (this.queue === undefined) {
      const queue = new PublishQueue({
        root: this.root,
        appDir: this.appDir,
        now: this.now,
        autoStart: false,
      });
      await queue.init();
      this.queue = queue;
    }
    return this.queue;
  }

  capabilities(): PublishCapabilityDto[] {
    return publishCapabilityMatrix().map(toCapabilityDto);
  }

  async list(): Promise<PublishTaskSummaryDto[]> {
    const queue = await this.queueInstance();
    const [tasks, manual] = await Promise.all([queue.list(), readManualCompletions(this.appDir)]);
    const capabilities = new Map(this.capabilities().map((entry) => [entry.platform, entry]));
    const results: PublishTaskSummaryDto[] = [];
    for (const task of tasks) {
      const capability = capabilities.get(task.platform);
      const exportDir = join(
        this.root,
        'workspaces',
        task.account_id ?? '',
        'exports',
        task.task_id,
      );
      const manifest =
        task.account_id === undefined ? null : await readExportManifest(this.root, task.account_id, task.task_id);
      results.push({
        taskId: task.task_id,
        platform: task.platform,
        label: capability?.label ?? task.platform,
        title: task.title,
        status: task.status,
        adapter: task.adapter,
        exportOnly: capability?.exportOnly ?? true,
        canDirectPublish: capability?.canDirectPublish ?? false,
        titleLimit: capability?.titleLimit ?? 0,
        scheduledAt: task.schedule_at,
        attempts: task.attempts,
        maxAttempts: task.max_attempts,
        error: task.error === null || task.error === undefined ? null : task.error.message,
        exportReady: manifest !== null,
        exportDir: manifest === null ? null : exportDir,
        exportChecksum: manifest?.checksum ?? null,
        manualCompleted: manual[task.task_id] !== undefined,
        manualCompletedAt: manual[task.task_id]?.completed_at ?? null,
      });
    }
    return results;
  }

  async exportTask(input: { taskId: string }): Promise<PublishExportDto> {
    const queue = await this.queueInstance();
    const task = await queue.get(input.taskId);
    const result = await exportTask({ root: this.root, task, now: this.now });
    return {
      taskId: task.task_id,
      exportDir: result.exportDir,
      relativeDir: result.relativeDir,
      files: result.files,
      checksum: result.checksum,
      reused: result.reused,
    };
  }

  /** 导出包文案（标题/描述）供“复制文案”；无导出包返回 null。 */
  async exportText(input: { taskId: string }): Promise<{ title: string; description: string } | null> {
    const queue = await this.queueInstance();
    const task = await queue.get(input.taskId);
    if (task.account_id === undefined) {
      return null;
    }
    return readExportText(this.root, task.account_id, task.task_id);
  }

  async manualComplete(input: { taskId: string; note?: string | undefined }): Promise<PublishManualCompleteDto> {
    const queue = await this.queueInstance();
    await queue.get(input.taskId); // 校验存在性（不存在抛 TASK_NOT_FOUND）
    const result = await markManualCompleted({
      appDir: this.appDir,
      taskId: input.taskId,
      ...(input.note === undefined ? {} : { note: input.note }),
      now: this.now,
    });
    return {
      taskId: result.entry.task_id,
      completed: true,
      completedAt: result.entry.completed_at,
      duplicate: result.duplicate,
    };
  }
}
