import { z } from 'zod';
import { MdeskError, accountIdSchema, sheetIdSchema } from '@mediadesk/core';

export const emptyInput = z.object({}).strict();
export const accountInput = z.object({ accountId: accountIdSchema }).strict();
export const sheetInput = z
  .object({ accountId: accountIdSchema, sheetId: sheetIdSchema })
  .strict();
export const taskIdSchema = z.string().regex(/^t_[a-f0-9]{8}$/);
export const taskIdInputSchema = z.object({ taskId: taskIdSchema }).strict();

export const createSheetTaskSchema = z
  .object({
    accountId: accountIdSchema,
    idea: z.string().min(1).max(2000),
    goal: z.enum(['traffic', 'persona', 'conversion']),
    framework: z.string().min(1).max(300).optional(),
    corpusIds: z.array(z.string().min(1).max(100)).max(10).optional(),
  })
  .strict();

export const scriptTaskSchema = z
  .object({ accountId: accountIdSchema, sheetId: sheetIdSchema })
  .strict();

export const selectTaskSchema = scriptTaskSchema
  .extend({ variantId: z.enum(['v1', 'v2', 'v3']) })
  .strict();

export const taskFilterSchema = z
  .object({
    status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
    type: z.enum(['sheet_new', 'script_generate', 'sheet_select', 'prep_generate']).optional(),
  })
  .strict();

export const artifactPreviewInputSchema = sheetInput
  .extend({ path: z.string().min(1).max(500) })
  .strict();

export function parseInput<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'IPC 入参非法', {
      remediation: '检查调用参数后重试',
      details: { issues: result.error.issues.map((issue) => issue.message) },
    });
  }
  return result.data;
}
