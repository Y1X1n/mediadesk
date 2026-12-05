import { z } from 'zod';
import {
  accountIdSchema,
  corpusIdSchema,
  isoUtcSchema,
  parseContract,
  schemaVersionSchema,
} from './common.js';

const corpusFilenameSchema = z
  .string()
  .min(1)
  .max(120)
  .refine((value) => !value.includes('/') && !value.includes('\\') && !value.includes('..'), {
    message: 'original_filename 只能是 basename',
  })
  // eslint-disable-next-line no-control-regex -- 文件名必须拒绝控制字符
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), {
    message: 'original_filename 含控制字符',
  });

export const corpusMetaSchema = z
  .object({
    schema_version: schemaVersionSchema,
    corpus_id: corpusIdSchema,
    account_id: accountIdSchema,
    added_at: isoUtcSchema,
    source: z.enum(['voice_transcript', 'chat_log', 'jianying_txt', 'manual']),
    title: z.string().min(1).max(80),
    tags: z.array(z.string().min(1).max(64)).max(20).optional(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/, { message: 'sha256 必须为 64 位小写 hex' }),
    char_count: z.number().int().min(0),
    original_filename: corpusFilenameSchema.optional(),
    text_file: z.string().min(1).max(120),
  })
  .strict()
  .superRefine((meta, ctx) => {
    if (meta.text_file !== `${meta.corpus_id}.txt`) {
      ctx.addIssue({
        code: 'custom',
        message: 'text_file 必须等于 {corpus_id}.txt',
        path: ['text_file'],
      });
    }
  });

export type CorpusMeta = z.infer<typeof corpusMetaSchema>;

export function parseCorpusMeta(value: unknown): CorpusMeta {
  return parseContract(corpusMetaSchema, value, 'corpus_meta');
}