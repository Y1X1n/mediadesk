import type {
  Angle,
  AngleLocator,
  Decision,
  EvidenceLink,
  Proposal,
  ProposalGoal,
  ReviewRound,
  ReviewTask,
} from '@mediadesk/core';

export type { Angle, AngleLocator, Decision, EvidenceLink, Proposal, ProposalGoal, ReviewRound, ReviewTask };

export interface ReferenceSegment {
  start_ms: number;
  end_ms: number;
  text: string;
  speaker?: string;
}

export interface ReferenceSource {
  reference_id: string;
  account_id: string;
  title: string;
  author: string;
  segments: ReferenceSegment[];
}

export interface OwnMediaSegment {
  media_id: string;
  start_ms: number;
  end_ms: number;
  text?: string;
  shot_note?: string;
  speaker?: string;
  action_object?: string;
}

export interface ExtractAngleInput {
  accountId: string;
  reference: ReferenceSource;
  /** 可指定段落；缺省从全部段落提取（一条作品可多角度）。 */
  segmentIndex?: number;
  createdBy: string;
  now: Date;
}

export interface ExtractedAngleCandidate {
  statement: string;
  audience: string;
  locator: AngleLocator;
  limitations?: string;
  /** 引擎给出的理由草稿；保存前由调用方（账号编辑）确认/改写。 */
  rationale: string;
}

export interface AngleEngine {
  /** 从参考段落提取候选角度（可多条）；不得编造原文没有的事实。 */
  extract(input: {
    reference: ReferenceSource;
    segments: ReferenceSegment[];
    accountId: string;
  }): Promise<ExtractedAngleCandidate[]>;
}

export interface SaveAngleInput {
  accountId: string;
  referenceId: string;
  statement: string;
  audience: string;
  locator: AngleLocator;
  limitations?: string;
  /** 本账号采用理由（跨账号各自保存）。 */
  rationale: string;
  createdBy: string;
  now?: () => Date;
}

export interface DiscussionInput {
  accountId: string;
  goal: ProposalGoal;
  angleIds: string[];
  referenceIds: string[];
  /** 本批自有素材；未附时核查不得凭空断言。 */
  ownMedia: OwnMediaSegment[];
  references: ReferenceSource[];
  angles: Angle[];
}

export interface ProposalDraft {
  title: string;
  audience_reason: string;
  angle_ids: string[];
  reference_ids: string[];
  evidence: Array<Omit<EvidenceLink, 'schema_version' | 'evidence_id' | 'account_id' | 'created_at'>>;
  /** 引擎对每个判断给出的依据（必须指向具体来源）。 */
  basis: string[];
  /** 引擎/编辑给出的反对意见（保留，不丢弃）。 */
  objections?: Array<{ by: string; reason: string }>;
}

export interface VerifyFinding {
  kind: 'speaker' | 'action' | 'object' | 'number' | 'shot' | 'fact';
  verdict: 'ok' | 'mismatch' | 'missing_evidence';
  detail: string;
  /** 定位到原片（reference/own_media + 时间范围）。 */
  locator?: { source_kind: 'own_media' | 'reference'; source_id: string; start_ms: number; end_ms: number };
  basis: string;
}

export interface ReviewFinding {
  kind: 'duplicate' | 'disagreement' | 'gap';
  detail: string;
  related_titles: string[];
  basis: string;
}

export interface DiscussionEngine {
  /** 提案：给出候选题与受众理由；允许 0 条。 */
  propose(input: DiscussionInput): Promise<ProposalDraft[]>;
  /** 核查：只依据已附素材检查人物/动作/对象/数字/可用镜头。 */
  verify(input: { draft: ProposalDraft; media: OwnMediaSegment[]; references: ReferenceSource[] }): Promise<VerifyFinding[]>;
  /** 复审：检查重复与分歧。 */
  review(input: { drafts: ProposalDraft[]; findings: VerifyFinding[] }): Promise<ReviewFinding[]>;
}

export interface RunProposalRoundOptions {
  root?: string;
  accountId: string;
  goal: ProposalGoal;
  angleIds: string[];
  referenceIds: string[];
  ownMedia: OwnMediaSegment[];
  references: ReferenceSource[];
  angles: Angle[];
  engine: DiscussionEngine;
  /** round id 的 nonce 生成器；生产默认随机，测试可注入固定值以复现。 */
  nonce?: () => string;
  now?: () => Date;
}

export interface ProposalWithBasis {
  proposal: Proposal;
  evidence: EvidenceLink[];
  verify: VerifyFinding[];
  review: ReviewFinding[];
  /** 供 UI 展开的依据（指向证据/时间范围）。 */
  basis: string[];
}

export interface ProposalRoundResult {
  round: ReviewRound;
  proposals: ProposalWithBasis[];
  /** 零产出时给出缺口说明。 */
  emptyReason: string | null;
}

export interface DecideProposalInput {
  accountId: string;
  proposalId: string;
  /** 裁决人（必须等于 chiefEditorId，否则拒绝）。 */
  decidedBy: string;
  /** 主编标识（配置/人员）；AI 不替代。 */
  chiefEditorId: string;
  outcome: 'approve' | 'needs_evidence' | 'reject';
  reason: string;
  /** approve 必填：主编确认的核心事实（非空）。 */
  confirmedFacts?: string[];
  /** needs_evidence：补拍清单；缺省沿用提案 gaps。 */
  reshootList?: Array<{ kind: 'missing_shot' | 'missing_fact' | 'missing_time'; note: string }>;
  now?: () => Date;
}

export interface DecisionResult {
  decision: Decision;
  proposal: Proposal;
  /** 该提案全部裁决历史（append-only）。 */
  history: Decision[];
}

export interface AngleExtractionResult {
  referenceId: string;
  candidates: ExtractedAngleCandidate[];
  /** 定位无法解析到来源段落、被丢弃的候选（不编造；供 UI 提示）。 */
  droppedCandidates?: Array<{ statement: string; reason: string }>;
}

export interface FileProposalInput {
  accountId: string;
  proposalId: string;
  /** 幂等映射目录（默认工作区根）。 */
  appDir?: string;
  /** 核心事实（缺省用提案标题+受众理由）。 */
  coreStory?: string;
  /** 自有素材 ID（带入 step1_brief）。 */
  ownMediaIds?: string[];
  /** 时间段（带入 step1_brief）。 */
  timeRange?: { start_ms: number; end_ms: number };
  /** 测试注入：替换提案持久化（默认 saveProposal）；用于验证失败回滚。 */
  saveProposalFn?: (proposal: Proposal) => Promise<Proposal>;
  /** 立项锁等待：尝试次数与间隔（默认 200×25ms≈5s）；测试可缩短。 */
  lockWaitAttempts?: number;
  lockWaitMs?: number;
  now?: () => Date;
}

export interface FileProposalResult {
  proposalId: string;
  sheetId: string;
  /** true=本次新建；false=幂等命中既有 sheet。 */
  created: boolean;
  sheet: import('@mediadesk/core').Sheet;
}
