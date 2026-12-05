import { z } from 'zod';
import {
  accountIdSchema,
  parseContract,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';

export const asrSegmentSchema = z
  .object({
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
    text: z.string().min(1).max(500),
  })
  .strict()
  .superRefine((segment, ctx) => {
    if (segment.end_ms <= segment.start_ms) {
      ctx.addIssue({ code: 'custom', message: 'end_ms 必须大于 start_ms', path: ['end_ms'] });
    }
  });

export const asrSchema = z
  .object({
    schema_version: schemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    duration_ms: z.number().int().min(1),
    segments: z.array(asrSegmentSchema).min(1),
    source_draft: z.string().min(1).max(200).optional(),
    source_draft_version: z.string().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((asr, ctx) => {
    let previousEnd = 0;
    asr.segments.forEach((segment, index) => {
      if (segment.end_ms > asr.duration_ms) {
        ctx.addIssue({
          code: 'custom',
          message: 'segment.end_ms 超出 duration_ms',
          path: ['segments', index, 'end_ms'],
        });
      }
      if (index > 0 && segment.start_ms < previousEnd) {
        ctx.addIssue({
          code: 'custom',
          message: 'segments 必须按 start_ms 升序且互不重叠',
          path: ['segments', index, 'start_ms'],
        });
      }
      previousEnd = segment.end_ms;
    });
  });

export type Asr = z.infer<typeof asrSchema>;
export type AsrSegment = z.infer<typeof asrSegmentSchema>;

export function parseAsr(value: unknown): Asr {
  return parseContract(asrSchema, value, 'asr');
}