import { z } from 'zod';
import { accountIdSchema, parseContract, relativePathSchema, sheetIdSchema } from './common.js';

const asrSchemaVersionSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1);

const asrSegmentationSchema = z
  .object({
    rules_version: z.string().min(1).max(100),
    max_chars_per_line: z.number().int().min(5).max(30),
    /** 确实无法满足 0.8–6s 的 cue 数（如源段过短/超长单词）。 */
    unsplittable_count: z.number().int().min(0).optional(),
  })
  .strict();

export const asrTimingModeSchema = z.enum(['exact', 'estimated']);

export const asrSegmentSchema = z
  .object({
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
    text: z.string().min(1).max(500),
    /** 段级时间来源；缺省沿用文件级 timing_mode。 */
    timing: asrTimingModeSchema.optional(),
  })
  .strict()
  .superRefine((segment, ctx) => {
    if (segment.end_ms <= segment.start_ms) {
      ctx.addIssue({ code: 'custom', message: 'end_ms 必须大于 start_ms', path: ['end_ms'] });
    }
  });

export const asrSchema = z
  .object({
    schema_version: asrSchemaVersionSchema,
    sheet_id: sheetIdSchema,
    account_id: accountIdSchema,
    duration_ms: z.number().int().min(1),
    segments: z.array(asrSegmentSchema).min(1),
    source_draft: z.string().min(1).max(200).optional(),
    source_draft_version: z.string().min(1).max(100).optional(),
    provider: z.string().min(1).max(64).optional(),
    model: z.string().min(1).max(128).optional(),
    language: z.string().min(2).max(20).optional(),
    srt_file: relativePathSchema.optional(),
    ass_file: relativePathSchema.optional(),
    cost_estimate_cny: z.number().min(0).max(100000).optional(),
    checksum: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    segmentation: asrSegmentationSchema.optional(),
    /** 时间轴来源：exact（剪映识别字幕）/ estimated（DeepSeek ASR 无时间戳）。 */
    timing_mode: asrTimingModeSchema.optional(),
    timing_source: z.string().min(1).max(100).optional(),
    timing_confidence: z.enum(['high', 'low']).optional(),
    /** 分片记录（DeepSeek ASR 无时间戳时用于审计/估算）。 */
    parts: z
      .array(
        z
          .object({
            index: z.number().int().min(0),
            offset_ms: z.number().int().min(0),
            duration_ms: z.number().int().min(1),
            chars: z.number().int().min(0),
            request_id: z.string().min(1).max(200).optional(),
          })
          .strict(),
      )
      .optional(),
    merge_warning: z.string().min(1).max(300).optional(),
  })
  .strict()
  .superRefine((asr, ctx) => {
    if (asr.timing_mode === 'estimated' && asr.timing_source === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'timing_mode=estimated 必须声明 timing_source',
        path: ['timing_source'],
      });
    }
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