import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount, parseSheet } from '@mediadesk/core';
import { saveReference } from '@mediadesk/radar';
import { DeconstructData } from '../src/main/deconstruct.js';
import { DirectorData } from '../src/main/director.js';

const NOW = () => new Date('2026-03-02T00:00:00.000Z');
const ACCOUNT = 'acc_desk_dir';
const DECONSTRUCT_SHEET = '20260102_120000_abcd';

/** 准备一张带 asr.json 的制片单（供拆解报告使用）。 */
async function seedDeconstruct(root: string, accountId: string): Promise<void> {
  await initAccount({
    root,
    id: accountId,
    mode: 1,
    name: '拆解账号',
    role: '店主',
    audience: '本地顾客',
  });
  const sheetDir = join(root, 'workspaces', accountId, 'sheets', DECONSTRUCT_SHEET);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: DECONSTRUCT_SHEET,
        account_id: accountId,
        status: '3_prepped',
        created_at: '2026-01-02T12:00:00.000Z',
        updated_at: '2026-01-02T12:00:00.000Z',
        status_history: [{ from: null, to: '3_prepped', at: '2026-01-02T12:00:00.000Z' }],
        step1_brief: { core_story: '素材' },
        step4_asr: { asr_segments_file: 'asr.json' },
      }),
    ),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'asr.json'),
    JSON.stringify({
      schema_version: 2,
      sheet_id: DECONSTRUCT_SHEET,
      account_id: accountId,
      duration_ms: 8000,
      segments: [
        { start_ms: 0, end_ms: 2500, text: '三小时卖出三十份，我却差点关门。' },
        { start_ms: 2500, end_ms: 5000, text: '老客带新客排队，后厨人手不够。' },
        { start_ms: 5000, end_ms: 8000, text: '把备料拆成三段，先做能立刻出餐的。' },
      ],
    }),
    'utf8',
  );
}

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
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_NOT_FOUND' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('从拆解报告提取角度：留作参考（幂等）→ 预填段落提取；无报告拒绝；跨账号隔离', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-app-'));
    try {
      // 准备一张带 asr 的制片单并生成拆解报告。
      await seedDeconstruct(root, ACCOUNT);
      const dec = new DeconstructData({ root, appDir, now: NOW });
      await dec.run(ACCOUNT, DECONSTRUCT_SHEET);

      const data = new DirectorData({ root, now: NOW });
      // 无报告：明确拒绝，不伪造时间轴。
      await expect(
        data.extractAnglesFromReport({
          accountId: ACCOUNT,
          referenceId: 'ref_00000000',
          sheetId: '20260101_000000_ffff',
        }),
      ).rejects.toMatchObject({ code: 'MD_DECONSTRUCT_REPORT_INVALID' });

      const kept = await data.keepReportReference({ accountId: ACCOUNT, sheetId: DECONSTRUCT_SHEET });
      expect(kept.referenceId).toMatch(/^ref_[a-f0-9]{8}$/);
      // 幂等：再次留作参考返回同一 referenceId。
      expect(
        (await data.keepReportReference({ accountId: ACCOUNT, sheetId: DECONSTRUCT_SHEET })).referenceId,
      ).toBe(kept.referenceId);

      const extracted = await data.extractAnglesFromReport({
        accountId: ACCOUNT,
        referenceId: kept.referenceId,
        sheetId: DECONSTRUCT_SHEET,
      });
      expect(extracted.candidates.length).toBeGreaterThanOrEqual(2);
      expect(extracted.dropped).toEqual([]);
      for (const candidate of extracted.candidates) {
        expect(candidate.locator.kind).toBe('time');
        expect(candidate.locator.endMs ?? 0).toBeLessThanOrEqual(8000);
      }

      // 跨账号：其他账号既看不到该拆解报告，也无法用该参考作品提取（数据隔离）。
      await expect(
        data.extractAnglesFromReport({
          accountId: 'acc_other',
          referenceId: kept.referenceId,
          sheetId: DECONSTRUCT_SHEET,
        }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^MD_(DECONSTRUCT_REPORT_INVALID|DIRECTOR_NOT_FOUND)$/) });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('桌面编导数据层补充分支（locator 变体/缺失参考）', () => {
  it('保存 sentence/manual 定位与 limitations；缺失参考提取报 NOT_FOUND', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      const referenceId = await seedReference(root);
      const data = new DirectorData({ root, now: NOW });
      const sentence = await data.saveAngle({
        accountId: ACCOUNT,
        referenceId,
        statement: '用老客带新客证明复购',
        audience: '本地餐饮',
        locator: { kind: 'sentence', quote: '老客带了三个新客' },
        limitations: '仅限有具体事实的段落',
        rationale: '复购稳定',
        createdBy: 'editor',
      });
      expect(sentence.locator.kind).toBe('sentence');
      expect(sentence.locator.quote).toBe('老客带了三个新客');
      expect(sentence.limitations).toBe('仅限有具体事实的段落');

      const manual = await data.saveAngle({
        accountId: ACCOUNT,
        referenceId,
        statement: '手动定位角度',
        audience: '本地餐饮',
        locator: { kind: 'manual', startMs: 0 },
        rationale: '人工定位',
        createdBy: 'editor',
      });
      expect(manual.locator).toMatchObject({ kind: 'manual', startMs: 0 });

      await expect(
        data.extractAngles({ accountId: ACCOUNT, referenceId: 'ref_00000000' }),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_NOT_FOUND' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('讨论：未附参考段落时仍可运行（referenceSource 空段落）；finding 无 locator 映射为 null', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      const referenceId = await seedReference(root);
      const data = new DirectorData({
        root,
        now: NOW,
        discussionEngine: {
          propose: async () => [
            {
              title: '无定位题',
              audience_reason: '受众',
              angle_ids: ['ang_11112222'],
              reference_ids: [referenceId],
              evidence: [
                {
                  source_kind: 'own_media',
                  source_id: 'own_1',
                  quote: '正文',
                  shot_note: null,
                  speaker: null,
                  action_object: null,
                  time_range: { start_ms: 0, end_ms: 2000 },
                  locator_kind: 'transcript',
                  stale: false,
                },
              ],
              basis: ['依据'],
            },
          ],
          verify: async () => [
            { kind: 'fact', verdict: 'ok', detail: '一致', basis: '素材' },
          ],
          review: async () => [],
        },
      });
      const round = await data.runDiscussion({
        accountId: ACCOUNT,
        goal: 'traffic',
        angleIds: ['ang_11112222'],
        referenceIds: [referenceId],
        ownMedia: [{ mediaId: 'own_1', startMs: 0, endMs: 2000, text: '正文' }],
      });
      expect(round.proposals[0]?.verify[0]?.locator).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('F05 桌面立项（幂等）', () => {
  it('批准后 adopt 新建一张 sheet；再次 adopt 返回既有；listProposals 暴露 sheetId', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desk-director-'));
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1, name: '立项', role: '店主', audience: '顾客' });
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
      const proposalId = round.proposals[0]!.proposalId;

      await data.decide({
        accountId: ACCOUNT,
        proposalId,
        decidedBy: 'chief_wang',
        outcome: 'approve',
        reason: '核心事实已核对',
        confirmedFacts: ['30份可证'],
      });
      // 显式 coreStory/ownMediaIds/timeRange 覆盖带入分支。
      const first = await data.adopt({
        accountId: ACCOUNT,
        proposalId,
        coreStory: '自定义核心事实',
        ownMediaIds: ['own_1'],
        timeRange: { start_ms: 0, end_ms: 2000 },
      });
      expect(first.created).toBe(true);
      const second = await data.adopt({ accountId: ACCOUNT, proposalId });
      expect(second).toEqual({ proposalId, sheetId: first.sheetId, created: false });

      const listed = await data.listProposals(ACCOUNT);
      const entry = listed.find((proposal) => proposal.proposalId === proposalId);
      expect(entry?.status).toBe('filed');
      expect(entry?.sheetId).toBe(first.sheetId);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
