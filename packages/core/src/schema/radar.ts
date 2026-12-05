import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
} from './common.js';

export const RADAR_ITEM_ID_PATTERN = /^r_[a-f0-9]{8}$/;
export const RADAR_SOURCE_KINDS = [
  'youtube',
  'github',
  'rss',
  'user_import',
  'commercial_api',
] as const;
export const RADAR_FORMS = ['video', 'article', 'repository', 'post'] as const;
export const RADAR_STATUSES = ['new', 'shortlisted', 'discarded', 'archived'] as const;

const SOURCE_ID_PATTERN = /^[a-z][a-z0-9_]{2,31}$/;
const HTTP_URL = /^https?:\/\/[^\s]+$/;

const metricSchema = z.number().int().min(0).nullable().default(null);

export const radarItemSchema = z
  .object({
    schema_version: schemaVersionSchema,
    radar_item_id: z.string().regex(RADAR_ITEM_ID_PATTERN, {
      message: 'radar_item_id 必须匹配 ^r_[a-f0-9]{8}$',
    }),
    source: z.string().regex(SOURCE_ID_PATTERN, {
      message: 'source 必须匹配 ^[a-z][a-z0-9_]{2,31}$',
    }),
    source_kind: z.enum(RADAR_SOURCE_KINDS),
    form: z.enum(RADAR_FORMS).optional(),
    url: z.string().regex(HTTP_URL, { message: 'url 必须是 http(s) URL' }),
    author: z.string().max(200).default(''),
    title: z.string().min(1).max(300),
    excerpt: z.string().max(2000).default(''),
    followers: metricSchema,
    likes: metricSchema,
    saves: metricSchema,
    plays: metricSchema,
    like_fan_ratio: z.number().min(0).max(1_000_000).nullable().default(null),
    published_at: isoUtcSchema.nullable().optional(),
    tags: z.array(z.string().min(1).max(40)).max(20).default([]),
    license: z
      .enum(['public_domain', 'licensed_api', 'user_owned', 'user_authorized', 'unknown'])
      .default('unknown'),
    status: z.enum(RADAR_STATUSES).default('new'),
    imported_at: isoUtcSchema,
    ttl_expires_at: isoUtcSchema.optional(),
    raw_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    content_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    evidence_path: relativePathSchema.optional(),
    account_id: accountIdSchema.optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (
      (item.source_kind === 'youtube' ||
        item.source_kind === 'github' ||
        item.source_kind === 'commercial_api') &&
      item.license !== 'licensed_api'
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'YouTube/GitHub/商业 API 只能声明 licensed_api',
        path: ['license'],
      });
    }
    if (item.source_kind === 'rss' && item.license === 'public_domain') {
      ctx.addIssue({
        code: 'custom',
        message: 'RSS 源不得声明 public_domain，需 unknown 或逐源授权',
        path: ['license'],
      });
    }
    if (
      item.source_kind !== 'user_import' &&
      (item.license === 'user_owned' || item.license === 'user_authorized')
    ) {
      ctx.addIssue({
        code: 'custom',
        message: '用户自有/授权许可只能用于 user_import',
        path: ['license'],
      });
    }
    if (item.followers === null && item.like_fan_ratio !== null) {
      ctx.addIssue({
        code: 'custom',
        message: '粉丝数缺失时赞粉比必须为 null',
        path: ['like_fan_ratio'],
      });
    }
    if (
      item.followers === 0 &&
      (item.likes !== null || item.like_fan_ratio !== null)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'followers=0 时不得提供 likes 或赞粉比',
        path: ['followers'],
      });
    }
    if (item.followers !== null && item.followers > 0 && item.likes !== null) {
      const expected = item.likes / item.followers;
      if (Math.abs(item.like_fan_ratio === null ? -1 : item.like_fan_ratio - expected) > 0.000001) {
        ctx.addIssue({
          code: 'custom',
          message: '赞粉比必须等于 likes / followers 或为 null',
          path: ['like_fan_ratio'],
        });
      }
    }
  });

export type RadarItem = z.infer<typeof radarItemSchema>;
export type RadarSourceKind = (typeof RADAR_SOURCE_KINDS)[number];
export type RadarForm = (typeof RADAR_FORMS)[number];
export type RadarStatus = (typeof RADAR_STATUSES)[number];

export function parseRadarItem(value: unknown): RadarItem {
  return parseContract(radarItemSchema, value, 'radar_item');
}


export const radarTopicSchema = z
  .object({
    schema_version: schemaVersionSchema,
    topic_id: z.string().regex(RADAR_ITEM_ID_PATTERN, {
      message: 'topic_id 必须匹配 ^r_[a-f0-9]{8}$',
    }),
    radar_item_id: z.string().regex(RADAR_ITEM_ID_PATTERN, {
      message: 'radar_item_id 必须匹配 ^r_[a-f0-9]{8}$',
    }),
    account_id: accountIdSchema,
    title: z.string().min(1).max(300),
    url: z.string().regex(HTTP_URL, { message: 'url 必须是 http(s) URL' }),
    note: z.string().max(2000).default(''),
    created_at: isoUtcSchema,
  })
  .strict();

export type RadarTopic = z.infer<typeof radarTopicSchema>;

export function parseRadarTopic(value: unknown): RadarTopic {
  return parseContract(radarTopicSchema, value, 'radar_topic');
}
