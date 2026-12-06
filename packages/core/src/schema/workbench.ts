import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  schemaVersionSchema,
} from './common.js';

export const REFERENCE_ID_PATTERN = /^ref_[a-f0-9]{8}$/;
export const IMPORT_BATCH_ID_PATTERN = /^imp_[a-f0-9]{8}$/;
export const REFERENCE_SOURCE_PATTERN = /^[a-z][a-z0-9_]{2,31}$/;
const HTTP_URL = /^https?:\/\/[^\s]+$/;

/** 指标缺失一律为 null，**不得填 0**（0 表示真实为零）。 */
const metricSchema = z.number().int().min(0).nullable().default(null);

export const referenceLicenseSchema = z.enum([
  'public_domain',
  'licensed_api',
  'user_owned',
  'user_authorized',
  'unknown',
]);

export const referenceUsageScopeSchema = z.enum([
  'analysis_only',
  'internal_reference',
  'publish_allowed',
  'unknown',
]);

export const referenceMetricsSchema = z
  .object({
    followers: metricSchema,
    likes: metricSchema,
    saves: metricSchema,
    plays: metricSchema,
  })
  .strict();

export const referenceObservationSchema = z
  .object({
    observed_at: isoUtcSchema,
    followers: metricSchema,
    likes: metricSchema,
    saves: metricSchema,
    plays: metricSchema,
  })
  .strict();

export const referenceItemSchema = z
  .object({
    schema_version: schemaVersionSchema,
    reference_id: z.string().regex(REFERENCE_ID_PATTERN, {
      message: 'reference_id 必须匹配 ^ref_[a-f0-9]{8}$',
    }),
    source: z.string().regex(REFERENCE_SOURCE_PATTERN, {
      message: 'source 必须匹配 ^[a-z][a-z0-9_]{2,31}$',
    }),
    /** 去重键：source + source_item_id 或 canonical_url 至少一个。 */
    source_item_id: z.string().min(1).max(200).nullable().default(null),
    canonical_url: z.string().regex(HTTP_URL).nullable().default(null),
    author: z.string().max(120).default(''),
    title: z.string().min(1).max(200),
    /** 作品发布日期；未知为 null（与 observed_at 分开）。 */
    published_at: isoUtcSchema.nullable().default(null),
    /** 最近一次观察时间；历史观察可存 observations[]。 */
    observed_at: isoUtcSchema,
    observations: z.array(referenceObservationSchema).max(200).default([]),
    metrics: referenceMetricsSchema.default({
      followers: null,
      likes: null,
      saves: null,
      plays: null,
    }),
    license: referenceLicenseSchema.default('unknown'),
    usage_scope: referenceUsageScopeSchema.default('unknown'),
    import_batch_id: z.string().regex(IMPORT_BATCH_ID_PATTERN, {
      message: 'import_batch_id 必须匹配 ^imp_[a-f0-9]{8}$',
    }),
    status: z.enum(['active', 'stale', 'removed']).default('active'),
    /** 归属本地账号（跨账号隔离）。 */
    account_id: accountIdSchema.optional(),
    created_at: isoUtcSchema,
    updated_at: isoUtcSchema,
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.source_item_id === null && item.canonical_url === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'source_item_id 与 canonical_url 至少提供一个',
        path: ['source_item_id'],
      });
    }
    if (item.license === 'unknown' && item.usage_scope === 'publish_allowed') {
      ctx.addIssue({
        code: 'custom',
        message: 'license=unknown 不得声明 publish_allowed',
        path: ['usage_scope'],
      });
    }
  });

export type ReferenceItem = z.infer<typeof referenceItemSchema>;
export type ReferenceMetrics = z.infer<typeof referenceMetricsSchema>;
export type ReferenceLicense = z.infer<typeof referenceLicenseSchema>;
export type ReferenceUsageScope = z.infer<typeof referenceUsageScopeSchema>;

export function parseReferenceItem(value: unknown): ReferenceItem {
  return parseContract(referenceItemSchema, value, 'reference_item');
}

/** 粉丝未知标记（null 不等于 0）。 */
export function fansUnknown(item: Pick<ReferenceItem, 'metrics'>): boolean {
  return item.metrics.followers === null;
}
