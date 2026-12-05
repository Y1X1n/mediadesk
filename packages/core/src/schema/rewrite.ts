import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  schemaVersionSchema,
  sheetIdSchema,
} from './common.js';

export const REWRITE_SECTIONS = ['hook', 'pain', 'solution', 'evidence', 'turn', 'action'] as const;
export const REWRITE_STYLES = ['oral', 'insight', 'story'] as const;
export const REWRITE_STYLE_LABELS: Record<(typeof REWRITE_STYLES)[number], string> = {
  oral: '口语',
  insight: '干货',
  story: '故事',
};

export const rewriteSectionSchema = z.enum(REWRITE_SECTIONS);
export const rewriteStyleSchema = z.enum(REWRITE_STYLES);

/** 评论融合输入：只接受授权来源（官方 API/用户导出），不含未授权抓取。 */
export const authorizedCommentSchema = z
  .object({
    id: z.string().min(1).max(100),
    text: z.string().min(1).max(2000),
    source: z.enum(['official_api', 'user_export']),
    authorized: z.literal(true),
  })
  .strict();

export const rewriteSixPointSchema = z
  .object({
    hook: z.string().min(1).max(1000),
    pain: z.string().min(1).max(1000),
    solution: z.string().min(1).max(2000),
    evidence: z.string().min(1).max(2000),
    turn: z.string().min(1).max(1000),
    action: z.string().min(1).max(1000),
  })
  .strict();

export const rewriteRiskSchema = z
  .object({
    category: z.enum(['violation', 'superlative', 'diversion', 'rate_limit', 'duplicate']),
    severity: z.enum(['high', 'medium', 'low']),
    excerpt: z.string().min(1).max(200),
    suggestion: z.string().min(1).max(500),
  })
  .strict();

export const rewriteReviewSchema = z
  .object({
    passed: z.boolean(),
    risks: z.array(rewriteRiskSchema),
    disclaimer: z.string().min(1).max(300),
    model_reviewed: z.boolean(),
    checked_at: isoUtcSchema,
  })
  .strict();

export const rewriteScoreItemSchema = z
  .object({
    key: z.enum(['hook', 'resonance', 'speakability', 'structure']),
    score: z.number().int().min(0).max(25),
    reason: z.string().min(1).max(300),
  })
  .strict();

export const rewriteScoreSchema = z
  .object({
    total: z.number().int().min(0).max(100),
    items: z.array(rewriteScoreItemSchema).length(4),
    disclaimer: z.string().min(1).max(300),
  })
  .strict()
  .superRefine((score, ctx) => {
    const sum = score.items.reduce((total, item) => total + item.score, 0);
    if (sum !== score.total) {
      ctx.addIssue({
        code: 'custom',
        message: 'total 必须等于四项之和',
        path: ['total'],
      });
    }
    const keys = new Set(score.items.map((item) => item.key));
    if (keys.size !== 4) {
      ctx.addIssue({ code: 'custom', message: '评分必须覆盖 hook/resonance/speakability/structure', path: ['items'] });
    }
  });

export const rewriteVariantSchema = z
  .object({
    style: rewriteStyleSchema,
    style_label: z.string().min(1).max(20),
    six_point: rewriteSixPointSchema,
    body_markdown: z.string().min(1).max(20_000),
    estimated_duration_sec: z.number().int().min(5).max(600),
    deai_passed: z.boolean(),
    dedup_max_similarity: z.number().min(0).max(1),
  })
  .strict();

export const rewriteTitleCandidateSchema = z
  .object({
    title: z.string().min(1).max(60),
    style: z.enum(['curiosity', 'result', 'conflict', 'howto', 'question', 'list']),
  })
  .strict();

export const rewriteReportSchema = z
  .object({
    schema_version: schemaVersionSchema,
    account_id: accountIdSchema,
    sheet_id: sheetIdSchema,
    source_kind: z.enum(['sheet', 'authorized_text']),
    comments_used: z.number().int().min(0).max(50),
    six_point: rewriteSixPointSchema,
    variants: z.array(rewriteVariantSchema).length(3),
    review: rewriteReviewSchema,
    score: rewriteScoreSchema,
    titles: z.array(rewriteTitleCandidateSchema).min(1).max(12),
    topics: z.array(z.string().min(1).max(30)).min(1).max(12),
    cache_hit: z.boolean(),
    created_at: isoUtcSchema,
  })
  .strict()
  .superRefine((report, ctx) => {
    const styles = report.variants.map((variant) => variant.style);
    if (new Set(styles).size !== 3) {
      ctx.addIssue({ code: 'custom', message: 'variants 必须覆盖口语/干货/故事三版', path: ['variants'] });
    }
  });

export type RewriteSection = z.infer<typeof rewriteSectionSchema>;
export type RewriteStyle = z.infer<typeof rewriteStyleSchema>;
export type RewriteSixPoint = z.infer<typeof rewriteSixPointSchema>;
export type RewriteRisk = z.infer<typeof rewriteRiskSchema>;
export type RewriteReview = z.infer<typeof rewriteReviewSchema>;
export type RewriteScore = z.infer<typeof rewriteScoreSchema>;
export type RewriteVariant = z.infer<typeof rewriteVariantSchema>;
export type RewriteTitleCandidate = z.infer<typeof rewriteTitleCandidateSchema>;
export type RewriteReport = z.infer<typeof rewriteReportSchema>;
export type AuthorizedComment = z.infer<typeof authorizedCommentSchema>;

export function parseRewriteReport(value: unknown): RewriteReport {
  return parseContract(rewriteReportSchema, value, 'rewrite_report');
}

export function parseAuthorizedComment(value: unknown): AuthorizedComment {
  return parseContract(authorizedCommentSchema, value, 'authorized_comment');
}
