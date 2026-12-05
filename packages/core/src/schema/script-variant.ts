import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';

export const SCRIPT_ANGLES = ['conflict', 'rant', 'story', 'data', 'cta'] as const;
export const scriptAngleSchema = z.enum(SCRIPT_ANGLES);

export const scriptVariantIdSchema = z.enum(['v1', 'v2', 'v3']);

const deaiReportSchema = z
  .object({
    passed: z.boolean(),
    blacklist_hits: z.array(z.string()),
    rewrites: z.array(z.string()),
    checked_at: isoUtcSchema,
  })
  .strict();

const dedupReportSchema = z
  .object({
    max_similarity: z.number().min(0).max(1),
    post_rewrite_similarity: z.number().min(0).max(1).optional(),
    matched_sheet_ids: z.array(sheetIdSchema),
    rewritten: z.boolean(),
  })
  .strict();

export const scriptVariantSchema = z
  .object({
    schema_version: schemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    variant_id: scriptVariantIdSchema,
    angle: scriptAngleSchema,
    title: z.string().min(1).max(200),
    hook: z.string().min(1).max(1000),
    body_markdown: z.string().min(1).max(20_000),
    cta: z.string().min(1).max(500),
    estimated_duration_sec: z.number().int().min(5).max(600),
    deai: deaiReportSchema.optional(),
    dedup: dedupReportSchema.optional(),
    created_at: isoUtcSchema,
  })
  .strict();

export type ScriptVariant = z.infer<typeof scriptVariantSchema>;
export type ScriptVariantId = z.infer<typeof scriptVariantIdSchema>;
export type ScriptAngle = z.infer<typeof scriptAngleSchema>;
export type DeaiReport = z.infer<typeof deaiReportSchema>;
export type DedupReport = z.infer<typeof dedupReportSchema>;

export function parseScriptVariant(value: unknown): ScriptVariant {
  return parseContract(scriptVariantSchema, value, 'script_variant');
}