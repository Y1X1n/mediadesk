import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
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

  it('异议经 DTO 保留；角色对调可定位原片（注入引擎）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      const referenceId = await seedReference(root);
      const data = new DirectorData({
        root,
        now: NOW,
        discussionEngine: {
          propose: async () => [
            {
              title: '借灯题',
              audience_reason: '面向社区维修受众',
              angle_ids: ['ang_11112222'],
              reference_ids: [referenceId],
              evidence: [
                {
                  source_kind: 'own_media',
                  source_id: 'own_1',
                  quote: null,
                  shot_note: '志愿者把备用灯借给居民',
                  speaker: '居民',
                  action_object: '借出备用灯',
                  time_range: { start_ms: 0, end_ms: 2000 },
                  locator_kind: 'transcript',
                  stale: false,
                },
              ],
              basis: ['依据 0:00–0:02 镜头说明'],
              objections: [{ by: 'reviewer_b', reason: '角色疑似对调，需核实' }],
            },
          ],
          verify: async () => [
            {
              kind: 'speaker',
              verdict: 'mismatch',
              detail: '角色对调：原片由“志愿者”借出备用灯，提案写成“居民”',
              locator: { source_kind: 'own_media', source_id: 'own_1', start_ms: 0, end_ms: 2000 },
              basis: '素材 0:00–0:02：志愿者借出备用灯',
            },
          ],
          review: async () => [],
        },
      });
      const round = await data.runDiscussion({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: ['ang_11112222'],
        referenceIds: [referenceId],
        ownMedia: [
          { mediaId: 'own_1', startMs: 0, endMs: 2000, text: '志愿者把备用灯借给居民。', speaker: '志愿者', actionObject: '借出备用灯' },
        ],
      });
      const entry = round.proposals[0]!;
      expect(entry.objections).toHaveLength(1);
      expect(entry.objections[0]).toMatchObject({ by: 'reviewer_b', reason: '角色疑似对调，需核实' });
      const finding = entry.verify.find((item) => item.kind === 'speaker');
      expect(finding?.verdict).toBe('mismatch');
      expect(finding?.locator).toMatchObject({ sourceKind: 'own_media', sourceId: 'own_1', startMs: 0, endMs: 2000 });
      expect(entry.status).toBe('needs_evidence');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
