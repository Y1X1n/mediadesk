import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  atomicWriteJson,
  parseDecision,
  parseProposal,
  resolveWorkspacePath,
  type Decision,
  type Proposal,
  type ReshootItem,
} from '@mediadesk/core';
import { directorError, DIRECTOR_INVALID, DIRECTOR_NOT_CHIEF, DIRECTOR_NOT_FOUND } from './errors.js';
import type { DecideProposalInput, DecisionResult } from './types.js';

export const PROPOSALS_ROOT = 'public_pool/director/proposals/';
export const DECISIONS_ROOT = 'public_pool/director/decisions/';

function sha8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

function decisionIdFor(
  accountId: string,
  proposalId: string,
  at: string,
  outcome: string,
  reason: string,
): string {
  return `dec_${sha8(`${accountId}\n${proposalId}\n${at}\n${outcome}\n${reason}`)}`;
}

function proposalPath(root: string, accountId: string, proposalId: string): string {
  return resolveWorkspacePath(
    root,
    `${PROPOSALS_ROOT}${accountId}/${proposalId}.json`,
    'proposal',
  );
}

function decisionPath(root: string, accountId: string, decisionId: string): string {
  return resolveWorkspacePath(
    root,
    `${DECISIONS_ROOT}${accountId}/${decisionId}.json`,
    'decision',
  );
}

/** 持久化提案（供人工裁决读取；跨账号目录隔离）。 */
export async function saveProposal(root: string, proposal: Proposal): Promise<Proposal> {
  const path = proposalPath(root, proposal.account_id, proposal.proposal_id);
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteJson(path, proposal);
  return proposal;
}

/** 读取本账号的提案；不存在/不属于该账号返回 undefined（跨账号不可见）。 */
export async function readProposal(
  root: string,
  accountId: string,
  proposalId: string,
): Promise<Proposal | undefined> {
  try {
    const value = parseProposal(
      JSON.parse(await readFile(proposalPath(root, accountId, proposalId), 'utf8')) as unknown,
    );
    return value.account_id === accountId ? value : undefined;
  } catch {
    return undefined;
  }
}

/** 列出本账号全部提案（跨账号隔离）。 */
export async function listProposals(root: string, accountId: string): Promise<Proposal[]> {
  let entries: string[];
  try {
    entries = await readdir(
      resolveWorkspacePath(root, `${PROPOSALS_ROOT}${accountId}`, 'proposals'),
    );
  } catch {
    return [];
  }
  const proposals: Proposal[] = [];
  for (const entry of entries.sort()) {
    if (!/^prp_[a-f0-9]{8}\.json$/.test(entry)) {
      continue;
    }
    const proposal = await readProposal(root, accountId, entry.replace(/\.json$/, ''));
    if (proposal !== undefined) {
      proposals.push(proposal);
    }
  }
  return proposals;
}

/** 列出提案的全部裁决记录（含历史；append-only，不删除）。 */
export async function listDecisions(
  root: string,
  accountId: string,
  proposalId: string,
): Promise<Decision[]> {
  let entries: string[];
  try {
    entries = await readdir(
      resolveWorkspacePath(root, `${DECISIONS_ROOT}${accountId}`, 'decisions'),
    );
  } catch {
    return [];
  }
  const decisions: Decision[] = [];
  for (const entry of entries.sort()) {
    if (!/^dec_[a-f0-9]{8}\.json$/.test(entry)) {
      continue;
    }
    try {
      const decision = parseDecision(
        JSON.parse(
          await readFile(decisionPath(root, accountId, entry.replace(/\.json$/, '')), 'utf8'),
        ) as unknown,
      );
      if (decision.account_id === accountId && decision.proposal_id === proposalId) {
        decisions.push(decision);
      }
    } catch {
      // 损坏记录跳过，不阻断读取。
    }
  }
  return decisions.sort((left, right) => left.decided_at.localeCompare(right.decided_at));
}

const DECIDABLE_STATUSES = new Set(['reviewing', 'needs_evidence']);

/**
 * 人工裁决：主编对提案做出 approve / needs_evidence / reject。
 * - 非主编（decidedBy ≠ chiefEditorId）→ MD_DIRECTOR_NOT_CHIEF；
 * - approve 仅在 reviewing 状态且 confirmed_facts 非空（schema 守卫）；
 * - needs_evidence 附补拍清单，提案回到 needs_evidence 可再次送审；
 * - reject 为终态，保留原因与异议，不可直接改回（只能克隆新提案）；
 * - 异议完整保留到 decision.objections_kept。
 */
export async function decideProposal(
  root: string,
  input: DecideProposalInput,
): Promise<DecisionResult> {
  if (input.decidedBy.trim() === '') {
    throw directorError(DIRECTOR_INVALID, '裁决人不能为空', { details: { field: 'decided_by' } });
  }
  if (input.decidedBy !== input.chiefEditorId) {
    throw directorError(DIRECTOR_NOT_CHIEF, '仅主编可做出裁决', {
      remediation: '由主编（配置 MEDIADESK_CHIEF_EDITOR）执行裁决；AI 不替代',
      details: { decided_by: input.decidedBy, chief_editor: input.chiefEditorId },
    });
  }
  const proposal = await readProposal(root, input.accountId, input.proposalId);
  if (proposal === undefined) {
    throw directorError(DIRECTOR_NOT_FOUND, '提案不存在或不属于该账号', {
      details: { proposal_id: input.proposalId },
    });
  }
  if (!DECIDABLE_STATUSES.has(proposal.status)) {
    throw directorError(DIRECTOR_INVALID, `提案状态 ${proposal.status} 不可裁决`, {
      remediation:
        proposal.status === 'rejected'
          ? '淘汰为终态；如需继续请克隆为新提案'
          : '仅 reviewing / needs_evidence 可裁决',
      details: { status: proposal.status, proposal_id: proposal.proposal_id },
    });
  }
  if (input.outcome === 'approve' && proposal.status !== 'reviewing') {
    throw directorError(DIRECTOR_INVALID, '证据待补的提案不得直接立项', {
      remediation: '补齐素材并重新送审（reviewing）后再裁决',
      details: { status: proposal.status },
    });
  }
  const now = (input.now ?? (() => new Date()))();
  const stamp = now.toISOString();
  const reshootList: ReshootItem[] =
    input.outcome === 'needs_evidence'
      ? (input.reshootList ?? proposal.gaps).map((gap) => ({ kind: gap.kind, note: gap.note }))
      : [];
  // 显式守卫（给出可操作中文原因；schema 仍作二次防线）。
  if (input.outcome === 'approve' && (input.confirmedFacts ?? []).length === 0) {
    throw directorError(DIRECTOR_INVALID, '立项必须由主编确认核心事实（confirmed_facts 非空）', {
      remediation: '由主编逐条确认核心事实后再批准；AI 不得替代',
      details: { field: 'confirmed_facts' },
    });
  }
  if (input.outcome === 'needs_evidence' && reshootList.length === 0) {
    throw directorError(DIRECTOR_INVALID, '待补素材必须列出补拍清单', {
      remediation: '在补拍清单中写明缺失的镜头/事实/时间',
      details: { field: 'reshoot_list' },
    });
  }
  const decision = parseDecision({
    schema_version: 1,
    decision_id: decisionIdFor(proposal.account_id, proposal.proposal_id, stamp, input.outcome, input.reason),
    account_id: proposal.account_id,
    proposal_id: proposal.proposal_id,
    decided_by: input.decidedBy,
    outcome: input.outcome,
    reason: input.reason,
    confirmed_facts: input.outcome === 'approve' ? (input.confirmedFacts ?? []) : [],
    // 异议完整保留，不因裁决结果静默删除。
    objections_kept: proposal.objections.map((objection) => ({
      by: objection.by,
      reason: objection.reason,
    })),
    reshoot_list: reshootList,
    decided_at: stamp,
  });
  const nextStatus: Proposal['status'] =
    input.outcome === 'approve'
      ? 'approved'
      : input.outcome === 'needs_evidence'
        ? 'needs_evidence'
        : 'rejected';
  const nextProposal = parseProposal({
    ...proposal,
    status: nextStatus,
    decision_id: decision.decision_id,
    gaps: input.outcome === 'needs_evidence' ? reshootList : proposal.gaps,
    updated_at: stamp,
  });

  const target = decisionPath(root, decision.account_id, decision.decision_id);
  await mkdir(dirname(target), { recursive: true });
  await atomicWriteJson(target, decision);
  await saveProposal(root, nextProposal);

  return { decision, proposal: nextProposal, history: await listDecisions(root, proposal.account_id, proposal.proposal_id) };
}

/** 补证后重新送审：needs_evidence → reviewing（其他状态拒绝）。 */
export async function resubmitProposal(
  root: string,
  input: { accountId: string; proposalId: string; now?: () => Date },
): Promise<Proposal> {
  const proposal = await readProposal(root, input.accountId, input.proposalId);
  if (proposal === undefined) {
    throw directorError(DIRECTOR_NOT_FOUND, '提案不存在或不属于该账号', {
      details: { proposal_id: input.proposalId },
    });
  }
  if (proposal.status !== 'needs_evidence') {
    throw directorError(DIRECTOR_INVALID, '仅待补素材的提案可重新送审', {
      details: { status: proposal.status },
    });
  }
  const stamp = (input.now ?? (() => new Date()))().toISOString();
  const next = parseProposal({ ...proposal, status: 'reviewing', updated_at: stamp });
  await saveProposal(root, next);
  return next;
}
