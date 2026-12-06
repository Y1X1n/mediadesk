import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  schemaVersionSchema,
} from './common.js';

export const CONNECTOR_PLATFORMS = [
  'douyin',
  'xiaohongshu',
  'wechat_channels',
  'bilibili',
  'youtube',
  'x',
  'wechat_mp',
] as const;
export type ConnectorPlatform = (typeof CONNECTOR_PLATFORMS)[number];

export const CONNECTOR_PLATFORM_LABELS: Record<ConnectorPlatform, string> = {
  douyin: '抖音',
  xiaohongshu: '小红书',
  wechat_channels: '视频号',
  bilibili: 'B 站',
  youtube: 'YouTube',
  x: 'X',
  wechat_mp: '公众号',
};

export const CONNECTOR_AUTH_KINDS = ['oauth2', 'appid_secret', 'api_key', 'manual_import'] as const;
export type ConnectorAuthKind = (typeof CONNECTOR_AUTH_KINDS)[number];

export const CONNECTOR_STATUSES = [
  'connected',
  'expired',
  'unverified',
  'manual',
  'disabled',
] as const;
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number];

export const PLATFORM_ACCOUNT_ID_PATTERN = /^pa_[a-f0-9]{8}$/;
export const CREDENTIAL_REF_PATTERN = /^cred_[a-f0-9]{8}$/;

const platformCapabilitySchema = z
  .object({
    /** 可发布：official_api / export_package / none。 */
    publish: z.enum(['official_api', 'export_package', 'none']),
    /** 可读指标。 */
    metrics: z.boolean(),
    /** 需资质审核。 */
    requires_qualification: z.boolean(),
    /** 需 OAuth。 */
    requires_oauth: z.boolean(),
    /** 无公开发布 API 时仅导出包。 */
    export_only: z.boolean(),
  })
  .strict();

export type PlatformCapabilityFlags = z.infer<typeof platformCapabilitySchema>;

export const platformAccountSchema = z
  .object({
    schema_version: schemaVersionSchema,
    platform_account_id: z.string().regex(PLATFORM_ACCOUNT_ID_PATTERN, {
      message: 'platform_account_id 必须匹配 ^pa_[a-f0-9]{8}$',
    }),
    platform: z.enum(CONNECTOR_PLATFORMS),
    display_name: z.string().min(1).max(60),
    auth_kind: z.enum(CONNECTOR_AUTH_KINDS),
    /** 只存 safeStorage 键引用；manual_import 可空。 */
    credential_ref: z
      .string()
      .regex(CREDENTIAL_REF_PATTERN, { message: 'credential_ref 必须匹配 ^cred_[a-f0-9]{8}$' })
      .nullable()
      .optional(),
    external_id: z.string().max(200).nullable().optional(),
    /** 由能力注册表派生，不可自填；schema 仅校验形状。 */
    capabilities: platformCapabilitySchema,
    status: z.enum(CONNECTOR_STATUSES),
    last_sync_at: isoUtcSchema.nullable().optional(),
    /** 所属本地账号（跨账号隔离）。 */
    account_id: accountIdSchema.optional(),
    created_at: isoUtcSchema,
    updated_at: isoUtcSchema,
  })
  .strict()
  .superRefine((account, ctx) => {
    if (account.auth_kind === 'manual_import') {
      if (account.status !== 'manual' && account.status !== 'disabled') {
        ctx.addIssue({
          code: 'custom',
          message: 'manual_import 账号状态只能是 manual/disabled',
          path: ['status'],
        });
      }
      return;
    }
    // 断开连接后允许 credential_ref 为空（状态应为 unverified/expired）。
    if (account.credential_ref == null && account.status !== 'unverified' && account.status !== 'expired') {
      ctx.addIssue({
        code: 'custom',
        message: '已连接账号必须有 credential_ref',
        path: ['credential_ref'],
      });
    }
    if (account.status === 'manual') {
      ctx.addIssue({
        code: 'custom',
        message: '非手工账号不得标记为 manual',
        path: ['status'],
      });
    }
  });

export type PlatformAccount = z.infer<typeof platformAccountSchema>;

export function parsePlatformAccount(value: unknown): PlatformAccount {
  return parseContract(platformAccountSchema, value, 'platform_account');
}
