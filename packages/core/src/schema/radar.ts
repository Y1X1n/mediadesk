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
    if (item.followers === null && item.like_fan_ratio !== null) {
      ctx.addIssue({
        code: 'custom',
        message: '粉丝数缺失时赞粉比必须为 null',
        path: ['like_fan_ratio'],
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
