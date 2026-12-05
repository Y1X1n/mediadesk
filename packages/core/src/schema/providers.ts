import { z } from 'zod';
import {
  assertNoSecretLiterals,
  homeRelativePathSchema,
  parseContract,
  schemaVersionSchema,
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
    deconstruct_and_writer: taskRouteSchema,
    deai_qa_agent: taskRouteSchema,
    image_generation: taskRouteSchema,
    edit_director: taskRouteSchema,
  })
  .strict();

const budgetGuardSchema = z
  .object({
    daily_api_limit_cny: z.number().int().min(0).max(100_000),
    max_images_per_sheet: z.number().int().min(0).max(20),
  })
  .strict();

export const providersSchema = z
  .object({
    schema_version: schemaVersionSchema,
    auth_channels: z
      .record(z.string().regex(CHANNEL_ID_PATTERN), authChannelSchema)
      .refine((channels) => Object.keys(channels).length >= 1, {
        message: 'auth_channels 至少需要一个通道',
      }),
    task_routing: taskRoutingSchema,
    budget_guard: budgetGuardSchema,
  })
  .strict()
  .superRefine((providers, ctx) => {
    for (const [task, route] of Object.entries(providers.task_routing)) {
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

/**
 * providers 专用解析：先扫字面密钥（MD_CFG_SECRET_LITERAL，退出 3），再走 Schema。
 */
export function parseProviders(value: unknown): Providers {
  assertNoSecretLiterals(value);
  return parseContract(providersSchema, value, 'providers');
}