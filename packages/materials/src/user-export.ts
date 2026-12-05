import { MdeskError, isoUtcSchema, relativePathSchema } from '@mediadesk/core';
import { z } from 'zod';
import type { UserExportRecord } from './types.js';

const licenseSchema = z.enum([
  'public_domain',
  'licensed_api',
  'user_owned',
  'user_authorized',
  'unknown',
]);

const authorizationSchema = z
  .object({
    type: z.string().min(1),
    evidence_path: relativePathSchema,
    confirmed_at: isoUtcSchema,
  })
  .strict();

const userExportRecordSchema = z
  .object({
    canonical_url: z.string().regex(/^https?:\/\/[^\s]+$/).optional(),
    title: z.string().min(1).max(200),
    summary: z.string().min(1).max(2000),
    license: licenseSchema.optional(),
    tags: z.array(z.string().min(1).max(40)).max(20).optional(),
    captured_at: isoUtcSchema.optional(),
    content_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    authorization: authorizationSchema.optional(),
  })
  .strict();

const userExportFileSchema = z.union([
  z.array(userExportRecordSchema),
  z.object({ items: z.array(userExportRecordSchema) }).strict(),
]);

export type UserExportRecordInput = z.infer<typeof userExportRecordSchema>;

/** 只解析用户 JSON，不访问网络；license 缺省 unknown。 */
export function parseUserExportFile(value: unknown): UserExportRecord[] {
  const result = userExportFileSchema.safeParse(value);
  if (!result.success) {
    throw new MdeskError('MD_SCHEMA_INVALID', '用户导出文件格式非法', {
      remediation: '提供数组或 { items: [...] }，字段见 material_item',
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return Array.isArray(result.data) ? result.data : result.data.items;
}