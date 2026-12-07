import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  schemaVersionSchema,
} from '@mediadesk/core';
import { CONNECTOR_PLATFORMS } from '@mediadesk/core';

export const METRIC_SNAPSHOT_ID_PATTERN = /^ms_[a-f0-9]{8}$/;
export const METRIC_SOURCES = ['official_api', 'user_import', 'manual'] as const;
export const METRIC_QUALITIES = ['complete', 'partial'] as const;

/** 指标一律可空：缺失为 null，UI 显示 N/A，**不得填 0**。 */
const metricNumber = z.number().int().min(0).nullable().default(null);

/** 每日新增（按日）也可缺失。 */
const dailyNumber = z.number().int().min(0).nullable().default(null);

export const metricSnapshotSchema = z
  .object({
    schema_version: schemaVersionSchema,
    snapshot_id: z
      .string()
      .regex(METRIC_SNAPSHOT_ID_PATTERN, { message: 'snapshot_id 必须匹配 ^ms_[a-f0-9]{8}$' }),
    /** 归属本地账号（跨账号隔离）。 */
    account_id: accountIdSchema,
    platform: z.enum(CONNECTOR_PLATFORMS),
    platform_account_id: z.string().regex(/^pa_[a-f0-9]{8}$/),
    /** 快照日期（本地日，YYYY-MM-DD）；同日同账号同平台唯一。 */
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    followers: metricNumber,
    reads: metricNumber,
    plays: metricNumber,
    daily_new: dailyNumber,
    source: z.enum(METRIC_SOURCES),
    quality: z.enum(METRIC_QUALITIES),
    /** 来源内容哈希（导入去重/冲突诊断）。 */
    raw_hash: z.string().regex(/^[a-f0-9]{64}$/),
    observed_at: isoUtcSchema,
    created_at: isoUtcSchema,
    updated_at: isoUtcSchema,
  })
  .strict();

export type MetricSnapshot = z.infer<typeof metricSnapshotSchema>;
export type MetricSource = (typeof METRIC_SOURCES)[number];
export type MetricQuality = (typeof METRIC_QUALITIES)[number];

export function parseMetricSnapshot(value: unknown): MetricSnapshot {
  return parseContract(metricSnapshotSchema, value, 'metric_snapshot');
}

/** 单件作品表现（平台作品 ID + 指标；字段缺失为 null）。 */
export const workMetricSchema = z
  .object({
    schema_version: schemaVersionSchema,
    account_id: accountIdSchema,
    platform: z.enum(CONNECTOR_PLATFORMS),
    work_id: z.string().min(1).max(200),
    title: z.string().max(200).nullable().default(null),
    url: z.string().max(2048).nullable().default(null),
    published_at: isoUtcSchema.nullable().default(null),
    reads: metricNumber,
    likes: metricNumber,
    plays: metricNumber,
    source: z.enum(METRIC_SOURCES),
    observed_at: isoUtcSchema,
  })
  .strict();

export type WorkMetric = z.infer<typeof workMetricSchema>;

export function parseWorkMetric(value: unknown): WorkMetric {
  return parseContract(workMetricSchema, value, 'work_metric');
}

/** 趋势点：某日聚合；缺失保持 null。 */
export interface TrendPoint {
  date: string;
  followers: number | null;
  reads: number | null;
  plays: number | null;
  daily_new: number | null;
}

/** 渠道汇总（按平台）。 */
export interface PlatformSummary {
  platform: string;
  platform_account_id: string;
  display_name: string;
  followers: number | null;
  reads: number | null;
  plays: number | null;
  daily_new: number | null;
  last_observed_at: string | null;
  /** 该平台占比（followers 可计算时）；否则 null。 */
  followers_share: number | null;
  /** 同步状态：已同步 / 未连接 / 已过期（凭据失效）。 */
  sync_status: 'synced' | 'not_connected' | 'expired';
}

export interface DataCenterSummary {
  account_id: string;
  window_days: 7 | 14;
  totals: {
    followers: number | null;
    reads: number | null;
    plays: number | null;
    daily_new: number | null;
  };
  trend: TrendPoint[];
  platforms: PlatformSummary[];
  works: Array<{
    work_id: string;
    platform: string;
    title: string | null;
    url: string | null;
    reads: number | null;
    likes: number | null;
    plays: number | null;
  }>;
  /** 未连接/未同步提示（不伪造数据）。 */
  sync: {
    connected: number;
    missing: number;
    last_synced_at: string | null;
  };
}
