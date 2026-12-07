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
    /** 时间轴为估算时标记：该镜头建议按估算时间切分，不得当作精确时间。 */
    estimated: z.boolean().optional(),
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

export const DECONSTRUCT_VARIANT_STYLES = ['oral', 'insight', 'story'] as const;
export const DECONSTRUCT_VARIANT_LABELS: Record<(typeof DECONSTRUCT_VARIANT_STYLES)[number], string> = {
  oral: '口语',
  insight: '干货',
  story: '故事',
};

const deconstructVariantDeaiSchema = z
  .object({
    passed: z.boolean(),
    blacklist_hits: z.array(z.string()),
    rewrites: z.array(z.string()),
    checked_at: isoUtcSchema,
  })
  .strict();

export const deconstructVariantSchema = z
  .object({
    variant_id: z.enum(['v1', 'v2', 'v3']),
    style: z.enum(DECONSTRUCT_VARIANT_STYLES),
    title: z.string().min(1).max(200),
    hook: z.string().min(1).max(1000),
    body_markdown: z.string().min(1).max(20_000),
    cta: z.string().min(1).max(500),
    estimated_duration_sec: z.number().int().min(5).max(600),
    deai: deconstructVariantDeaiSchema.optional(),
  })
  .strict();

export const DECONSTRUCT_SCORE_KEYS = ['hook', 'structure', 'reuse', 'speakability'] as const;
export const DECONSTRUCT_SCORE_DISCLAIMER =
  '本地可解释评分，仅基于授权输入与规则，不代表平台官方流量预测或爆款承诺。';

const deconstructScoreItemSchema = z
  .object({
    key: z.enum(DECONSTRUCT_SCORE_KEYS),
    score: z.number().int().min(0).max(25),
    reason: z.string().min(1).max(300),
  })
  .strict();

export const deconstructScoreSchema = z
  .object({
    total: z.number().int().min(0).max(100),
    items: z.array(deconstructScoreItemSchema).length(4),
    disclaimer: z.string().min(1).max(300),
  })
  .strict()
  .superRefine((score, ctx) => {
    const sum = score.items.reduce((total, item) => total + item.score, 0);
    if (sum !== score.total) {
      ctx.addIssue({ code: 'custom', message: 'total 必须等于四项之和', path: ['total'] });
    }
    const keys = new Set(score.items.map((item) => item.key));
    if (keys.size !== 4) {
      ctx.addIssue({
        code: 'custom',
        message: '评分必须覆盖 hook/structure/reuse/speakability',
        path: ['items'],
      });
    }
  });

export const deconstructReportSchema = z
  .object({
    schema_version: schemaVersionSchema,
    account_id: accountIdSchema,
    sheet_id: sheetIdSchema,
    source_kind: z.enum(DECONSTRUCT_SOURCE_KINDS),
    source_hash: z.string().regex(/^[a-f0-9]{64}$/),
    duration_ms: z.number().int().min(1),
    /** 时间轴来源：exact / estimated（DeepSeek ASR 无时间戳）。旧报告缺省视为 exact。 */
    timing_mode: z.enum(['exact', 'estimated']).optional(),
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
    /** 3 版新稿；旧报告（DEC1）可缺省。 */
    variants: z.array(deconstructVariantSchema).max(3).optional(),
    /** 生成失败隔离：部分版本失败时记录，不阻断其余版本。 */
    variant_failures: z
      .array(
        z
          .object({
            variant_id: z.enum(['v1', 'v2', 'v3']),
            style: z.enum(DECONSTRUCT_VARIANT_STYLES),
            code: z.string().min(1).max(100),
            message: z.string().min(1).max(500),
          })
          .strict(),
      )
      .max(3)
      .optional(),
    /** 可解释评分（钩子/结构/复用/口播），非平台官方。 */
    score: deconstructScoreSchema.optional(),
    disclaimer: z.string().min(1).max(300),
    cache_hit: z.boolean(),
    created_at: isoUtcSchema,
    /** 缓存过期时间（7 天）；未走缓存时缺省。 */
    cache_expires_at: isoUtcSchema.optional(),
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
export type DeconstructVariant = z.infer<typeof deconstructVariantSchema>;
export type DeconstructVariantStyle = (typeof DECONSTRUCT_VARIANT_STYLES)[number];
export type DeconstructScore = z.infer<typeof deconstructScoreSchema>;
export type DeconstructScoreItem = z.infer<typeof deconstructScoreItemSchema>;

export function parseDeconstructReport(value: unknown): DeconstructReport {
  return parseContract(deconstructReportSchema, value, 'deconstruct_report');
}

export { relativePathSchema };
