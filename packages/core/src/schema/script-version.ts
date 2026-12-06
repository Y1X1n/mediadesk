import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';

export const SCRIPT_VERSION_ID_PATTERN = /^sv_[a-f0-9]{8}$/;

export const scriptVersionOriginSchema = z.enum(['model', 'human']);

/**
 * 脚本版本（F06）：保留模型初稿 / 人工修改 / 选定稿三态。
 * - revision 单调递增，用于后台迟到结果闸门（迟到结果 revision 落后即丢弃）；
 * - content_ref 指向 sheet 内 markdown；fact_refs 为已确认事实，供改动复核；
 * - finalized 标记是否为当前选定稿；不替代 sheet.step2_script。
 */
export const scriptVersionSchema = z
  .object({
    schema_version: schemaVersionSchema,
    version_id: z
      .string()
      .regex(SCRIPT_VERSION_ID_PATTERN, { message: 'version_id 必须匹配 ^sv_[a-f0-9]{8}$' }),
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    parent_version_id: z.string().regex(SCRIPT_VERSION_ID_PATTERN).nullable().default(null),
    origin: scriptVersionOriginSchema,
    author: z.string().min(1).max(80),
    content_ref: relativePathSchema,
    /** 已确认事实（人工/裁决确认的核心事实）。 */
    fact_refs: z.array(z.string().min(1).max(500)).max(50).default([]),
    /** 单调修订号：后台迟到结果 revision 落后即丢弃。 */
    revision: z.number().int().min(1),
    finalized: z.boolean().default(false),
    created_at: isoUtcSchema,
  })
  .strict();

export type ScriptVersion = z.infer<typeof scriptVersionSchema>;
export type ScriptVersionOrigin = z.infer<typeof scriptVersionOriginSchema>;

export function parseScriptVersion(value: unknown): ScriptVersion {
  return parseContract(scriptVersionSchema, value, 'script_version');
}

/** 版本索引：记录当前修订号、选定稿与历史（append-only）。 */
export const scriptVersionIndexSchema = z
  .object({
    schema_version: schemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    revision: z.number().int().min(0),
    selected_version_id: z.string().regex(SCRIPT_VERSION_ID_PATTERN).nullable().default(null),
    finalized: z.boolean().default(false),
    versions: z.array(scriptVersionSchema).max(200).default([]),
    updated_at: isoUtcSchema,
  })
  .strict();

export type ScriptVersionIndex = z.infer<typeof scriptVersionIndexSchema>;

export function parseScriptVersionIndex(value: unknown): ScriptVersionIndex {
  return parseContract(scriptVersionIndexSchema, value, 'script_version_index');
}
