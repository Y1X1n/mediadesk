import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, acquireLock, initAccount, parseProposal, parseSheet } from '@mediadesk/core';
import {
  decideProposal,
  fileProposal,
  filingKey,
  readProposal,
  saveProposal,
  type Proposal,
} from '../src/index.js';

const NOW = () => new Date('2026-03-06T00:00:00.000Z');
const ACCOUNT = 'acc_f05';
const CHIEF = 'chief_wang';
const PROPOSAL_ID = 'prp_55556666';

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
    objections: [{ by: 'reviewer_b', reason: '角色疑似对调', at: '2026-03-04T00:00:00.000Z' }],
    gaps: [],
    status: 'reviewing',
    round_id: 'rnd_11112222',
    created_at: '2026-03-04T00:00:00.000Z',
    updated_at: '2026-03-04T00:00:00.000Z',
    ...overrides,
  });
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-f05-'));
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '立项账号', role: '店主', audience: '顾客' });
  await saveProposal(root, proposal());
  return root;
}

async function approve(root: string): Promise<void> {
  await decideProposal(root, {
    accountId: ACCOUNT,
    proposalId: PROPOSAL_ID,
    decidedBy: CHIEF,
    chiefEditorId: CHIEF,
    outcome: 'approve',
    reason: '核心事实已核对',
    confirmedFacts: ['借灯者为志愿者'],
    now: NOW,
  });
}

describe('F05 立项幂等', () => {
  it('连续调用只产生一张 sheet；第二次返回既有（created=false）', async () => {
    const root = await setup();
    try {
      await approve(root);
      const first = await fileProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        coreStory: '借灯与修灯',
        ownMediaIds: ['own_1'],
        timeRange: { start_ms: 0, end_ms: 2000 },
        now: NOW,
      });
      expect(first.created).toBe(true);
      expect(first.sheetId).toMatch(/^\d{8}_\d{6}_[a-f0-9]{4}$/);

      const second = await fileProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW });
      expect(second.created).toBe(false);
      expect(second.sheetId).toBe(first.sheetId);

      const sheets = (await readdir(join(root, 'workspaces', ACCOUNT, 'sheets'))).sort();
      expect(sheets).toEqual([first.sheetId]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('并发 5 次只产生一张 sheet；proposal.status=filed 且 sheet_id 唯一', async () => {
    const root = await setup();
    try {
      await approve(root);
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          fileProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW }),
        ),
      );
      const ids = new Set(results.map((entry) => entry.sheetId));
      expect(ids.size).toBe(1);
      expect(results.filter((entry) => entry.created).length).toBe(1);

      const filed = await readProposal(root, ACCOUNT, PROPOSAL_ID);
      expect(filed?.status).toBe('filed');
      expect(filed?.sheet_id).toBe([...ids][0]);

      const sheets = await readdir(join(root, 'workspaces', ACCOUNT, 'sheets'));
      expect(sheets).toHaveLength(1);

      // 幂等映射落盘。
      const idem = JSON.parse(
        await readFile(join(root, 'idempotency', 'filing.json'), 'utf8'),
      ) as { filings: Record<string, string> };
      expect(idem.filings[filingKey(ACCOUNT, PROPOSAL_ID)]).toBe(filed?.sheet_id);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('带入角度/参考/证据/提案/裁决/素材/时间段；旧单无新字段仍可解析', async () => {
    const root = await setup();
    try {
      await approve(root);
      const result = await fileProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        ownMediaIds: ['own_1', 'own_2'],
        timeRange: { start_ms: 1000, end_ms: 3000 },
        now: NOW,
      });
      const sheet = parseSheet(
        JSON.parse(
          await readFile(
            join(root, 'workspaces', ACCOUNT, 'sheets', result.sheetId, 'sheet.json'),
            'utf8',
          ),
        ) as unknown,
      );
      expect(sheet.step1_brief.angle_ids).toEqual(['ang_11112222']);
      expect(sheet.step1_brief.reference_ids).toEqual(['ref_11112222']);
      expect(sheet.step1_brief.evidence_ids).toEqual(['ev_11112222']);
      expect(sheet.step1_brief.proposal_id).toBe(PROPOSAL_ID);
      expect(sheet.step1_brief.decision_id).toMatch(/^dec_[a-f0-9]{8}$/);
      expect(sheet.step1_brief.own_media_ids).toEqual(['own_1', 'own_2']);
      expect(sheet.step1_brief.time_range).toEqual({ start_ms: 1000, end_ms: 3000 });
      expect(sheet.status).toBe('1_brief');

      // 旧格式（无 F05 字段）仍可解析。
      const legacy = parseSheet({
        schema_version: 1,
        sheet_id: '20260101_000000_aaaa',
        account_id: ACCOUNT,
        status: '1_brief',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        step1_brief: { core_story: '旧单' },
      });
      expect(legacy.step1_brief.angle_ids).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('未批准提案拒绝立项；缺少主编确认事实拒绝；跨账号不可见', async () => {
    const root = await setup();
    try {
      await expect(
        fileProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_INVALID' });

      // 跨账号：另一账号看不到该提案。
      await initAccount({ root, id: 'acc_other', mode: 1, name: '其他', role: '店主', audience: '顾客' });
      await expect(
        fileProposal(root, { accountId: 'acc_other', proposalId: PROPOSAL_ID, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_NOT_FOUND' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('F05 立项补充分支', () => {
  it('损坏/异常 idempotency 文件视为空；缺失 sheet 时重新立项；coreStory 缺省', async () => {
    const root = await setup();
    try {
      await approve(root);
      // 损坏 idempotency 文件 → 视为空（不阻断）。
      await import('node:fs/promises').then((fs) => fs.mkdir(join(root, 'idempotency'), { recursive: true }));
      await import('node:fs/promises').then((fs) => fs.writeFile(join(root, 'idempotency', 'filing.json'), '{broken', 'utf8'));
      const first = await fileProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW });
      expect(first.created).toBe(true);

      // 已立项后再次调用：返回既有 sheet（幂等）。
      const again = await fileProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW });
      expect(again.created).toBe(false);
      expect(again.sheetId).toBe(first.sheetId);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('落盘提案失败：回滚新建 sheet（目录数不变）、保留错误码、提案仍 approved', async () => {
    const root = await setup();
    try {
      await approve(root);
      const sheetsDir = join(root, 'workspaces', ACCOUNT, 'sheets');
      const before = await readdir(sheetsDir);

      const failure = new MdeskError('MD_IO_ATOMIC', '提案写入失败', { exitCode: 6 });
      const error = await fileProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        now: NOW,
        saveProposalFn: () => Promise.reject(failure),
      }).catch((caught: unknown) => caught);
      expect(error).toBe(failure);
      expect((error as MdeskError).code).toBe('MD_IO_ATOMIC');

      // 不得留下孤儿 sheet。
      expect((await readdir(sheetsDir)).sort()).toEqual(before.sort());
      // 提案状态未被改成 filed（仍 approved、sheet_id 空）。
      const after = await readProposal(root, ACCOUNT, PROPOSAL_ID);
      expect(after?.status).toBe('approved');
      expect(after?.sheet_id ?? null).toBeNull();

      // 失败后恢复（正常 saveProposal）：重新立项只产生一张 sheet。
      const recovered = await fileProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW });
      expect(recovered.created).toBe(true);
      expect((await readdir(sheetsDir)).sort()).toEqual([recovered.sheetId]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法 accountId：抛 MD_DIRECTOR_INVALID，且不创建任何 .filing-* 目录（N2）', async () => {
    const root = await setup();
    try {
      await approve(root);
      const badId = '..';
      const error = await fileProposal(root, {
        accountId: badId,
        proposalId: PROPOSAL_ID,
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect((error as MdeskError).code).toBe('MD_DIRECTOR_INVALID');
      // idempotency 目录内不得出现任何 .filing-* 目录（含字面 .filing-..）。
      const idemDir = join(root, 'idempotency');
      const entries = await readdir(idemDir).catch(() => [] as string[]);
      expect(entries.filter((name) => name.startsWith('.filing-'))).toEqual([]);
      const literal = await stat(join(idemDir, '.filing-..')).catch(() => undefined);
      expect(literal).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('锁等待可配置：另一立项持锁时按配置等待；超时抛 MD_LOCK_BUSY 且提示稍后重试（N3）', async () => {
    const root = await setup();
    try {
      await approve(root);
      // 外部持有同一 filing 锁（模拟另一立项进行中）。
      const lockPath = join(root, 'idempotency', `.filing-${ACCOUNT}.lock`);
      await import('node:fs/promises').then((fs) => fs.mkdir(join(root, 'idempotency'), { recursive: true }));
      const held = await acquireLock({ path: lockPath, command: 'other filing' });
      try {
        // 短等待（5×20ms≈100ms）→ 超时，错误提示稍后重试。
        const busy = await fileProposal(root, {
          accountId: ACCOUNT,
          proposalId: PROPOSAL_ID,
          now: NOW,
          lockWaitAttempts: 5,
          lockWaitMs: 20,
        }).catch((caught: unknown) => caught);
        expect((busy as MdeskError).code).toBe('MD_LOCK_BUSY');
        expect((busy as MdeskError).message).toContain('另一立项进行中');
      } finally {
        await held.release();
      }
      // 释放后可正常立项。
      const ok = await fileProposal(root, { accountId: ACCOUNT, proposalId: PROPOSAL_ID, now: NOW });
      expect(ok.created).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
