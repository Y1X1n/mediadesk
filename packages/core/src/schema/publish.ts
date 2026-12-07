import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
} from './common.js';

export const PUBLISH_PLATFORMS = [
  'douyin',
  'xiaohongshu',
  'wechat_channels',
  'bilibili',
  'youtube',
  'x',
] as const;
export type PublishPlatform = (typeof PUBLISH_PLATFORMS)[number];

export const PUBLISH_PLATFORM_LABELS: Record<PublishPlatform, string> = {
  douyin: '抖音',
  xiaohongshu: '小红书',
  wechat_channels: '视频号',
  bilibili: 'B 站',
  youtube: 'YouTube',
  x: 'X',
};

/** 标题上限（初始默认，上线前按官方规则复核；可被 config 覆盖）。 */
export const PUBLISH_DEFAULT_TITLE_LIMITS: Record<PublishPlatform, number> = {
  douyin: 30,
  xiaohongshu: 20,
  wechat_channels: 16,
  bilibili: 80,
  youtube: 100,
  x: 280,
};

export const PUBLISH_ADAPTER_KINDS = ['official_api', 'export_package', 'none'] as const;
export type PublishAdapterKind = (typeof PUBLISH_ADAPTER_KINDS)[number];

export const PUBLISH_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'uncertain',
] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export const PUBLISH_TASK_ID_PATTERN = /^pt_[a-f0-9]{8}$/;
export const PUBLISH_CONTENT_HASH_PATTERN = /^[a-f0-9]{64}$/;
export const PUBLISH_IDEMPOTENCY_PATTERN = /^[a-f0-9]{64}$/;

const publishErrorSchema = z
  .object({
    code: z.string().min(1).max(100),
    message: z.string().min(1).max(1000),
    remediation: z.string().max(1000).optional(),
    /** 可重试标记（网络/5xx/429）；认证/400 为 false。 */
    retryable: z.boolean(),
  })
  .strict();

export const publishTaskSchema = z
  .object({
    schema_version: schemaVersionSchema,
    task_id: z.string().regex(PUBLISH_TASK_ID_PATTERN, {
      message: 'task_id 必须匹配 ^pt_[a-f0-9]{8}$',
    }),
    platform: z.enum(PUBLISH_PLATFORMS),
    platform_account_id: z.string().regex(/^pa_[a-f0-9]{8}$/).optional(),
    account_id: accountIdSchema.optional(),
    sheet_id: z.string().max(40).optional(),
    adapter: z.enum(PUBLISH_ADAPTER_KINDS),
    title: z.string().min(1).max(300),
    body: z.string().min(1).max(20_000),
    tags: z.array(z.string().min(1).max(40)).max(30),
    cover_16x9: relativePathSchema,
    cover_3x4: relativePathSchema,
    video: relativePathSchema,
    original: z.boolean(),
    collection: z.string().max(100).nullable().optional(),
    section: z.string().max(100).nullable().optional(),
    schedule_at: isoUtcSchema,
    timezone: z.string().min(1).max(64),
    content_hash: z.string().regex(PUBLISH_CONTENT_HASH_PATTERN),
    idempotency_key: z.string().regex(PUBLISH_IDEMPOTENCY_PATTERN),
    status: z.enum(PUBLISH_STATUSES),
    attempts: z.number().int().min(0).max(3),
    max_attempts: z.number().int().min(1).max(3),
    external_id: z.string().max(200).nullable().optional(),
    error: publishErrorSchema.nullable().optional(),
    export_dir: relativePathSchema.nullable().optional(),
    created_at: isoUtcSchema,
    started_at: isoUtcSchema.nullable().optional(),
    finished_at: isoUtcSchema.nullable().optional(),
    /** 自动重试到期时间（failed + 可重试时写入；成功/取消/耗尽后为 null）。 */
    next_retry_at: isoUtcSchema.nullable().optional(),
    updated_at: isoUtcSchema,
  })
  .strict()
  .superRefine((task, ctx) => {
    if (task.attempts > task.max_attempts) {
      ctx.addIssue({
        code: 'custom',
        message: 'attempts 不得超过 max_attempts',
        path: ['attempts'],
      });
    }
    if (task.attempts > 3) {
      ctx.addIssue({ code: 'custom', message: '最多重试 3 次', path: ['attempts'] });
    }
    if (task.status === 'succeeded' && task.external_id == null && task.adapter === 'official_api') {
      ctx.addIssue({
        code: 'custom',
        message: 'official_api 成功后必须有 external_id',
        path: ['external_id'],
      });
    }
    if (task.status === 'failed' && task.error == null) {
      ctx.addIssue({ code: 'custom', message: 'failed 必须带 error', path: ['error'] });
    }
  });

export type PublishTask = z.infer<typeof publishTaskSchema>;
export type PublishTaskError = z.infer<typeof publishErrorSchema>;

export function parsePublishTask(value: unknown): PublishTask {
  return parseContract(publishTaskSchema, value, 'publish_task');
}
