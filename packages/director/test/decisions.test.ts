import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parseProposal } from '@mediadesk/core';
import {
  DECISIONS_ROOT,
  PROPOSALS_ROOT,
  decideProposal,
  listDecisions,
  listProposals,
  readProposal,
  resubmitProposal,
  saveProposal,
  type Proposal,
} from '../src/index.js';

const NOW = () => new Date('2026-03-05T00:00:00.000Z');
const ACCOUNT = 'acc_f04';
const CHIEF = 'chief_wang';
const PROPOSAL_ID = 'prp_11112222';

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return parseProposal({
    schema_version: 1,
    proposal_id: PROPOSAL_ID,
    account_id: ACCOUNT,
    goal: 'conversion',
    title: '借灯题',
    audience_reason: '面向社区维修受众',
    angle_ids: ['ang_11112222'],
    reference_ids: ['ref_11112222'],
    evidence_ids: ['ev_11112222'],
    objections: [{ by: 'reviewer_b', reason: '角色疑似对调，需核实', at: '2026-03-04T00:00:00.000Z' }],
    gaps: [{ kind: 'missing_shot', note: '缺修复成功画面' }],
    status: 'reviewing',
    round_id: 'rnd_11112222',
    created_at: '2026-03-04T00:00:00.000Z',
    updated_at: '2026-03-04T00:00:00.000Z',
    ...overrides,
  });
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

async function seed(root: string, value: Proposal = proposal()): Promise<Proposal> {
  return saveProposal(root, value);
}

describe('F04 人工裁决：立项/待补/淘汰', () => {
  it('立项：主编确认核心事实 → approved；异议完整保留；历史 append-only', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-'));
    try {
      await seed(root);
      const result = await decideProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        decidedBy: CHIEF,
        chiefEditorId: CHIEF,
        outcome: 'approve',
        reason: '核心事实已核对，角色以原片为准',
        confirmedFacts: ['借灯者为志愿者', '原片 0–2000ms 可证'],
        now: NOW,
      });
      expect(result.decision.outcome).toBe('approve');
      expect(result.decision.confirmed_facts).toHaveLength(2);
      expect(result.proposal.status).toBe('approved');
      expect(result.proposal.decision_id).toBe(result.decision.decision_id);
      // 异议保留（不静默删除）。
      expect(result.decision.objections_kept).toEqual([
        { by: 'reviewer_b', reason: '角色疑似对调，需核实' },
      ]);
      // 历史 append-only 且可再读。
      const history = await listDecisions(root, ACCOUNT, PROPOSAL_ID);
      expect(history).toHaveLength(1);
      expect(history[0]?.decision_id).toBe(result.decision.decision_id);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('立项缺 confirmed_facts 拒绝（证据不足不得默认立项）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-'));
    try {
      await seed(root);
      const error = await catchMdesk(
        decideProposal(root, {
          accountId: ACCOUNT,
          proposalId: PROPOSAL_ID,
          decidedBy: CHIEF,
          chiefEditorId: CHIEF,
          outcome: 'approve',
          reason: '批准',
          confirmedFacts: [],
          now: NOW,
        }),
      );
      expect(error.code).toBe('MD_DIRECTOR_INVALID');
      expect(error.message).toContain('核心事实');
      // 状态未变。
      expect((await readProposal(root, ACCOUNT, PROPOSAL_ID))?.status).toBe('reviewing');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('待补：附补拍清单 → needs_evidence；补证后重新送审回到 reviewing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-'));
    try {
      await seed(root);
      const decided = await decideProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        decidedBy: CHIEF,
        chiefEditorId: CHIEF,
        outcome: 'needs_evidence',
        reason: '缺修复成功镜头，先补拍',
        reshootList: [{ kind: 'missing_shot', note: '补拍修复成功画面 3 秒' }],
        now: NOW,
      });
      expect(decided.proposal.status).toBe('needs_evidence');
      expect(decided.decision.reshoot_list).toEqual([
        { kind: 'missing_shot', note: '补拍修复成功画面 3 秒' },
      ]);
      expect(decided.decision.confirmed_facts).toEqual([]);

      // 待补状态不得直接立项。
      const blocked = await catchMdesk(
        decideProposal(root, {
          accountId: ACCOUNT,
          proposalId: PROPOSAL_ID,
          decidedBy: CHIEF,
          chiefEditorId: CHIEF,
          outcome: 'approve',
          reason: '直接批准',
          confirmedFacts: ['x'],
          now: NOW,
        }),
      );
      expect(blocked.code).toBe('MD_DIRECTOR_INVALID');

      // 补证后重新送审 → reviewing，可再次裁决。
      const resubmitted = await resubmitProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW });
      expect(resubmitted.status).toBe('reviewing');
      const approved = await decideProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        decidedBy: CHIEF,
        chiefEditorId: CHIEF,
        outcome: 'approve',
        reason: '补拍到位，批准',
        confirmedFacts: ['修复成功画面已补'],
        now: NOW,
      });
      expect(approved.proposal.status).toBe('approved');
      expect((await listDecisions(root, ACCOUNT, PROPOSAL_ID)).map((d) => d.outcome)).toEqual([
        'needs_evidence',
        'approve',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('淘汰：保留原因与异议；终态不可直接改回（只能克隆）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-'));
    try {
      await seed(root);
      const rejected = await decideProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        decidedBy: CHIEF,
        chiefEditorId: CHIEF,
        outcome: 'reject',
        reason: '题材重复且缺证据',
        now: NOW,
      });
      expect(rejected.proposal.status).toBe('rejected');
      expect(rejected.decision.reason).toBe('题材重复且缺证据');
      expect(rejected.decision.objections_kept).toHaveLength(1);

      const cannotReopen = await catchMdesk(
        decideProposal(root, {
          accountId: ACCOUNT,
          proposalId: PROPOSAL_ID,
          decidedBy: CHIEF,
          chiefEditorId: CHIEF,
          outcome: 'approve',
          reason: '改判',
          confirmedFacts: ['x'],
          now: NOW,
        }),
      );
      expect(cannotReopen.code).toBe('MD_DIRECTOR_INVALID');
      expect(cannotReopen.message).toContain('rejected');
      // 历史不删除。
      expect(await listDecisions(root, ACCOUNT, PROPOSAL_ID)).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非主编拒绝（MD_DIRECTOR_NOT_CHIEF）；跨账号不可见/不可裁决', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-'));
    try {
      await seed(root);
      const notChief = await catchMdesk(
        decideProposal(root, {
          accountId: ACCOUNT,
          proposalId: PROPOSAL_ID,
          decidedBy: 'editor_b',
          chiefEditorId: CHIEF,
          outcome: 'approve',
          reason: '编辑自行批准',
          confirmedFacts: ['x'],
          now: NOW,
        }),
      );
      expect(notChief.code).toBe('MD_DIRECTOR_NOT_CHIEF');

      // 跨账号：其他账号看不到该提案。
      expect(await listProposals(root, 'acc_other')).toEqual([]);
      const foreign = await catchMdesk(
        decideProposal(root, {
          accountId: 'acc_other',
          proposalId: PROPOSAL_ID,
          decidedBy: CHIEF,
          chiefEditorId: CHIEF,
          outcome: 'approve',
          reason: '跨账号',
          confirmedFacts: ['x'],
          now: NOW,
        }),
      );
      expect(foreign.code).toBe('MD_DIRECTOR_NOT_FOUND');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('待补缺补拍清单拒绝（schema 守卫）；目录落在账号隔离路径', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-'));
    try {
      await seed(root, proposal({ gaps: [] }));
      const error = await catchMdesk(
        decideProposal(root, {
          accountId: ACCOUNT,
          proposalId: PROPOSAL_ID,
          decidedBy: CHIEF,
          chiefEditorId: CHIEF,
          outcome: 'needs_evidence',
          reason: '待补',
          now: NOW,
        }),
      );
      expect(error.code).toBe('MD_DIRECTOR_INVALID');
      expect(error.message).toContain('补拍清单');
      // 路径常量正确（供诊断/测试）。
      expect(PROPOSALS_ROOT).toBe('public_pool/director/proposals/');
      expect(DECISIONS_ROOT).toBe('public_pool/director/decisions/');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('空裁决人拒绝；非待补状态不得重新送审；损坏裁决记录跳过', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-decide-'));
    try {
      await seed(root);
      const emptyBy = await catchMdesk(
        decideProposal(root, {
          accountId: ACCOUNT,
          proposalId: PROPOSAL_ID,
          decidedBy: '   ',
          chiefEditorId: CHIEF,
          outcome: 'reject',
          reason: 'x',
          now: NOW,
        }),
      );
      expect(emptyBy.code).toBe('MD_DIRECTOR_INVALID');

      // reviewing 状态不可重新送审。
      const wrongState = await catchMdesk(
        resubmitProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW }),
      );
      expect(wrongState.code).toBe('MD_DIRECTOR_INVALID');

      // 跨账号重新送审 → NOT_FOUND。
      const foreign = await catchMdesk(
        resubmitProposal(root, { accountId: 'acc_other', proposalId: PROPOSAL_ID, now: NOW }),
      );
      expect(foreign.code).toBe('MD_DIRECTOR_NOT_FOUND');

      // 损坏裁决记录被跳过，不阻断读取。
      const decDir = join(root, DECISIONS_ROOT, ACCOUNT);
      await mkdir(decDir, { recursive: true });
      await writeFile(join(decDir, 'dec_99999999.json'), '{broken', 'utf8');
      expect(await listDecisions(root, ACCOUNT, PROPOSAL_ID)).toEqual([]);

      // 其他提案的裁决不串入本提案历史。
      const other = proposal({ proposal_id: 'prp_33334444', title: '另一题' });
      await saveProposal(root, other);
      await decideProposal(root, {
        accountId: ACCOUNT,
        proposalId: 'prp_33334444',
        decidedBy: CHIEF,
        chiefEditorId: CHIEF,
        outcome: 'reject',
        reason: '另一题淘汰',
        now: NOW,
      });
      expect(await listDecisions(root, ACCOUNT, PROPOSAL_ID)).toEqual([]);
      expect(await listDecisions(root, ACCOUNT, 'prp_33334444')).toHaveLength(1);
      expect((await listProposals(root, ACCOUNT)).map((p) => p.proposal_id).sort()).toEqual([
        PROPOSAL_ID,
        'prp_33334444',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
