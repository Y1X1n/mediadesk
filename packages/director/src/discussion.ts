import { createHash } from 'node:crypto';
import {
  parseEvidenceLink,
  parseProposal,
  parseReviewRound,
  type EvidenceLink,
  type Proposal,
  type ReviewRound,
  type ReviewTask,
} from '@mediadesk/core';
import { directorError, DIRECTOR_INVALID } from './errors.js';
import type {
  DiscussionEngine,
  ProposalDraft,
  ProposalRoundResult,
  ProposalWithBasis,
  ReviewFinding,
  RunProposalRoundOptions,
  VerifyFinding,
} from './types.js';

function sha8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

function roundIdFor(accountId: string, goal: string, now: string, nonce: string): string {
  return `rnd_${sha8(`${accountId}\n${goal}\n${now}\n${nonce}`)}`;
}

function evidenceIdFor(accountId: string, draftTitle: string, index: number, key: string): string {
  return `ev_${sha8(`${accountId}\n${draftTitle}\n${String(index)}\n${key}`)}`;
}

function proposalIdFor(roundId: string, title: string): string {
  return `prp_${sha8(`${roundId}\n${title}`)}`;
}

function task(kind: ReviewTask['kind'], status: ReviewTask['status'], outputRef: string | null): ReviewTask {
  return { kind, status, output_ref: outputRef, error: null };
}

/** 校验引擎产出的每条依据都必须指向具体来源（reference/own_media + 时间范围）。 */
function assertBasisPointsToSource(draft: ProposalDraft): void {
  for (const [index, evidence] of draft.evidence.entries()) {
    if (evidence.source_id.trim() === '') {
      throw directorError(DIRECTOR_INVALID, '证据缺少来源 ID', {
        remediation: '证据必须指向具体参考作品或自有素材',
        details: { field: `evidence[${String(index)}].source_id` },
      });
    }
    if (evidence.time_range.end_ms <= evidence.time_range.start_ms) {
      throw directorError(DIRECTOR_INVALID, '证据时间范围非法', {
        details: { field: `evidence[${String(index)}].time_range` },
      });
    }
  }
  if (draft.basis.length === 0) {
    throw directorError(DIRECTOR_INVALID, '候选题缺少判断依据', {
      remediation: '每个候选题必须附依据（引用证据片段/时间范围）',
      details: { field: 'basis' },
    });
  }
}

/**
 * 编导讨论一轮：提案 → 核查 → 复审。
 * - 提案数由可支持题决定，**允许 0 条**（零产出给缺口说明）；
 * - 核查只依据已附素材；未附素材时不得断言（引擎收到的 media 为空）；
 * - 复审检查重复与分歧；每项判断附依据。
 */
export async function runProposalRound(
  options: RunProposalRoundOptions,
): Promise<ProposalRoundResult> {
  const now = (options.now ?? (() => new Date()))();
  const stamp = now.toISOString();
  const roundId = roundIdFor(options.accountId, options.goal, stamp, String(Math.random()).slice(2, 8));
  const input = {
    accountId: options.accountId,
    goal: options.goal,
    angleIds: options.angleIds,
    referenceIds: options.referenceIds,
    ownMedia: options.ownMedia,
    references: options.references,
    angles: options.angles,
  };
  const drafts = await options.engine.propose(input);
  const proposeTask = task('propose', 'succeeded', `${roundId}/propose`);

  if (drafts.length === 0) {
    const round = parseReviewRound({
      schema_version: 1,
      round_id: roundId,
      account_id: options.accountId,
      goal: options.goal,
      proposal_ids: [],
      inputs: {
        account_id: options.accountId,
        goal: options.goal,
        angle_ids: options.angleIds,
        reference_ids: options.referenceIds,
        own_media_ids: options.ownMedia.map((segment) => segment.media_id),
      },
      tasks: [
        proposeTask,
        task('verify', 'skipped', null),
        task('review', 'skipped', null),
      ],
      started_at: stamp,
      finished_at: stamp,
    });
    return {
      round,
      proposals: [],
      emptyReason:
        options.ownMedia.length === 0
          ? '本批未附自有素材，无法核查人物/动作/数字，故不产出候选题'
          : '已附素材不足以支持可核查的候选题',
    };
  }

  const proposals: ProposalWithBasis[] = [];
  const allFindings: VerifyFinding[] = [];
  for (const draft of drafts) {
    assertBasisPointsToSource(draft);
    const verify = await options.engine.verify({
      draft,
      media: options.ownMedia,
      references: options.references,
    });
    allFindings.push(...verify);

    const evidence: EvidenceLink[] = draft.evidence.map((entry, index) =>
      parseEvidenceLink({
        schema_version: 1,
        evidence_id: evidenceIdFor(options.accountId, draft.title, index, entry.source_id),
        account_id: options.accountId,
        ...entry,
        created_at: stamp,
      }),
    );
    const blocking = verify.filter((finding) => finding.verdict !== 'ok');
    const status: Proposal['status'] = blocking.length > 0 ? 'needs_evidence' : 'reviewing';
    const proposal = parseProposal({
      schema_version: 1,
      proposal_id: proposalIdFor(roundId, draft.title),
      account_id: options.accountId,
      goal: options.goal,
      title: draft.title,
      audience_reason: draft.audience_reason,
      angle_ids: draft.angle_ids.length > 0 ? draft.angle_ids : options.angleIds.slice(0, 1),
      reference_ids: draft.reference_ids.length > 0 ? draft.reference_ids : options.referenceIds.slice(0, 1),
      evidence_ids: evidence.map((item) => item.evidence_id),
      objections: [],
      gaps: blocking.map((finding) => ({
        kind:
          finding.kind === 'shot'
            ? ('missing_shot' as const)
            : finding.kind === 'fact' || finding.kind === 'number'
              ? ('missing_fact' as const)
              : ('missing_time' as const),
        note: finding.detail,
      })),
      status,
      round_id: roundId,
      created_at: stamp,
      updated_at: stamp,
    });
    proposals.push({ proposal, evidence, verify, review: [], basis: draft.basis });
  }

  const review = await options.engine.review({ drafts, findings: allFindings });
  for (const entry of proposals) {
    entry.review = review;
  }

  const round: ReviewRound = parseReviewRound({
    schema_version: 1,
    round_id: roundId,
    account_id: options.accountId,
    goal: options.goal,
    proposal_ids: proposals.map((entry) => entry.proposal.proposal_id),
    inputs: {
      account_id: options.accountId,
      goal: options.goal,
      angle_ids: options.angleIds,
      reference_ids: options.referenceIds,
      own_media_ids: options.ownMedia.map((segment) => segment.media_id),
    },
    tasks: [
      proposeTask,
      task('verify', 'succeeded', `${roundId}/verify`),
      task('review', 'succeeded', `${roundId}/review`),
    ],
    started_at: stamp,
    finished_at: stamp,
  });

  return { round, proposals, emptyReason: null };
}

/** 复审判定重复/分歧（供 UI 显示）；不改变提案状态。 */
export function summarizeReview(findings: readonly ReviewFinding[]): string {
  if (findings.length === 0) {
    return '未发现重复或分歧';
  }
  return findings.map((finding) => `${finding.kind}: ${finding.detail}`).join('；');
}
