import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveReference } from '@mediadesk/radar';
import { DirectorData } from '../src/main/director.js';

const NOW = () => new Date('2026-03-02T00:00:00.000Z');
const ACCOUNT = 'acc_desk_dir';

async function seedReference(root: string, accountId = ACCOUNT): Promise<string> {
  const reference = await saveReference({
    root,
    accountId,
    source: 'user_import',
    canonicalUrl: 'https://example.com/director',
    author: '小王',
    title: '三小时卖出三十份',
    metrics: { followers: 1000, likes: 120 },
    license: 'user_authorized',
    usageScope: 'internal_reference',
    now: NOW,
  });
  return reference.reference_id;
}

describe('桌面编导数据层（DirectorData）', () => {
  it('提取角度（需提供转写段落）→ 保存 → 列表；缺段落时拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      const referenceId = await seedReference(root);
      const data = new DirectorData({ root, now: NOW });

      // 无转写：明确拒绝，不伪造时间轴。
      await expect(
        data.extractAngles({ accountId: ACCOUNT, referenceId }),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_INVALID' });

      const extracted = await data.extractAngles({
        accountId: ACCOUNT,
        referenceId,
        segments: [{ start_ms: 0, end_ms: 2000, text: '早上七点开门，老客带了三个新客。', speaker: '店主' }],
      });
      expect(extracted.candidates).toHaveLength(1);
      expect(extracted.candidates[0]?.locator).toMatchObject({ kind: 'time', startMs: 0, endMs: 2000 });

      const candidate = extracted.candidates[0]!;
      const saved = await data.saveAngle({
        accountId: ACCOUNT,
        referenceId,
        statement: candidate.statement,
        audience: candidate.audience,
        locator: candidate.locator,
        rationale: '复购是核心卖点',
        createdBy: 'editor',
      });
      expect(saved.angleId).toMatch(/^ang_[a-f0-9]{8}$/);
      expect(await data.listAngles(ACCOUNT)).toHaveLength(1);
      expect(await data.listAngles('acc_other')).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('讨论：核查数字不符定位原片；未附素材时零产出/缺口；跨账号看不到角度', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      const referenceId = await seedReference(root);
      const data = new DirectorData({ root, now: NOW });
      const extracted = await data.extractAngles({
        accountId: ACCOUNT,
        referenceId,
        segments: [{ start_ms: 0, end_ms: 2000, text: '今天卖了30份。', speaker: '店主' }],
      });
      const candidate = extracted.candidates[0]!;
      const saved = await data.saveAngle({
        accountId: ACCOUNT,
        referenceId,
        statement: candidate.statement,
        audience: candidate.audience,
        locator: candidate.locator,
        rationale: '数字建立可信度',
        createdBy: 'editor',
      });

      const mismatch = await data.runDiscussion({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: [saved.angleId],
        referenceIds: [referenceId],
        ownMedia: [{ mediaId: 'own_1', startMs: 0, endMs: 2000, text: '今天只卖了20份' }],
        referenceSegments: [
          { referenceId, segments: [{ start_ms: 0, end_ms: 2000, text: '今天卖了30份。', speaker: '店主' }] },
        ],
      });
      expect(mismatch.proposals).toHaveLength(1);
      expect(mismatch.tasks.map((task) => task.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
      const finding = mismatch.proposals[0]?.verify.find((entry) => entry.verdict === 'mismatch');
      expect(finding?.detail).toContain('30');
      expect(finding?.locator).toMatchObject({ sourceKind: 'own_media', sourceId: 'own_1' });
      expect(mismatch.proposals[0]?.status).toBe('needs_evidence');
      expect(mismatch.proposals[0]?.evidence[0]?.startMs).toBe(0);
      expect(mismatch.proposals[0]?.basis[0]).toContain('0:00');

      // 跨账号：其他账号看不到该角度（列表为空）。
      expect(await data.listAngles('acc_other')).toHaveLength(0);
      // 零产出：本账号未附素材时不产出候选题，并给出缺口说明。
      const noMedia = await data.runDiscussion({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: [saved.angleId],
        referenceIds: [referenceId],
        ownMedia: [],
      });
      expect(noMedia.proposals).toEqual([]);
      expect(noMedia.emptyReason).toContain('未附自有素材');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('人工裁决：讨论产出提案→主编立项→历史；非主编拒绝；跨账号隔离', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      const referenceId = await seedReference(root);
      const data = new DirectorData({ root, now: NOW, chiefEditorId: 'chief_wang' });
      const extracted = await data.extractAngles({
        accountId: ACCOUNT,
        referenceId,
        segments: [{ start_ms: 0, end_ms: 2000, text: '今天卖了30份。', speaker: '店主' }],
      });
      const candidate = extracted.candidates[0]!;
      const saved = await data.saveAngle({
        accountId: ACCOUNT,
        referenceId,
        statement: candidate.statement,
        audience: candidate.audience,
        locator: candidate.locator,
        rationale: '数字建立可信度',
        createdBy: 'editor',
      });
      const round = await data.runDiscussion({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: [saved.angleId],
        referenceIds: [referenceId],
        ownMedia: [{ mediaId: 'own_1', startMs: 0, endMs: 2000, text: '今天卖了30份。', speaker: '店主' }],
        referenceSegments: [
          { referenceId, segments: [{ start_ms: 0, end_ms: 2000, text: '今天卖了30份。', speaker: '店主' }] },
        ],
      });
      expect(round.proposals.length).toBeGreaterThan(0);
      const proposalId = round.proposals[0]!.proposalId;

      // 提案已持久化，裁决面板可读；其他账号不可见。
      const listed = await data.listProposals(ACCOUNT);
      expect(listed.map((entry) => entry.proposalId)).toContain(proposalId);
      expect(await data.listProposals('acc_other')).toEqual([]);

      // 非主编拒绝。
      await expect(
        data.decide({
          accountId: ACCOUNT,
          proposalId,
          decidedBy: 'editor_b',
          outcome: 'approve',
          reason: '编辑自行批准',
          confirmedFacts: ['30份可证'],
        }),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_NOT_CHIEF' });

      // 待补 → 重新送审回到 reviewing。
      const needs = await data.decide({
        accountId: ACCOUNT,
        proposalId,
        decidedBy: 'chief_wang',
        outcome: 'needs_evidence',
        reason: '缺镜头',
        reshootList: [{ kind: 'missing_shot', note: '补拍' }],
      });
      expect(needs.decisions[0]?.outcome).toBe('needs_evidence');
      const resubmitted = await data.resubmit({ accountId: ACCOUNT, proposalId });
      expect(resubmitted.status).toBe('reviewing');

      // 主编立项。
      const approved = await data.decide({
        accountId: ACCOUNT,
        proposalId,
        decidedBy: 'chief_wang',
        outcome: 'approve',
        reason: '核心事实已核对',
        confirmedFacts: ['30份可证'],
      });
      expect(approved.decisions).toHaveLength(2);
      expect(approved.decisions.map((decision) => decision.outcome).sort()).toEqual([
        'approve',
        'needs_evidence',
      ]);
      const after = await data.listProposals(ACCOUNT);
      expect(after.find((entry) => entry.proposalId === proposalId)?.status).toBe('approved');
      const history = await data.decisionHistory({ accountId: ACCOUNT, proposalId });
      expect(history.decisions.find((d) => d.outcome === 'approve')?.confirmedFacts).toEqual(['30份可证']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('listAngles 跳过损坏/非法文件名；缺失参考作品提取报 NOT_FOUND', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      const dir = join(root, 'public_pool', 'director', 'angles', ACCOUNT);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'ang_11112222.json'), '{broken', 'utf8');
      await writeFile(join(dir, 'not-an-angle.json'), '{}', 'utf8');
      const data = new DirectorData({ root, now: NOW });
      expect(await data.listAngles(ACCOUNT)).toEqual([]);

      await expect(
        data.extractAngles({ accountId: ACCOUNT, referenceId: 'ref_00000000' }),
      ).rejects.toThrow('MD_DIRECTOR_NOT_FOUND');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
