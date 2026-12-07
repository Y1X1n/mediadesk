import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount } from '@mediadesk/core';
import { saveReference } from '@mediadesk/radar';
import { DirectorData } from '../src/main/director.js';
import { readSheetDelivery } from '../src/main/delivery.js';

const NOW = () => new Date('2026-03-10T00:00:00.000Z');
const ACCOUNT = 'acc_f07_e2e';

/**
 * F07 端到端可追溯：讨论 → 证据落盘 → 批准 → 立项 → 交付定位 → 参考删除后降级。
 * 该测试不直接调用 saveEvidenceLink，证明真实链路会持久化证据。
 */
describe('F07 端到端：证据真实落盘与失效降级', () => {
  it('讨论后证据可定位；删参考后 available=false 且保留来源快照', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f07-e2e-'));
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1, name: '追溯账号', role: '店主', audience: '顾客' });
      const reference = await saveReference({
        root,
        accountId: ACCOUNT,
        source: 'user_import',
        canonicalUrl: 'https://example.com/f07-e2e',
        author: '小王',
        title: '三小时卖出三十份',
        metrics: { followers: 1000, likes: 120 },
        license: 'user_authorized',
        usageScope: 'internal_reference',
        now: NOW,
      });
      const data = new DirectorData({ root, now: NOW, chiefEditorId: 'chief' });

      // 角度（提供转写段落，供 fixture 引擎生成证据片段）。
      const extracted = await data.extractAngles({
        accountId: ACCOUNT,
        referenceId: reference.reference_id,
        segments: [{ start_ms: 0, end_ms: 2000, text: '早上七点开门，老客带了三个新客。', speaker: '店主' }],
      });
      const candidate = extracted.candidates[0]!;
      const angle = await data.saveAngle({
        accountId: ACCOUNT,
        referenceId: reference.reference_id,
        statement: candidate.statement,
        audience: candidate.audience,
        locator: candidate.locator,
        rationale: '复购是核心卖点',
        createdBy: 'editor',
      });

      // 讨论：附自有素材，避免核查阻断为 needs_evidence。
      const round = await data.runDiscussion({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: [angle.angleId],
        referenceIds: [reference.reference_id],
        ownMedia: [{ mediaId: 'own_1', startMs: 0, endMs: 2000, text: '早上七点开门，老客带了三个新客。' }],
        referenceSegments: [
          {
            referenceId: reference.reference_id,
            segments: [{ start_ms: 0, end_ms: 2000, text: '早上七点开门，老客带了三个新客。', speaker: '店主' }],
          },
        ],
      });
      expect(round.proposals.length).toBeGreaterThan(0);
      const proposal = round.proposals[0]!;
      expect(proposal.status).toBe('reviewing');
      expect(proposal.evidence.length).toBeGreaterThan(0);

      // 证据文件真实存在（证明 runDiscussion 落盘，而非仅返回内存）。
      const evidenceFile = join(
        root,
        'public_pool',
        'director',
        'evidence',
        ACCOUNT,
        `${proposal.evidence[0]!.evidenceId}.json`,
      );
      expect((await stat(evidenceFile)).isFile()).toBe(true);

      // 批准 + 立项。
      await data.decide({
        accountId: ACCOUNT,
        proposalId: proposal.proposalId,
        decidedBy: 'chief',
        outcome: 'approve',
        reason: '核心事实已核对',
        confirmedFacts: ['老客带了三个新客'],
      });
      const adopted = await data.adopt({
        accountId: ACCOUNT,
        proposalId: proposal.proposalId,
        coreStory: '借灯与复购',
      });
      expect(adopted.created).toBe(true);

      // 交付视图：事实可定位到参考段落。
      const delivery = await readSheetDelivery(root, { accountId: ACCOUNT, sheetId: adopted.sheetId });
      expect(delivery.facts.length).toBeGreaterThan(0);
      const referenceFact = delivery.facts.find((fact) => fact.sourceKind === 'reference');
      expect(referenceFact).toBeDefined();
      expect(referenceFact?.available).toBe(true);
      expect(referenceFact?.sourceDescription?.title).toBe('三小时卖出三十份');
      expect(referenceFact?.startMs).toBe(0);
      expect(referenceFact?.endMs).toBe(2000);

      // 删除参考作品 → 失效降级，但来源快照保留（不静默丢失）。
      const referencePath = join(
        root,
        'public_pool',
        'radar',
        'references',
        'items',
        `${reference.reference_id}.json`,
      );
      await unlink(referencePath);
      const degraded = await readSheetDelivery(root, { accountId: ACCOUNT, sheetId: adopted.sheetId });
      const broken = degraded.facts.find((fact) => fact.sourceKind === 'reference');
      expect(broken?.available).toBe(false);
      expect(broken?.reason).toBe('reference_unavailable');
      expect(broken?.sourceDescription?.title).toBe('三小时卖出三十份');
      expect(broken?.sourceDescription?.author).toBe('小王');
      expect(degraded.notes.join(' ')).toContain('参考已失效');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
