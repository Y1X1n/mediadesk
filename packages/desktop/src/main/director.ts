import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  atomicWriteJson,
  parseAngle,
  resolveWorkspacePath,
  type Angle,
  type Decision,
  type Proposal,
} from '@mediadesk/core';
import { readDeconstructReport } from '@mediadesk/deconstruct';
import { readReference, saveReference } from '@mediadesk/radar';
import {
  ANGLES_ROOT,
  createFixtureAngleEngine,
  createFixtureDiscussionEngine,
  decideProposal,
  directorError,
  DIRECTOR_NOT_FOUND,
  extractAngle,
  fileProposal,
  listDecisions,
  listProposals,
  persistRoundEvidence,
  resubmitProposal,
  runProposalRound,
  saveAngle,
  saveProposal,
  type AngleEngine,
  type DiscussionEngine,
  type OwnMediaSegment,
  type ReferenceSource,
} from '@mediadesk/director';
import type {
  AngleCandidateDto,
  AngleDto,
  AngleExtractResultDto,
  DecisionDto,
  DecisionHistoryDto,
  DecisionOutcomeDto,
  DiscussionRoundDto,
  ProposalSummaryDto,
} from '../shared/ipc.js';

export interface DirectorDataOptions {
  root: string;
  now?: () => Date;
  angleEngine?: AngleEngine;
  discussionEngine?: DiscussionEngine;
  /** 主编标识（裁决权限）；缺省取 env.MEDIADESK_CHIEF_EDITOR 或 'chief'。 */
  chiefEditorId?: string;
}

interface SegmentInput {
  start_ms: number;
  end_ms: number;
  text: string;
  speaker?: string | undefined;
}

interface LocatorInput {
  kind: 'time' | 'sentence' | 'manual';
  startMs?: number | undefined;
  endMs?: number | undefined;
  quote?: string | undefined;
}

function toLocatorDto(locator: Angle['locator']): AngleCandidateDto['locator'] {
  return {
    kind: locator.kind,
    ...(locator.start_ms === undefined ? {} : { startMs: locator.start_ms }),
    ...(locator.end_ms === undefined ? {} : { endMs: locator.end_ms }),
    ...(locator.quote === undefined ? {} : { quote: locator.quote }),
  };
}

function toAngleDto(angle: Angle): AngleDto {
  return {
    angleId: angle.angle_id,
    accountId: angle.account_id,
    referenceId: angle.reference_id,
    statement: angle.statement,
    audience: angle.audience,
    locator: toLocatorDto(angle.locator),
    limitations: angle.limitations ?? null,
    rationale: angle.rationale,
    createdBy: angle.created_by,
  };
}

function toDecisionDto(decision: Decision): DecisionDto {
  return {
    decisionId: decision.decision_id,
    proposalId: decision.proposal_id,
    decidedBy: decision.decided_by,
    outcome: decision.outcome,
    reason: decision.reason,
    confirmedFacts: decision.confirmed_facts,
    objectionsKept: decision.objections_kept.map((objection) => ({
      by: objection.by,
      reason: objection.reason,
    })),
    reshootList: decision.reshoot_list.map((item) => ({ kind: item.kind, note: item.note })),
    decidedAt: decision.decided_at,
  };
}

function toProposalSummaryDto(proposal: Proposal): ProposalSummaryDto {
  return {
    proposalId: proposal.proposal_id,
    accountId: proposal.account_id,
    title: proposal.title,
    audienceReason: proposal.audience_reason,
    status: proposal.status,
    goal: proposal.goal,
    angleIds: proposal.angle_ids,
    referenceIds: proposal.reference_ids,
    evidenceIds: proposal.evidence_ids,
    objections: proposal.objections.map((objection) => ({
      by: objection.by,
      reason: objection.reason,
      at: objection.at,
    })),
    gaps: proposal.gaps.map((gap) => ({ kind: gap.kind, note: gap.note })),
    decisionId: proposal.decision_id ?? null,
    sheetId: proposal.sheet_id ?? null,
    updatedAt: proposal.updated_at,
  };
}

/**
 * 桌面编导数据层：角度提取/保存 + 讨论轮（离线 fixture 引擎，可注入）。
 * 参考作品段落由调用方提供（来自拆解转写）；无段落时提取会明确拒绝，不编造。
 */
export class DirectorData {
  private readonly options: DirectorDataOptions;
  private readonly angleEngine: AngleEngine;
  private readonly discussionEngine: DiscussionEngine;
  private readonly chiefEditorId: string;

  constructor(options: DirectorDataOptions) {
    this.options = options;
    this.angleEngine = options.angleEngine ?? createFixtureAngleEngine();
    this.discussionEngine = options.discussionEngine ?? createFixtureDiscussionEngine();
    this.chiefEditorId = options.chiefEditorId ?? 'chief';
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async referenceSource(
    accountId: string,
    referenceId: string,
    segments: SegmentInput[] = [],
  ): Promise<ReferenceSource> {
    const item = await readReference(this.options.root, accountId, referenceId);
    if (item === undefined) {
      throw directorError(DIRECTOR_NOT_FOUND, '参考作品不存在或不属于该账号', {
        details: { reference_id: referenceId },
      });
    }
    return {
      reference_id: item.reference_id,
      account_id: accountId,
      title: item.title,
      author: item.author,
      segments: segments.map((segment) => ({
        start_ms: segment.start_ms,
        end_ms: segment.end_ms,
        text: segment.text,
        ...(segment.speaker === undefined ? {} : { speaker: segment.speaker }),
      })),
    };
  }

  async extractAngles(input: {
    accountId: string;
    referenceId: string;
    segments?: SegmentInput[] | undefined;
  }): Promise<AngleExtractResultDto> {
    const reference = await this.referenceSource(input.accountId, input.referenceId, input.segments);
    const result = await extractAngle(this.angleEngine, {
      accountId: input.accountId,
      reference,
      createdBy: 'editor',
      now: this.now(),
    });
    return {
      referenceId: result.referenceId,
      candidates: result.candidates.map((candidate) => ({
        statement: candidate.statement,
        audience: candidate.audience,
        locator: toLocatorDto({
          kind: candidate.locator.kind,
          ...(candidate.locator.start_ms === undefined ? {} : { start_ms: candidate.locator.start_ms }),
          ...(candidate.locator.end_ms === undefined ? {} : { end_ms: candidate.locator.end_ms }),
          ...(candidate.locator.quote === undefined ? {} : { quote: candidate.locator.quote }),
        }),
        limitations: candidate.limitations ?? null,
        rationale: candidate.rationale,
      })),
      dropped: result.droppedCandidates ?? [],
    };
  }

  /**
   * 从拆解报告段落提取角度（F02）：预填来源与段落，定位必须落在报告转写内。
   * 来源作品需已存在（先留作参考）；报告不存在时明确拒绝，不伪造时间轴。
   */
  async extractAnglesFromReport(input: {
    accountId: string;
    referenceId: string;
    sheetId: string;
  }): Promise<AngleExtractResultDto> {
    const report = await readDeconstructReport(this.options.root, input.accountId, input.sheetId);
    const segments: SegmentInput[] = report.transcript.segments.map((segment) => ({
      start_ms: segment.start_ms,
      end_ms: segment.end_ms,
      text: segment.text,
    }));
    return this.extractAngles({
      accountId: input.accountId,
      referenceId: input.referenceId,
      segments,
    });
  }

  /** 把拆解报告段落对应的参考作品留作参考（若尚未存在），返回 referenceId。 */
  async keepReportReference(input: {
    accountId: string;
    sheetId: string;
  }): Promise<{ referenceId: string }> {
    const report = await readDeconstructReport(this.options.root, input.accountId, input.sheetId);
    const reference = await saveReference({
      root: this.options.root,
      accountId: input.accountId,
      source: 'user_import',
      sourceItemId: `deconstruct_${input.sheetId}`,
      author: '自有拆解',
      title: `拆解报告 ${input.sheetId}：${report.hook.text}`.slice(0, 200),
      license: 'user_owned',
      usageScope: 'internal_reference',
      ...(this.options.now === undefined ? {} : { now: this.options.now }),
    });
    return { referenceId: reference.reference_id };
  }

  async saveAngle(input: {
    accountId: string;
    referenceId: string;
    statement: string;
    audience: string;
    locator: LocatorInput;
    limitations?: string | undefined;
    rationale: string;
    createdBy: string;
  }): Promise<AngleDto> {
    const reference = await this.referenceSource(input.accountId, input.referenceId);
    const angle = await saveAngle(
      this.options.root,
      {
        accountId: input.accountId,
        referenceId: input.referenceId,
        statement: input.statement,
        audience: input.audience,
        locator: {
          kind: input.locator.kind,
          ...(input.locator.startMs === undefined ? {} : { start_ms: input.locator.startMs }),
          ...(input.locator.endMs === undefined ? {} : { end_ms: input.locator.endMs }),
          ...(input.locator.quote === undefined ? {} : { quote: input.locator.quote }),
        },
        ...(input.limitations === undefined ? {} : { limitations: input.limitations }),
        rationale: input.rationale,
        createdBy: input.createdBy,
        now: () => this.now(),
      },
      new Map([[reference.reference_id, reference]]),
    );
    return toAngleDto(angle);
  }

  async listAngles(accountId: string): Promise<AngleDto[]> {
    const dir = resolveWorkspacePath(this.options.root, `${ANGLES_ROOT}${accountId}`, 'angles');
    let entries;
    try {
      entries = await readdir(dir);
    } catch {
      return [];
    }
    const angles: AngleDto[] = [];
    for (const entry of entries.sort()) {
      if (!/^ang_[a-f0-9]{8}\.json$/.test(entry)) {
        continue;
      }
      try {
        const angle = parseAngle(JSON.parse(await readFile(join(dir, entry), 'utf8')) as unknown);
        if (angle.account_id === accountId) {
          angles.push(toAngleDto(angle));
        }
      } catch {
        // 损坏跳过
      }
    }
    return angles;
  }

  async runDiscussion(input: {
    accountId: string;
    goal: 'traffic' | 'persona' | 'conversion';
    angleIds: string[];
    referenceIds: string[];
    ownMedia?:
      | Array<{
          mediaId: string;
          startMs: number;
          endMs: number;
          text?: string | undefined;
          shotNote?: string | undefined;
          speaker?: string | undefined;
          actionObject?: string | undefined;
        }>
      | undefined;
    /** 参考作品的转写段落（来自拆解报告）；缺省为空（核查不得凭空断言）。 */
    referenceSegments?: Array<{
      referenceId: string;
      segments: Array<{ start_ms: number; end_ms: number; text: string; speaker?: string | undefined }>;
    }> | undefined;
  }): Promise<DiscussionRoundDto> {
    const angles = (await this.listAngles(input.accountId)).filter((angle) =>
      input.angleIds.includes(angle.angleId),
    );
    const references: ReferenceSource[] = [];
    const segmentsById = new Map(
      (input.referenceSegments ?? []).map((entry) => [entry.referenceId, entry.segments]),
    );
    for (const referenceId of input.referenceIds) {
      references.push(
        await this.referenceSource(input.accountId, referenceId, segmentsById.get(referenceId) ?? []),
      );
    }
    const ownMedia: OwnMediaSegment[] = (input.ownMedia ?? []).map((segment) => ({
      media_id: segment.mediaId,
      start_ms: segment.startMs,
      end_ms: segment.endMs,
      ...(segment.text === undefined ? {} : { text: segment.text }),
      ...(segment.shotNote === undefined ? {} : { shot_note: segment.shotNote }),
      ...(segment.speaker === undefined ? {} : { speaker: segment.speaker }),
      ...(segment.actionObject === undefined ? {} : { action_object: segment.actionObject }),
    }));
    const stamp = this.now().toISOString();
    const result = await runProposalRound({
      accountId: input.accountId,
      goal: input.goal,
      angleIds: input.angleIds,
      referenceIds: input.referenceIds,
      ownMedia,
      references,
      angles: angles.map((angle) => ({
        schema_version: 1 as const,
        angle_id: angle.angleId,
        account_id: angle.accountId,
        reference_id: angle.referenceId,
        statement: angle.statement,
        audience: angle.audience,
        locator: {
          kind: angle.locator.kind,
          ...(angle.locator.startMs === undefined ? {} : { start_ms: angle.locator.startMs }),
          ...(angle.locator.endMs === undefined ? {} : { end_ms: angle.locator.endMs }),
          ...(angle.locator.quote === undefined ? {} : { quote: angle.locator.quote }),
        },
        ...(angle.limitations === null ? {} : { limitations: angle.limitations }),
        rationale: angle.rationale,
        created_by: angle.createdBy,
        created_at: stamp,
        updated_at: stamp,
      })),
      engine: this.discussionEngine,
      now: () => this.now(),
    });
    const roundPath = resolveWorkspacePath(
      this.options.root,
      `public_pool/director/rounds/${result.round.account_id}/${result.round.round_id}.json`,
      'review_round',
    );
    await mkdir(dirname(roundPath), { recursive: true });
    await atomicWriteJson(roundPath, result.round);
    // 持久化提案供人工裁决（跨账号目录隔离）。
    for (const entry of result.proposals) {
      await saveProposal(this.options.root, entry.proposal);
    }
    // F07：证据链接落盘（含首次来源说明快照），供交付视图事实定位与失效提示。
    await persistRoundEvidence(
      this.options.root,
      input.accountId,
      result.proposals.map((entry) => ({
        evidence_ids: entry.proposal.evidence_ids,
        evidence: entry.evidence,
      })),
      { now: () => this.now() },
    );
    return {
      roundId: result.round.round_id,
      tasks: result.round.tasks.map((task) => ({
        kind: task.kind,
        status: task.status,
        outputRef: task.output_ref,
      })),
      proposals: result.proposals.map((entry) => ({
        proposalId: entry.proposal.proposal_id,
        title: entry.proposal.title,
        audienceReason: entry.proposal.audience_reason,
        status: entry.proposal.status,
        angleIds: entry.proposal.angle_ids,
        referenceIds: entry.proposal.reference_ids,
        evidence: entry.evidence.map((evidence) => ({
          evidenceId: evidence.evidence_id,
          sourceKind: evidence.source_kind,
          sourceId: evidence.source_id,
          quote: evidence.quote,
          shotNote: evidence.shot_note,
          speaker: evidence.speaker,
          actionObject: evidence.action_object,
          startMs: evidence.time_range.start_ms,
          endMs: evidence.time_range.end_ms,
          locatorKind: evidence.locator_kind,
        })),
        basis: entry.basis,
        verify: entry.verify.map((finding) => ({
          kind: finding.kind,
          verdict: finding.verdict,
          detail: finding.detail,
          basis: finding.basis,
          locator:
            finding.locator === undefined
              ? null
              : {
                  sourceKind: finding.locator.source_kind,
                  sourceId: finding.locator.source_id,
                  startMs: finding.locator.start_ms,
                  endMs: finding.locator.end_ms,
                },
        })),
        review: entry.review.map((finding) => ({
          kind: finding.kind,
          detail: finding.detail,
          basis: finding.basis,
        })),
        gaps: entry.proposal.gaps.map((gap) => ({ kind: gap.kind, note: gap.note })),
        objections: entry.proposal.objections.map((objection) => ({
          by: objection.by,
          reason: objection.reason,
          at: objection.at,
        })),
      })),
      emptyReason: result.emptyReason,
      startedAt: result.round.started_at,
      finishedAt: result.round.finished_at,
    };
  }

  /** 列出本账号提案（裁决面板用；跨账号隔离）。 */
  async listProposals(accountId: string): Promise<ProposalSummaryDto[]> {
    const proposals = await listProposals(this.options.root, accountId);
    return proposals.map(toProposalSummaryDto);
  }

  /** 读取某提案的全部裁决历史（append-only；跨账号不可见）。 */
  async decisionHistory(input: {
    accountId: string;
    proposalId: string;
  }): Promise<DecisionHistoryDto> {
    const decisions = await listDecisions(this.options.root, input.accountId, input.proposalId);
    return {
      proposalId: input.proposalId,
      decisions: decisions.map(toDecisionDto),
    };
  }

  /**
   * 人工裁决：主编对提案做 approve/needs_evidence/reject。
   * 非主编（decidedBy ≠ chiefEditorId）由服务层拒绝（MD_DIRECTOR_NOT_CHIEF）。
   */
  async decide(input: {
    accountId: string;
    proposalId: string;
    decidedBy: string;
    outcome: DecisionOutcomeDto;
    reason: string;
    confirmedFacts?: string[] | undefined;
    reshootList?:
      | Array<{ kind: 'missing_shot' | 'missing_fact' | 'missing_time'; note: string }>
      | undefined;
  }): Promise<DecisionHistoryDto> {
    const result = await decideProposal(this.options.root, {
      accountId: input.accountId,
      proposalId: input.proposalId,
      decidedBy: input.decidedBy,
      chiefEditorId: this.chiefEditorId,
      outcome: input.outcome,
      reason: input.reason,
      ...(input.confirmedFacts === undefined ? {} : { confirmedFacts: input.confirmedFacts }),
      ...(input.reshootList === undefined ? {} : { reshootList: input.reshootList }),
      now: () => this.now(),
    });
    return {
      proposalId: result.proposal.proposal_id,
      decisions: result.history.map(toDecisionDto),
    };
  }

  /** 补证后重新送审：needs_evidence → reviewing。 */
  async resubmit(input: { accountId: string; proposalId: string }): Promise<ProposalSummaryDto> {
    const proposal = await resubmitProposal(this.options.root, {
      accountId: input.accountId,
      proposalId: input.proposalId,
      now: () => this.now(),
    });
    return toProposalSummaryDto(proposal);
  }

  /** F05 立项：已批准提案 → 1_brief 制片单（幂等）。 */
  async adopt(input: {
    accountId: string;
    proposalId: string;
    coreStory?: string | undefined;
    ownMediaIds?: string[] | undefined;
    timeRange?: { start_ms: number; end_ms: number } | undefined;
  }): Promise<{ proposalId: string; sheetId: string; created: boolean }> {
    const result = await fileProposal(this.options.root, {
      accountId: input.accountId,
      proposalId: input.proposalId,
      ...(input.coreStory === undefined ? {} : { coreStory: input.coreStory }),
      ...(input.ownMediaIds === undefined ? {} : { ownMediaIds: input.ownMediaIds }),
      ...(input.timeRange === undefined ? {} : { timeRange: input.timeRange }),
      now: () => this.now(),
    });
    return { proposalId: result.proposalId, sheetId: result.sheetId, created: result.created };
  }
}
