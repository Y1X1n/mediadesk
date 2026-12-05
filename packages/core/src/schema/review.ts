import { z } from 'zod';
import { accountIdSchema, isoUtcSchema, parseContract, schemaVersionSchema, sheetIdSchema } from './common.js';

const urlSchema = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}, { message: 'published_url 必须是 http(s) URL' });

export const metricsSchema = z
  .object({
    completion_rate: z.number().min(0).max(1),
    sec3_retention: z.number().min(0).max(1),
    leads: z.number().int().min(0),
  })
  .strict();

export const takeawaySchema = z
  .object({
    pattern: z.string().min(1),
    evidence: z.string().min(1),
    confidence: z.number().min(0).max(1),
  })
  .strict();

export const reviewSchema = z
  .object({
    schema_version: schemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    platform: z.enum(['douyin', 'wechat_channels']),
    published_url: urlSchema.nullable().optional(),
    published_at: isoUtcSchema.optional(),
    metrics_24h: metricsSchema.optional(),
    metrics_72h: metricsSchema.optional(),
    takeaways: z.array(takeawaySchema).optional(),
    synced_to_handbook: z.boolean().optional(),
  })
  .strict();

export type Review = z.infer<typeof reviewSchema>;
export type ReviewMetrics = z.infer<typeof metricsSchema>;
export type ReviewTakeaway = z.infer<typeof takeawaySchema>;

export function parseReview(value: unknown): Review {
  return parseContract(reviewSchema, value, 'review');
}