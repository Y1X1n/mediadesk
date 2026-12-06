import { z } from 'zod';
import {
  accountIdSchema,
  isoUtcSchema,
  parseContract,
  schemaVersionSchema,
} from './common.js';
import { REFERENCE_ID_PATTERN } from './workbench.js';

export const ANGLE_ID_PATTERN = /^ang_[a-f0-9]{8}$/;
export const PROPOSAL_ID_PATTERN = /^prp_[a-f0-9]{8}$/;
export const ROUND_ID_PATTERN = /^rnd_[a-f0-9]{8}$/;
export const EVIDENCE_ID_PATTERN = /^ev_[a-f0-9]{8}$/;
export const DECISION_ID_PATTERN = /^dec_[a-f0-9]{8}$/;

export const angleLocatorSchema = z
  .object({
    kind: z.enum(['time', 'sentence', 'manual']),
    start_ms: z.number().int().min(0).optional(),
    end_ms: z.number().int().min(1).optional(),
    quote: z.string().min(1).max(500).optional(),
  })
  .strict()
  .superRefine((locator, ctx) => {
    if (locator.kind === 'time') {
      if (locator.start_ms === undefined || locator.end_ms === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'time 定位必须提供 start_ms/end_ms',
          path: ['start_ms'],
        });
      } else if (locator.end_ms <= locator.start_ms) {
        ctx.addIssue({ code: 'custom', message: 'end_ms 必须大于 start_ms', path: ['end_ms'] });
      }
    }
    if (locator.kind === 'sentence' && locator.quote === undefined) {
      ctx.addIssue({ code: 'custom', message: 'sentence 定位必须提供 quote', path: ['quote'] });
    }
    if (
      locator.kind === 'manual' &&
      locator.start_ms === undefined &&
      locator.quote === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'manual 定位必须提供 start_ms 或 quote',
        path: ['kind'],
      });
    }
  });

export const angleSchema = z
  .object({
    schema_version: schemaVersionSchema,
    angle_id: z
      .string()
      .regex(ANGLE_ID_PATTERN, { message: 'angle_id 必须匹配 ^ang_[a-f0-9]{8}$' }),
    account_id: accountIdSchema,
    reference_id: z
      .string()
      .regex(REFERENCE_ID_PATTERN, { message: 'reference_id 必须匹配 ^ref_[a-f0-9]{8}$' }),
    statement: z.string().min(1).max(200),
    audience: z.string().min(1).max(120),
    locator: angleLocatorSchema,
    limitations: z.string().max(300).optional(),
    /** 本账号采用理由（跨账号各自保存，互不覆盖）。 */
    rationale: z.string().min(1).max(300),
    created_by: z.string().min(1).max(80),
    created_at: isoUtcSchema,
    updated_at: isoUtcSchema,
  })
  .strict();

export const proposalStatusSchema = z.enum([
  'draft',
  'reviewing',
  'needs_evidence',
  'rejected',
  'approved',
  'filed',
]);

export const proposalGoalSchema = z.enum(['traffic', 'persona', 'conversion']);

export const proposalObjectionSchema = z
  .object({
    by: z.string().min(1).max(80),
    reason: z.string().min(1).max(500),
    at: isoUtcSchema,
  })
  .strict();

export const proposalGapSchema = z
  .object({
    kind: z.enum(['missing_shot', 'missing_fact', 'missing_time']),
    note: z.string().min(1).max(300),
  })
  .strict();

export const proposalSchema = z
  .object({
    schema_version: schemaVersionSchema,
    proposal_id: z
      .string()
      .regex(PROPOSAL_ID_PATTERN, { message: 'proposal_id 必须匹配 ^prp_[a-f0-9]{8}$' }),
    account_id: accountIdSchema,
    goal: proposalGoalSchema,
    title: z.string().min(1).max(120),
    audience_reason: z.string().min(1).max(500),
    angle_ids: z.array(z.string().regex(ANGLE_ID_PATTERN)).min(1).max(10),
    reference_ids: z.array(z.string().regex(REFERENCE_ID_PATTERN)).min(1).max(20),
    evidence_ids: z.array(z.string().regex(EVIDENCE_ID_PATTERN)).max(50).default([]),
    objections: z.array(proposalObjectionSchema).max(20).default([]),
    gaps: z.array(proposalGapSchema).max(20).default([]),
    status: proposalStatusSchema,
    decision_id: z.string().min(1).max(80).nullable().optional(),
    sheet_id: z.string().min(1).max(40).nullable().optional(),
    round_id: z.string().regex(ROUND_ID_PATTERN),
    created_at: isoUtcSchema,
    updated_at: isoUtcSchema,
  })
  .strict()
  .superRefine((proposal, ctx) => {
    if (proposal.status === 'filed' && proposal.sheet_id == null) {
      ctx.addIssue({ code: 'custom', message: 'filed 必须绑定 sheet_id', path: ['sheet_id'] });
    }
  });

export const reviewTaskKindSchema = z.enum(['propose', 'verify', 'review']);
export const reviewTaskStatusSchema = z.enum([
  'pending',
  'running',
  'succeeded',
  'failed',
  'skipped',
]);

export const reviewTaskSchema = z
  .object({
    kind: reviewTaskKindSchema,
    status: reviewTaskStatusSchema,
    output_ref: z.string().max(300).nullable().default(null),
    error: z.string().max(500).nullable().default(null),
  })
  .strict();

export const reviewRoundSchema = z
  .object({
    schema_version: schemaVersionSchema,
    round_id: z.string().regex(ROUND_ID_PATTERN, { message: 'round_id 必须匹配 ^rnd_[a-f0-9]{8}$' }),
    account_id: accountIdSchema,
    goal: proposalGoalSchema,
    proposal_ids: z.array(z.string().regex(PROPOSAL_ID_PATTERN)).max(50).default([]),
    inputs: z
      .object({
        account_id: accountIdSchema,
        goal: proposalGoalSchema,
        angle_ids: z.array(z.string().regex(ANGLE_ID_PATTERN)).max(20).default([]),
        reference_ids: z.array(z.string().regex(REFERENCE_ID_PATTERN)).max(20).default([]),
        /** 本批自有素材（用于核查；未附则核查不得断言）。 */
        own_media_ids: z.array(z.string().min(1).max(100)).max(50).default([]),
      })
      .strict(),
    tasks: z.array(reviewTaskSchema).max(10).default([]),
    started_at: isoUtcSchema,
    finished_at: isoUtcSchema.nullable().default(null),
  })
  .strict();

export const evidenceLocatorKindSchema = z.enum(['manual', 'transcript', 'estimated']);

/** 补拍清单：待补素材时列出具体缺口（对应 proposal.gaps）。 */
export const reshootItemSchema = z
  .object({
    kind: z.enum(['missing_shot', 'missing_fact', 'missing_time']),
    note: z.string().min(1).max(300),
  })
  .strict();

export const decisionOutcomeSchema = z.enum(['approve', 'needs_evidence', 'reject']);

/**
 * 人工裁决：主编对提案的最终决定。
 * - approve：必须由主编确认核心事实（confirmed_facts 非空）；
 * - needs_evidence：附补拍清单，提案回到 reviewing 可再次送审；
 * - reject：保留原因与异议，终态不可直接改回（只能克隆新提案）。
 */
export const decisionSchema = z
  .object({
    schema_version: schemaVersionSchema,
    decision_id: z
      .string()
      .regex(DECISION_ID_PATTERN, { message: 'decision_id 必须匹配 ^dec_[a-f0-9]{8}$' }),
    account_id: accountIdSchema,
    proposal_id: z
      .string()
      .regex(PROPOSAL_ID_PATTERN, { message: 'proposal_id 必须匹配 ^prp_[a-f0-9]{8}$' }),
    decided_by: z.string().min(1).max(80),
    outcome: decisionOutcomeSchema,
    reason: z.string().min(1).max(1000),
    /** 主编确认的核心事实（approve 时非空；AI 不得替代）。 */
    confirmed_facts: z.array(z.string().min(1).max(500)).max(50).default([]),
    /** 保留的异议（不静默删除）。 */
    objections_kept: z
      .array(
        z
          .object({
            by: z.string().min(1).max(80),
            reason: z.string().min(1).max(500),
          })
          .strict(),
      )
      .max(20)
      .default([]),
    /** 待补素材时的补拍清单；approve/reject 时为空。 */
    reshoot_list: z.array(reshootItemSchema).max(20).default([]),
    decided_at: isoUtcSchema,
  })
  .strict()
  .superRefine((decision, ctx) => {
    if (decision.outcome === 'approve' && decision.confirmed_facts.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: '立项必须由主编确认核心事实（confirmed_facts 非空）',
        path: ['confirmed_facts'],
      });
    }
    if (decision.outcome === 'needs_evidence' && decision.reshoot_list.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: '待补素材必须列出补拍清单',
        path: ['reshoot_list'],
      });
    }
    if (decision.outcome === 'reject' && decision.reshoot_list.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: '淘汰不应附补拍清单（可改选待补）',
        path: ['reshoot_list'],
      });
    }
  });

export const evidenceTimeRangeSchema = z
  .object({
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
  })
  .strict()
  .superRefine((range, ctx) => {
    if (range.end_ms <= range.start_ms) {
      ctx.addIssue({ code: 'custom', message: 'end_ms 必须大于 start_ms', path: ['end_ms'] });
    }
  });

export const evidenceLinkSchema = z
  .object({
    schema_version: schemaVersionSchema,
    evidence_id: z
      .string()
      .regex(EVIDENCE_ID_PATTERN, { message: 'evidence_id 必须匹配 ^ev_[a-f0-9]{8}$' }),
    account_id: accountIdSchema,
    source_kind: z.enum(['own_media', 'reference']),
    source_id: z.string().min(1).max(200),
    /** 原话或镜头说明二选一。 */
    quote: z.string().min(1).max(1000).nullable().default(null),
    shot_note: z.string().min(1).max(1000).nullable().default(null),
    speaker: z.string().max(120).nullable().default(null),
    action_object: z.string().max(200).nullable().default(null),
    time_range: evidenceTimeRangeSchema,
    locator_kind: evidenceLocatorKindSchema,
    stale: z.boolean().default(false),
    created_at: isoUtcSchema,
  })
  .strict()
  .superRefine((link, ctx) => {
    if (link.quote === null && link.shot_note === null) {
      ctx.addIssue({ code: 'custom', message: 'quote 与 shot_note 至少提供一个', path: ['quote'] });
    }
  });

export type Angle = z.infer<typeof angleSchema>;
export type AngleLocator = z.infer<typeof angleLocatorSchema>;
export type Proposal = z.infer<typeof proposalSchema>;
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;
export type ProposalGoal = z.infer<typeof proposalGoalSchema>;
export type ReviewTask = z.infer<typeof reviewTaskSchema>;
export type ReviewRound = z.infer<typeof reviewRoundSchema>;
export type EvidenceLink = z.infer<typeof evidenceLinkSchema>;
export type Decision = z.infer<typeof decisionSchema>;
export type DecisionOutcome = z.infer<typeof decisionOutcomeSchema>;
export type ReshootItem = z.infer<typeof reshootItemSchema>;

export function parseAngle(value: unknown): Angle {
  return parseContract(angleSchema, value, 'angle');
}
export function parseProposal(value: unknown): Proposal {
  return parseContract(proposalSchema, value, 'proposal');
}
export function parseReviewRound(value: unknown): ReviewRound {
  return parseContract(reviewRoundSchema, value, 'review_round');
}
export function parseEvidenceLink(value: unknown): EvidenceLink {
  return parseContract(evidenceLinkSchema, value, 'evidence_link');
}
export function parseDecision(value: unknown): Decision {
  return parseContract(decisionSchema, value, 'decision');
}
