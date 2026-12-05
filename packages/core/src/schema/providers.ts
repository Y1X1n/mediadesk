import { z } from 'zod';
import {
  assertNoSecretLiterals,
  homeRelativePathSchema,
  parseContract,
} from './common.js';

const CHANNEL_ID_PATTERN = /^[a-z][a-z0-9_]{2,31}$/;
const MODEL_ROUTE_PATTERN = /^([a-z][a-z0-9_]{2,31}):(.+)$/;

function isValidHttpUrlOrEnv(value: string): boolean {
  if (/^\$\{[A-Z][A-Z0-9_]*\}$/.test(value)) {
    return true;
  }
  if (!/^https?:\/\/[^\s]+$/.test(value)) {
    return false;
  }
  // eslint-disable-next-line no-control-regex -- base_url 必须拒绝控制字符
  return !/[\u0000-\u001f\u007f]/.test(value);
}

const httpUrlOrEnvSchema = z
  .string()
  .refine(isValidHttpUrlOrEnv, { message: 'base_url 必须是 http(s) URL，允许 ${ENV} 占位' });

const authChannelSchema = z
  .object({
    type: z.enum(['oauth_local', 'api_key']),
    provider: z.enum(['openai', 'openai-codex']).optional(),
    token_cache_path: homeRelativePathSchema.optional(),
    auto_refresh: z.boolean().optional(),
    base_url: httpUrlOrEnvSchema.optional(),
    api_key_env: z.string().regex(/^[A-Z][A-Z0-9_]+$/).optional(),
  })
  .strict()
  .superRefine((channel, ctx) => {
    if (channel.type === 'oauth_local' && channel.provider === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'oauth_local 通道必须提供 provider',
        path: ['provider'],
      });
    }
    if (channel.type === 'api_key' && channel.api_key_env === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'api_key 通道必须提供 api_key_env',
        path: ['api_key_env'],
      });
    }
  });

const taskRouteSchema = z
  .object({
    primary: z.string().regex(MODEL_ROUTE_PATTERN, {
      message: 'primary 必须为 channel:model_id',
    }),
    fallback: z
      .string()
      .regex(MODEL_ROUTE_PATTERN, { message: 'fallback 必须为 channel:model_id' })
      .optional(),
  })
  .strict();

const taskRoutingSchema = z
  .object({
    deconstruct_and_writer: taskRouteSchema.optional(),
    deai_qa_agent: taskRouteSchema.optional(),
    image_generation: taskRouteSchema.optional(),
    edit_director: taskRouteSchema.optional(),
    script_variants: taskRouteSchema.optional(),
    deai_qa: taskRouteSchema.optional(),
    script_select: taskRouteSchema.optional(),
  })
  .strict()
  .refine((routing) => Object.values(routing).some((route) => route !== undefined), {
    message: 'task_routing 至少需要一个任务',
  });

const budgetGuardSchema = z
  .object({
    daily_api_limit_cny: z.number().int().min(0).max(100_000),
    max_images_per_sheet: z.number().int().min(0).max(20),
    daily_asr_minutes: z.number().int().min(0).max(1440).default(120),
  })
  .strict();

const envNameSchema = z.string().regex(/^[A-Z][A-Z0-9_]+$/);

const asrCloudSchema = z
  .object({
    base_url_env: envNameSchema,
    api_key_env: envNameSchema,
    model: z.string().min(1).default('whisper-1'),
    timeout_ms: z.number().int().positive().max(600_000).default(120_000),
    max_upload_mb: z.number().positive().max(100).default(20),
  })
  .strict();

const asrLocalSchema = z
  .object({
    python: z.string().min(1),
    model: z.string().min(1),
    device: z.string().min(1),
    compute_type: z.string().min(1),
  })
  .strict();

const asrSettingsSchema = z
  .object({
    mode: z.enum(['cloud_first', 'cloud_only', 'local_only']).default('cloud_first'),
    cloud: asrCloudSchema.optional(),
    local: asrLocalSchema.optional(),
  })
  .strict();

const materialsSettingsSchema = z
  .object({
    enabled: z.boolean(),
    sources: z.array(z.string().min(1)).default([]),
    download_authorized_only: z.boolean().default(true),
  })
  .strict();

export const providersSchema = z
  .object({
    schema_version: z.union([z.literal(1), z.literal(2)]).default(1),
    auth_channels: z
      .record(z.string().regex(CHANNEL_ID_PATTERN), authChannelSchema)
      .refine((channels) => Object.keys(channels).length >= 1, {
        message: 'auth_channels 至少需要一个通道',
      }),
    task_routing: taskRoutingSchema,
    budget_guard: budgetGuardSchema,
    asr: asrSettingsSchema.optional(),
    materials: materialsSettingsSchema.optional(),
  })
  .strict()
  .superRefine((providers, ctx) => {
    for (const [task, route] of Object.entries(providers.task_routing)) {
      if (route === undefined) {
        continue;
      }
      for (const field of ['primary', 'fallback'] as const) {
        const value = route[field];
        if (value === undefined) {
          continue;
        }
        const channel = MODEL_ROUTE_PATTERN.exec(value)?.[1] ?? '';
        if (!Object.hasOwn(providers.auth_channels, channel)) {
          ctx.addIssue({
            code: 'custom',
            message: `task_routing.${task}.${field} 引用了不存在的通道 ${channel}`,
            path: ['task_routing', task, field],
          });
        }
      }
    }
  });

export type Providers = z.infer<typeof providersSchema>;
export type AuthChannel = z.infer<typeof authChannelSchema>;
export type TaskRouting = z.infer<typeof taskRoutingSchema>;
export type AsrSettings = z.infer<typeof asrSettingsSchema>;
export type MaterialsSettings = z.infer<typeof materialsSettingsSchema>;

/**
 * providers 专用解析：先扫字面密钥（MD_CFG_SECRET_LITERAL，退出 3），再走 Schema。
 */
export function parseProviders(value: unknown): Providers {
  assertNoSecretLiterals(value);
  return parseContract(providersSchema, value, 'providers');
}