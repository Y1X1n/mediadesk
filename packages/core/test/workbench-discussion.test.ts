import { describe, expect, it } from 'vitest';
import { MdeskError } from '../src/errors.js';
import {
  angleLocatorSchema,
  angleSchema,
  evidenceLinkSchema,
  parseAngle,
  parseDecision,
  parseEvidenceLink,
  parseProposal,
  parseReviewRound,
  proposalSchema,
} from '../src/schema/workbench-discussion.js';

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

const angle = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema_version: 1,
  angle_id: 'ang_1234abcd',
  account_id: 'acc_disc',
  reference_id: 'ref_1234abcd',
  statement: '用数字建立可信度',
  audience: '本地餐饮',
  locator: { kind: 'time', start_ms: 0, end_ms: 2000 },
  rationale: '数字更有说服力',
  created_by: 'editor',
  created_at: '2026-03-01T00:00:00.000Z',
  updated_at: '2026-03-01T00:00:00.000Z',
  ...overrides,
});

describe('angle 定位约束', () => {
  it('time 需起止且递增；sentence 需引述；manual 需时间或引述', () => {
    expect(parseAngle(angle()).locator).toMatchObject({ kind: 'time', start_ms: 0, end_ms: 2000 });
    expect(angleLocatorSchema.safeParse({ kind: 'time', start_ms: 0, end_ms: 100 }).success).toBe(true);
    expect(angleLocatorSchema.safeParse({ kind: 'time', start_ms: 5, end_ms: 5 }).success).toBe(false);
    expect(angleLocatorSchema.safeParse({ kind: 'sentence' }).success).toBe(false);
    expect(angleLocatorSchema.safeParse({ kind: 'sentence', quote: '原话' }).success).toBe(true);
    expect(angleLocatorSchema.safeParse({ kind: 'manual' }).success).toBe(false);
    expect(angleLocatorSchema.safeParse({ kind: 'manual', start_ms: 0 }).success).toBe(true);
  });

  it('角度表达/理由为空或超长拒绝；非法 id 拒绝', () => {
    for (const overrides of [
      { statement: '' },
      { rationale: '' },
      { statement: 'x'.repeat(201) },
      { angle_id: 'ang_zzzz' },
      { unexpected: 1 },
    ]) {
      expect(catchMdesk(() => parseAngle(angle(overrides))).code).toBe('MD_SCHEMA_INVALID');
    }
    expect(angleSchema.safeParse(angle()).success).toBe(true);
  });
});

const proposal = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema_version: 1,
  proposal_id: 'prp_1234abcd',
  account_id: 'acc_disc',
  goal: 'conversion',
  title: '复购故事',
  audience_reason: '本地店主关心复购',
  angle_ids: ['ang_1234abcd'],
  reference_ids: ['ref_1234abcd'],
  evidence_ids: ['ev_1234abcd'],
  status: 'draft',
  round_id: 'rnd_1234abcd',
  created_at: '2026-03-01T00:00:00.000Z',
  updated_at: '2026-03-01T00:00:00.000Z',
  ...overrides,
});

describe('proposal 约束', () => {
  it('数组至少一个；filed 必须绑定 sheet_id；非法状态拒绝', () => {
    expect(parseProposal(proposal()).title).toBe('复购故事');
    expect(catchMdesk(() => parseProposal(proposal({ angle_ids: [] }))).code).toBe('MD_SCHEMA_INVALID');
    expect(catchMdesk(() => parseProposal(proposal({ status: 'filed' }))).code).toBe('MD_SCHEMA_INVALID');
    expect(parseProposal(proposal({ status: 'filed', sheet_id: '20260301_000000_abcd' })).status).toBe('filed');
    expect(catchMdesk(() => parseProposal(proposal({ status: 'unknown' }))).code).toBe('MD_SCHEMA_INVALID');
    expect(proposalSchema.safeParse(proposal()).success).toBe(true);
  });
});

describe('review_round 与 evidence_link 约束', () => {
  it('round 任务结构；证据 quote/shot_note 二选一且时间范围递增', () => {
    const round = parseReviewRound({
      schema_version: 1,
      round_id: 'rnd_1234abcd',
      account_id: 'acc_disc',
      goal: 'traffic',
      proposal_ids: ['prp_1234abcd'],
      inputs: {
        account_id: 'acc_disc',
        goal: 'traffic',
        angle_ids: ['ang_1234abcd'],
        reference_ids: ['ref_1234abcd'],
        own_media_ids: [],
      },
      tasks: [{ kind: 'propose', status: 'succeeded', output_ref: null, error: null }],
      started_at: '2026-03-01T00:00:00.000Z',
      finished_at: null,
    });
    expect(round.tasks[0]?.kind).toBe('propose');
    expect(
      catchMdesk(() => parseReviewRound({ ...round, tasks: [{ kind: 'bogus', status: 'succeeded' }] })).code,
    ).toBe('MD_SCHEMA_INVALID');

    const evidence = {
      schema_version: 1,
      evidence_id: 'ev_1234abcd',
      account_id: 'acc_disc',
      source_kind: 'reference',
      source_id: 'ref_1234abcd',
      quote: '原话',
      shot_note: null,
      speaker: '店主',
      action_object: null,
      time_range: { start_ms: 0, end_ms: 2000 },
      locator_kind: 'transcript',
      stale: false,
      created_at: '2026-03-01T00:00:00.000Z',
    };
    expect(parseEvidenceLink(evidence).quote).toBe('原话');
    expect(
      catchMdesk(() => parseEvidenceLink({ ...evidence, quote: null, shot_note: null })).code,
    ).toBe('MD_SCHEMA_INVALID');
    expect(
      catchMdesk(() => parseEvidenceLink({ ...evidence, time_range: { start_ms: 5, end_ms: 5 } })).code,
    ).toBe('MD_SCHEMA_INVALID');
    expect(evidenceLinkSchema.safeParse(evidence).success).toBe(true);
  });
});

describe('decision 约束（F04）', () => {
  const decision = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    schema_version: 1,
    decision_id: 'dec_1234abcd',
    account_id: 'acc_disc',
    proposal_id: 'prp_1234abcd',
    decided_by: 'chief_wang',
    outcome: 'approve',
    reason: '核心事实已核对',
    confirmed_facts: ['借灯者为志愿者'],
    objections_kept: [{ by: 'reviewer_b', reason: '角色疑似对调' }],
    reshoot_list: [],
    decided_at: '2026-03-05T00:00:00.000Z',
    ...overrides,
  });

  it('approve 必须 confirmed_facts 非空；needs_evidence 必须补拍清单；reject 不得附补拍', () => {
    const ok = parseDecision(decision());
    expect(ok.outcome).toBe('approve');
    expect(ok.confirmed_facts).toHaveLength(1);
    expect(ok.objections_kept).toHaveLength(1);

    expect(
      catchMdesk(() => parseDecision(decision({ confirmed_facts: [] }))).code,
    ).toBe('MD_SCHEMA_INVALID');

    const needs = parseDecision(
      decision({ outcome: 'needs_evidence', confirmed_facts: [], reshoot_list: [{ kind: 'missing_shot', note: '补拍' }] }),
    );
    expect(needs.outcome).toBe('needs_evidence');
    expect(
      catchMdesk(() => parseDecision(decision({ outcome: 'needs_evidence', confirmed_facts: [], reshoot_list: [] }))).code,
    ).toBe('MD_SCHEMA_INVALID');

    expect(
      catchMdesk(() =>
        parseDecision(decision({ outcome: 'reject', confirmed_facts: [], reshoot_list: [{ kind: 'missing_shot', note: 'x' }] })),
      ).code,
    ).toBe('MD_SCHEMA_INVALID');

    expect(
      catchMdesk(() => parseDecision(decision({ decision_id: 'bad' }))).code,
    ).toBe('MD_SCHEMA_INVALID');
    expect(
      catchMdesk(() => parseDecision(decision({ outcome: 'maybe' }))).code,
    ).toBe('MD_SCHEMA_INVALID');
  });
});
