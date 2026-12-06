import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  relativePathSchema,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';

/** 授权评论：只接受官方 API/用户导出且显式授权（与 #44 契约一致）。 */
export const authorizedCommentSchema = z
  .object({
    id: z.string().min(1).max(100),
    text: z.string().min(1).max(2000),
    source: z.enum(['official_api', 'user_export']),
    authorized: z.literal(true),
  })
  .strict();

export const DECONSTRUCT_SOURCE_KINDS = ['local_file', 'asr_json', 'authorized_export'] as const;
export const DECONSTRUCT_PARAMS_VERSION = 'v1';

const transcriptSegmentSchema = z
  .object({
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
    text: z.string().min(1).max(2000),
    chars: z.number().int().min(1),
  })
  .strict()
  .superRefine((segment, ctx) => {
    if (segment.end_ms <= segment.start_ms) {
      ctx.addIssue({ code: 'custom', message: 'end_ms 必须大于 start_ms', path: ['end_ms'] });
    }
    if (segment.chars !== Array.from(segment.text).length) {
      ctx.addIssue({ code: 'custom', message: 'chars 必须等于文本字符数', path: ['chars'] });
    }
  });

const structureNodeSchema = z
  .object({
    role: z.enum(['hook', 'setup', 'conflict', 'evidence', 'turn', 'cta', 'other']),
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
    summary: z.string().min(1).max(300),
    quote: z.string().min(1).max(300),
  })
  .strict();

const emotionTurnSchema = z
  .object({
    at_ms: z.number().int().min(0),
    emotion: z.enum(['curiosity', 'tension', 'empathy', 'relief', 'urgency', 'neutral']),
    reason: z.string().min(1).max(300),
    quote: z.string().min(1).max(300),
  })
  .strict();

const painPointSchema = z
  .object({
    text: z.string().min(1).max(500),
    count: z.number().int().min(1),
    comment_ids: z.array(z.string().min(1).max(100)).max(50),
  })
  .strict();

export const deconstructReportSchema = z
  .object({
    schema_version: schemaVersionSchema,
    account_id: accountIdSchema,
    sheet_id: sheetIdSchema,
    source_kind: z.enum(DECONSTRUCT_SOURCE_KINDS),
    source_hash: z.string().regex(/^[a-f0-9]{64}$/),
    duration_ms: z.number().int().min(1),
    transcript: z
      .object({
        segments: z.array(transcriptSegmentSchema).min(1),
        chars: z.number().int().min(1),
        text: z.string().min(1).max(200_000),
      })
      .strict(),
    hook: z
      .object({
        text: z.string().min(1).max(300),
        start_ms: z.number().int().min(0),
        end_ms: z.number().int().min(1),
        why: z.string().min(1).max(300),
      })
      .strict(),
    structure: z.array(structureNodeSchema).min(1).max(20),
    emotion_turns: z.array(emotionTurnSchema).max(20),
    conversion: z
      .object({
        cta: z.string().max(300).nullable(),
        design: z.string().min(1).max(500),
      })
      .strict(),
    comments_used: z.number().int().min(0).max(50),
    pain_points: z.array(painPointSchema).max(20),
    reuse_suggestions: z.array(z.string().min(1).max(300)).min(1).max(10),
    disclaimer: z.string().min(1).max(300),
    cache_hit: z.boolean(),
    created_at: isoUtcSchema,
  })
  .strict()
  .superRefine((report, ctx) => {
    let previousEnd = 0;
    report.transcript.segments.forEach((segment, index) => {
      if (segment.end_ms > report.duration_ms) {
        ctx.addIssue({
          code: 'custom',
          message: '逐字稿 segment 超出 duration',
          path: ['transcript', 'segments', index, 'end_ms'],
        });
      }
      if (index > 0 && segment.start_ms < previousEnd) {
        ctx.addIssue({
          code: 'custom',
          message: '逐字稿 segment 必须升序且不重叠',
          path: ['transcript', 'segments', index, 'start_ms'],
        });
      }
      previousEnd = segment.end_ms;
    });
    const text = report.transcript.segments.map((segment) => segment.text).join('');
    if (text !== report.transcript.text) {
      ctx.addIssue({
        code: 'custom',
        message: 'transcript.text 必须等于 segments 拼接',
        path: ['transcript', 'text'],
      });
    }
    if (report.comments_used === 0 && report.pain_points.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: '无授权评论时不得编造评论痛点',
        path: ['pain_points'],
      });
    }
    for (const node of report.structure) {
      if (node.end_ms > report.duration_ms) {
        ctx.addIssue({
          code: 'custom',
          message: '结构节点超出 duration',
          path: ['structure'],
        });
      }
    }
    if (report.hook.end_ms > report.duration_ms) {
      ctx.addIssue({ code: 'custom', message: '钩子超出 duration', path: ['hook', 'end_ms'] });
    }
  });

export type AuthorizedComment = z.infer<typeof authorizedCommentSchema>;
export type DeconstructSourceKind = (typeof DECONSTRUCT_SOURCE_KINDS)[number];
export type DeconstructTranscriptSegment = z.infer<typeof transcriptSegmentSchema>;
export type DeconstructReport = z.infer<typeof deconstructReportSchema>;

export function parseDeconstructReport(value: unknown): DeconstructReport {
  return parseContract(deconstructReportSchema, value, 'deconstruct_report');
}

export { relativePathSchema };
