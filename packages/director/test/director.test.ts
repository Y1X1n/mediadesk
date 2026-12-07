import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, initAccount } from '@mediadesk/core';
import {
  ANGLES_ROOT,
  createFixtureDiscussionEngine,
  extractAngle,
  resolveAngleLocator,
  runProposalRound,
  saveAngle,
  summarizeReview,
  type Angle,
  type AngleEngine,
  type DiscussionEngine,
  type ProposalDraft,
  type ReferenceSource,
  type VerifyFinding,
} from '../src/index.js';

const NOW = () => new Date('2026-03-01T00:00:00.000Z');
const ACCOUNT = 'acc_dir';

const reference: ReferenceSource = {
  reference_id: 'ref_11112222',
  account_id: ACCOUNT,
  title: '三小时卖出三十份',
  author: '小王',
  segments: [
    { start_ms: 0, end_ms: 2000, text: '早上七点开门，老客带了三个新客。', speaker: '店主' },
    { start_ms: 2000, end_ms: 4000, text: '三小时卖完三十份，收摊。', speaker: '店主' },
  ],
};

function angleEngine(candidates: Awaited<ReturnType<AngleEngine['extract']>>): AngleEngine {
  return { extract: async () => candidates };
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

describe('F02 角度：多角度与跨账号', () => {
  it('一条作品可提取多个角度（每个带时间定位）', async () => {
    const result = await extractAngle(
      angleEngine([
        { statement: '用“老客带新客”证明复购', audience: '本地餐饮店主', locator: { kind: 'time', start_ms: 0, end_ms: 2000 }, rationale: '复购是核心卖点' },
        { statement: '用具体数字制造可信度', audience: '本地餐饮店主', locator: { kind: 'time', start_ms: 2000, end_ms: 4000 }, rationale: '数字比形容词更有说服力' },
      ]),
      { accountId: ACCOUNT, reference, createdBy: 'editor', now: NOW() },
    );
    expect(result.referenceId).toBe('ref_11112222');
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates[1]?.locator).toMatchObject({ kind: 'time', start_ms: 2000, end_ms: 4000 });
  });

  it('定位缺失拒绝保存（时间/sentence/manual 均无有效定位）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-angle-'));
    try {
      const base = {
        accountId: ACCOUNT,
        referenceId: reference.reference_id,
        statement: '用数字建立可信度',
        audience: '本地餐饮店主',
        rationale: '数字更有说服力',
        createdBy: 'editor',
        now: NOW,
      };
      const noTime = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'time' } }, new Map([[reference.reference_id, reference]])),
      );
      expect(noTime.code).toBe('MD_DIRECTOR_INVALID');
      expect(noTime.message).toContain('start_ms');

      const emptySentence = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'sentence', quote: '  ' } }, new Map()),
      );
      expect(emptySentence.code).toBe('MD_DIRECTOR_INVALID');
      expect(emptySentence.message).toContain('原文引述');

      const emptyManual = await catchMdesk(saveAngle(root, { ...base, locator: { kind: 'manual' } }, new Map()));
      expect(emptyManual.code).toBe('MD_DIRECTOR_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('跨账号同一作品各自保存理由，互不覆盖；来源不属于账号时拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-angle-'));
    try {
      // 各账号拥有自己的参考副本（同一来源作品，跨账号各自可见）。
      const alphaRef: ReferenceSource = { ...reference, account_id: 'acc_alpha' };
      const betaRef: ReferenceSource = { ...reference, account_id: 'acc_beta' };
      const references = new Map([[reference.reference_id, alphaRef]]);
      const alpha = await saveAngle(
        root,
        {
          accountId: 'acc_alpha',
          referenceId: reference.reference_id,
          statement: '用老客带新客证明复购',
          audience: '本地餐饮',
          locator: { kind: 'sentence', quote: '老客带了三个新客' },
          rationale: 'alpha 的理由：复购稳定',
          createdBy: 'editor_a',
          now: NOW,
        },
        references,
      );
      // beta 用 alpha 的参考副本（account 不匹配）应拒绝。
      const denied = await catchMdesk(
        saveAngle(
          root,
          {
            accountId: 'acc_beta',
            referenceId: reference.reference_id,
            statement: '用老客带新客证明复购',
            audience: '本地餐饮',
            locator: { kind: 'sentence', quote: '老客带了三个新客' },
            rationale: 'beta 的理由：同行参考',
            createdBy: 'editor_b',
            now: NOW,
          },
          references,
        ),
      );
      expect(denied.code).toBe('MD_DIRECTOR_INVALID');

      const betaReference: ReferenceSource = betaRef;
      const beta = await saveAngle(
        root,
        {
          accountId: 'acc_beta',
          referenceId: reference.reference_id,
          statement: '用老客带新客证明复购',
          audience: '本地餐饮',
          locator: { kind: 'sentence', quote: '老客带了三个新客' },
          rationale: 'beta 的理由：同行参考',
          createdBy: 'editor_b',
          now: NOW,
        },
        new Map([[reference.reference_id, betaReference]]),
      );
      expect(alpha.angle_id).not.toBe(beta.angle_id);
      const alphaFile = JSON.parse(
        await readFile(join(root, ANGLES_ROOT, 'acc_alpha', `${alpha.angle_id}.json`), 'utf8'),
      ) as { rationale: string };
      const betaFile = JSON.parse(
        await readFile(join(root, ANGLES_ROOT, 'acc_beta', `${beta.angle_id}.json`), 'utf8'),
      ) as { rationale: string };
      expect(alphaFile.rationale).toBe('alpha 的理由：复购稳定');
      expect(betaFile.rationale).toBe('beta 的理由：同行参考');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('定位不可越界：超出末尾/不在段落内/引述不在原文时拒绝保存', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-angle-'));
    try {
      const references = new Map([[reference.reference_id, reference]]);
      const base = {
        accountId: ACCOUNT,
        referenceId: reference.reference_id,
        statement: '用数字建立可信度',
        audience: '本地餐饮店主',
        rationale: '数字更有说服力',
        createdBy: 'editor',
        now: NOW,
      };
      // 时间定位超出末尾（来源 0–4000ms，定位到 6000ms）。
      const beyond = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'time', start_ms: 2000, end_ms: 6000 } }, references),
      );
      expect(beyond.code).toBe('MD_DIRECTOR_INVALID');
      expect(beyond.message).toContain('超出');

      // 时间定位不落在任何段落（段落 0–2000/2000–4000，中间无空档但起点越界）。
      const notInSegment = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'time', start_ms: 5000, end_ms: 6000 } }, references),
      );
      expect(notInSegment.code).toBe('MD_DIRECTOR_INVALID');

      // 句子定位不在原文中。
      const badQuote = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'sentence', quote: '不存在的原话' } }, references),
      );
      expect(badQuote.code).toBe('MD_DIRECTOR_INVALID');
      expect(badQuote.message).toContain('逐字稿');

      // 恰好落在末尾是合法的（2000–4000 与段落相交、等于 sourceEnd）。
      const boundary = await saveAngle(
        root,
        { ...base, locator: { kind: 'time', start_ms: 2000, end_ms: 4000 } },
        references,
      );
      expect(boundary.locator).toMatchObject({ kind: 'time', start_ms: 2000, end_ms: 4000 });

      // end_ms ≤ start_ms 的纯语法错误。
      const reversed = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'time', start_ms: 3000, end_ms: 2000 } }, references),
      );
      expect(reversed.code).toBe('MD_DIRECTOR_INVALID');

      // 句子定位合法（原文子串）；manual 定位：时间点在段落内 / 超出末尾 / 引述不在原文。
      const sentenceOk = await saveAngle(
        root,
        { ...base, locator: { kind: 'sentence', quote: '老客带了三个新客' } },
        references,
      );
      expect(sentenceOk.locator).toMatchObject({ kind: 'sentence', quote: '老客带了三个新客' });
      const manualInRange = await saveAngle(
        root,
        { ...base, locator: { kind: 'manual', start_ms: 2500 } },
        references,
      );
      expect(manualInRange.locator).toMatchObject({ kind: 'manual', start_ms: 2500 });
      const manualBeyond = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'manual', start_ms: 9000 } }, references),
      );
      expect(manualBeyond.code).toBe('MD_DIRECTOR_INVALID');
      expect(manualBeyond.message).toContain('超出');
      const manualBadQuote = await catchMdesk(
        saveAngle(root, { ...base, locator: { kind: 'manual', quote: '不存在的原话' } }, references),
      );
      expect(manualBadQuote.code).toBe('MD_DIRECTOR_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('提取：指定段落只取该段；空段落拒绝；保存空表达/空理由拒绝', async () => {
    const viaIndex = await extractAngle(angleEngine([]), {
      accountId: ACCOUNT,
      reference,
      segmentIndex: 1,
      createdBy: 'editor',
      now: NOW(),
    });
    expect(viaIndex.candidates).toEqual([]);

    const empty = await catchMdesk(
      extractAngle(angleEngine([]), {
        accountId: ACCOUNT,
        reference: { ...reference, segments: [] },
        createdBy: 'editor',
        now: NOW(),
      }),
    );
    expect(empty.code).toBe('MD_DIRECTOR_INVALID');
    expect(empty.message).toContain('段落');

    const root = await mkdtemp(join(tmpdir(), 'mdesk-angle-'));
    try {
      const base = {
        accountId: ACCOUNT,
        referenceId: reference.reference_id,
        statement: '表达',
        audience: '受众',
        locator: { kind: 'time', start_ms: 0, end_ms: 2000 },
        rationale: '理由',
        createdBy: 'editor',
        now: NOW,
      };
      expect((await catchMdesk(saveAngle(root, { ...base, statement: '  ' }, new Map()))).message).toContain(
        '不能为空',
      );
      expect((await catchMdesk(saveAngle(root, { ...base, rationale: ' ' }, new Map()))).message).toContain(
        '不能为空',
      );
      // references 非空但缺少该来源 → 拒绝。
      const missing = await catchMdesk(
        saveAngle(root, base, new Map([['ref_99999999', { ...reference, reference_id: 'ref_99999999' }]])),
      );
      expect(missing.code).toBe('MD_DIRECTOR_INVALID');
      expect(missing.message).toContain('不存在');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('提取角度丢弃定位不可解析的候选；resolveAngleLocator 定位到来源段落', async () => {
    const result = await extractAngle(
      angleEngine([
        {
          statement: '用老客带新客证明复购',
          audience: '本地餐饮店主',
          locator: { kind: 'time', start_ms: 0, end_ms: 2000 },
          rationale: '复购是核心卖点',
        },
        {
          statement: '凭空编造的角度',
          audience: '本地餐饮店主',
          locator: { kind: 'time', start_ms: 9000, end_ms: 10_000 },
          rationale: '不存在的定位',
        },
      ]),
      { accountId: ACCOUNT, reference, createdBy: 'editor', now: NOW() },
    );
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.statement).toContain('复购');
    expect(result.droppedCandidates).toHaveLength(1);
    expect(result.droppedCandidates?.[0]?.statement).toBe('凭空编造的角度');

    expect(resolveAngleLocator({ kind: 'time', start_ms: 2000, end_ms: 4000 }, reference.segments)).toEqual({
      startMs: 2000,
      endMs: 4000,
      quote: null,
      available: true,
    });
    expect(
      resolveAngleLocator({ kind: 'sentence', quote: '老客带了三个新客' }, reference.segments),
    ).toMatchObject({ available: true, quote: '老客带了三个新客' });
    expect(
      resolveAngleLocator({ kind: 'sentence', quote: '不在原文' }, reference.segments),
    ).toMatchObject({ available: false });
    expect(resolveAngleLocator({ kind: 'time', start_ms: 0, end_ms: 1000 }, [])).toMatchObject({
      available: false,
    });
    // manual 定位：时间点落在段落内 / 时间点越界 / 信息不足。
    expect(resolveAngleLocator({ kind: 'manual', start_ms: 2500 }, reference.segments)).toMatchObject({
      available: true,
      startMs: 2000,
      endMs: 4000,
    });
    expect(resolveAngleLocator({ kind: 'manual', start_ms: 9000 }, reference.segments)).toMatchObject({
      available: false,
    });
    expect(resolveAngleLocator({ kind: 'manual' }, reference.segments)).toMatchObject({
      available: false,
      reason: '定位信息不足',
    });
  });
});

const draft = (title: string, withEvidence = true): ProposalDraft => ({
  title,
  audience_reason: '本地店主关心复购',
  angle_ids: ['ang_11112222'],
  reference_ids: [reference.reference_id],
  evidence: withEvidence
    ? [
        {
          source_kind: 'reference',
          source_id: reference.reference_id,
          quote: '三小时卖完三十份',
          shot_note: null,
          speaker: '店主',
          action_object: null,
          time_range: { start_ms: 2000, end_ms: 4000 },
          locator_kind: 'transcript',
          stale: false,
        },
      ]
    : [],
  basis: ['依据 2:00–4:00 原话“三小时卖完三十份”'],
});

function discussionEngine(options: {
  drafts: ProposalDraft[];
  verify?: (draft: ProposalDraft) => VerifyFinding[];
}): DiscussionEngine {
  return {
    propose: async () => options.drafts,
    verify: async ({ draft: current, media }) =>
      options.verify?.(current) ?? [
        {
          kind: 'number',
          verdict: media.length === 0 ? 'missing_evidence' : 'ok',
          detail: media.length === 0 ? '未附自有素材，无法核实“三十份”' : '数字与素材一致',
          basis: '素材片段 0–2000ms',
        },
      ],
    review: async ({ drafts }) =>
      drafts.length > 1
        ? [
            {
              kind: 'duplicate',
              detail: '两个候选题受众相同',
              related_titles: drafts.map((entry) => entry.title),
              basis: '受众理由相同',
            },
          ]
        : [],
  };
}

describe('F03 编导讨论：提案/核查/复审', () => {
  it('三任务依次成功；核查发现数字不符并定位原片；提案带证据', async () => {
    const result = await runProposalRound({
      accountId: ACCOUNT,
      goal: 'conversion',
      angleIds: ['ang_11112222'],
      referenceIds: [reference.reference_id],
      ownMedia: [
        {
          media_id: 'own_1',
          start_ms: 0,
          end_ms: 2000,
          text: '今天只卖了二十份。',
          speaker: '店主',
        },
      ],
      references: [reference],
      angles: [],
      engine: discussionEngine({
        drafts: [draft('复购故事')],
        verify: () => [
          {
            kind: 'number',
            verdict: 'mismatch',
            detail: '提案写“三十份”，自有素材说“二十份”',
            locator: { source_kind: 'own_media', source_id: 'own_1', start_ms: 0, end_ms: 2000 },
            basis: '自有素材 0–2000ms 原话',
          },
        ],
      }),
      now: NOW,
    });

    expect(result.proposals).toHaveLength(1);
    expect(result.round.tasks.map((task) => `${task.kind}:${task.status}`)).toEqual([
      'propose:succeeded',
      'verify:succeeded',
      'review:succeeded',
    ]);
    const entry = result.proposals[0]!;
    expect(entry.proposal.status).toBe('needs_evidence');
    expect(entry.proposal.gaps[0]?.kind).toBe('missing_fact');
    expect(entry.verify[0]?.locator).toMatchObject({ source_id: 'own_1', start_ms: 0, end_ms: 2000 });
    expect(entry.evidence[0]?.quote).toBe('三小时卖完三十份');
    expect(entry.evidence[0]?.time_range).toEqual({ start_ms: 2000, end_ms: 4000 });
    expect(entry.basis[0]).toContain('2:00–4:00');
    expect(entry.proposal.evidence_ids).toEqual([entry.evidence[0]?.evidence_id]);
  });

  it('零产出合法：未附素材给出缺口说明，核查/复审标记 skipped', async () => {
    const result = await runProposalRound({
      accountId: ACCOUNT,
      goal: 'traffic',
      angleIds: ['ang_11112222'],
      referenceIds: [reference.reference_id],
      ownMedia: [],
      references: [reference],
      angles: [],
      engine: discussionEngine({ drafts: [] }),
      now: NOW,
    });
    expect(result.proposals).toEqual([]);
    expect(result.emptyReason).toContain('未附自有素材');
    expect(result.round.tasks.map((task) => task.status)).toEqual(['succeeded', 'skipped', 'skipped']);
    expect(result.round.proposal_ids).toEqual([]);
  });

  it('nonce 可注入：同输入同 nonce 得到相同 round_id（可复现，N4）', async () => {
    const base = {
      accountId: ACCOUNT,
      goal: 'traffic' as const,
      angleIds: ['ang_11112222'],
      referenceIds: [reference.reference_id],
      ownMedia: [],
      references: [reference],
      angles: [],
      engine: discussionEngine({ drafts: [] }),
      now: NOW,
      nonce: () => 'fixed01',
    };
    const first = await runProposalRound({ ...base });
    const second = await runProposalRound({ ...base });
    expect(first.round.round_id).toBe(second.round.round_id);
    // 不同 nonce → 不同 round_id（仍随机/可变）。
    const other = await runProposalRound({ ...base, nonce: () => 'other02' });
    expect(other.round.round_id).not.toBe(first.round.round_id);
  });

  it('提案缺依据/证据不指向来源时拒绝（不编造事实）', async () => {
    const noBasis = await catchMdesk(
      runProposalRound({
        accountId: ACCOUNT,
        goal: 'traffic',
        angleIds: ['ang_11112222'],
        referenceIds: [reference.reference_id],
        ownMedia: [],
        references: [reference],
        angles: [],
        engine: discussionEngine({ drafts: [{ ...draft('无依据'), basis: [] }] }),
        now: NOW,
      }),
    );
    expect(noBasis.code).toBe('MD_DIRECTOR_INVALID');

    const badSource = await catchMdesk(
      runProposalRound({
        accountId: ACCOUNT,
        goal: 'traffic',
        angleIds: ['ang_11112222'],
        referenceIds: [reference.reference_id],
        ownMedia: [],
        references: [reference],
        angles: [],
        engine: discussionEngine({
          drafts: [
            {
              ...draft('空来源'),
              evidence: [{ ...draft('x').evidence[0]!, source_id: '  ' }],
            },
          ],
        }),
        now: NOW,
      }),
    );
    expect(badSource.code).toBe('MD_DIRECTOR_INVALID');
  });

  it('复审标记重复；summarizeReview 可读', async () => {
    const result = await runProposalRound({
      accountId: ACCOUNT,
      goal: 'persona',
      angleIds: ['ang_11112222'],
      referenceIds: [reference.reference_id],
      ownMedia: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '素材' }],
      references: [reference],
      angles: [],
      engine: discussionEngine({ drafts: [draft('题 A'), draft('题 B')] }),
      now: NOW,
    });
    expect(result.proposals).toHaveLength(2);
    expect(result.proposals[0]?.review[0]?.kind).toBe('duplicate');
    expect(summarizeReview(result.proposals[0]?.review ?? [])).toContain('duplicate');
  });

  it('异议保留：提案带来的反对意见写入 proposal.objections，不因状态丢弃', async () => {
    const result = await runProposalRound({
      accountId: ACCOUNT,
      goal: 'conversion',
      angleIds: ['ang_11112222'],
      referenceIds: [reference.reference_id],
      ownMedia: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '今天只卖了20份' }],
      references: [reference],
      angles: [],
      engine: discussionEngine({
        drafts: [
          {
            ...draft('复购故事'),
            objections: [{ by: 'reviewer_b', reason: '数字与素材不一致，需核实' }],
          },
        ],
        verify: () => [
          {
            kind: 'number',
            verdict: 'mismatch',
            detail: '提案写“三十份”，素材说“20份”',
            locator: { source_kind: 'own_media', source_id: 'own_1', start_ms: 0, end_ms: 2000 },
            basis: '自有素材原话',
          },
        ],
      }),
      now: NOW,
    });
    const entry = result.proposals[0]!;
    expect(entry.proposal.status).toBe('needs_evidence');
    expect(entry.proposal.objections).toHaveLength(1);
    expect(entry.proposal.objections[0]).toMatchObject({ by: 'reviewer_b', reason: '数字与素材不一致，需核实' });
  });

  it('证据链接可回溯：来源不在本轮选择内（跨组/跨账号）时拒绝', async () => {
    const foreign = await catchMdesk(
      runProposalRound({
        accountId: ACCOUNT,
        goal: 'traffic',
        angleIds: ['ang_11112222'],
        referenceIds: [reference.reference_id],
        ownMedia: [],
        references: [reference],
        angles: [],
        engine: discussionEngine({
          drafts: [
            {
              ...draft('跨组题'),
              reference_ids: ['ref_99999999'],
            },
          ],
        }),
        now: NOW,
      }),
    );
    expect(foreign.code).toBe('MD_DIRECTOR_INVALID');
    expect(foreign.message).toContain('跨组');

    const foreignEvidence = await catchMdesk(
      runProposalRound({
        accountId: ACCOUNT,
        goal: 'traffic',
        angleIds: ['ang_11112222'],
        referenceIds: [reference.reference_id],
        ownMedia: [],
        references: [reference],
        angles: [],
        engine: discussionEngine({
          drafts: [
            {
              ...draft('证据越界'),
              evidence: [{ ...draft('x').evidence[0]!, source_id: 'ref_88888888' }],
            },
          ],
        }),
        now: NOW,
      }),
    );
    expect(foreignEvidence.code).toBe('MD_DIRECTOR_INVALID');
    expect(foreignEvidence.message).toContain('不可回溯');
  });
});

describe('离线 fixture 引擎（确定性）', () => {
  it('角色/动作对调：核查定位原片并判定 speaker mismatch；复审报分歧', async () => {
    const { createFixtureDiscussionEngine } = await import('../src/index.js');
    const engine = createFixtureDiscussionEngine();
    const swapped: ProposalDraft = {
      ...draft('对调题'),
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
    };
    const findings = await engine.verify({
      draft: swapped,
      media: [
        { media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '志愿者把备用灯借给居民。', speaker: '志愿者', action_object: '借出备用灯' },
      ],
      references: [reference],
    });
    const speakerFinding = findings.find((entry) => entry.kind === 'speaker');
    expect(speakerFinding?.verdict).toBe('mismatch');
    expect(speakerFinding?.detail).toContain('角色对调');
    expect(speakerFinding?.locator).toMatchObject({ source_kind: 'own_media', source_id: 'own_1', start_ms: 0, end_ms: 2000 });

    // 动作/对象不在素材中：missing_evidence，不凭空断言。
    const missing = await engine.verify({
      draft: { ...swapped, evidence: [{ ...swapped.evidence[0]!, action_object: '修复成功' }] },
      media: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '志愿者把备用灯借给居民。', speaker: '志愿者' }],
      references: [reference],
    });
    expect(missing.find((entry) => entry.kind === 'object')?.verdict).toBe('missing_evidence');

    // 复审分歧：同一动作/对象执行者不一致。
    const review = await engine.review({
      drafts: [
        {
          ...swapped,
          title: 'A 版',
        },
        {
          ...swapped,
          title: 'B 版',
          evidence: [{ ...swapped.evidence[0]!, speaker: '志愿者' }],
        },
      ],
      findings: [],
    });
    expect(review.some((finding) => finding.kind === 'disagreement')).toBe(true);
  });

  it('角度引擎从每段提取候选（时间定位准确）；讨论引擎核查数字与素材一致/不符', async () => {
    const { createFixtureAngleEngine, createFixtureDiscussionEngine } = await import('../src/index.js');
    const angles = await extractAngle(createFixtureAngleEngine(), {
      accountId: ACCOUNT,
      reference,
      createdBy: 'editor',
      now: NOW(),
    });
    expect(angles.candidates).toHaveLength(2);
    expect(angles.candidates[0]?.locator).toEqual({ kind: 'time', start_ms: 0, end_ms: 2000 });
    expect(angles.candidates[1]?.locator).toEqual({ kind: 'time', start_ms: 2000, end_ms: 4000 });

    const saved = await saveAngle(
      (await mkdtemp(join(tmpdir(), 'mdesk-angle-'))),
      {
        accountId: ACCOUNT,
        referenceId: reference.reference_id,
        statement: angles.candidates[0]!.statement,
        audience: angles.candidates[0]!.audience,
        locator: angles.candidates[0]!.locator,
        rationale: angles.candidates[0]!.rationale,
        createdBy: 'editor',
        now: NOW,
      },
    );
    const root = await mkdtemp(join(tmpdir(), 'mdesk-round-'));
    try {
      const ok = await runProposalRound({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: [saved.angle_id],
        referenceIds: [reference.reference_id],
        ownMedia: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '三小时卖完30份' }],
        references: [reference],
        angles: [saved],
        engine: createFixtureDiscussionEngine(),
        now: NOW,
      });
      expect(ok.proposals).toHaveLength(1);
      expect(ok.proposals[0]?.verify.every((finding) => finding.verdict === 'ok')).toBe(true);
      expect(ok.proposals[0]?.evidence[0]?.time_range).toEqual({ start_ms: 0, end_ms: 2000 });

      // 证据原话为中文数词「三十」，不自动断言；改用含阿拉伯数字的证据验证 mismatch。
      const numeric = await runProposalRound({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: [saved.angle_id],
        referenceIds: [reference.reference_id],
        ownMedia: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '今天只卖了20份' }],
        references: [
          { ...reference, segments: [{ start_ms: 0, end_ms: 2000, text: '今天卖了30份。', speaker: '店主' }] },
        ],
        angles: [saved],
        engine: createFixtureDiscussionEngine(),
        now: NOW,
      });
      const finding = numeric.proposals[0]?.verify.find((entry) => entry.verdict === 'mismatch');
      expect(finding?.detail).toContain('30');
      expect(finding?.locator).toMatchObject({ source_kind: 'own_media', source_id: 'own_1' });
      expect(numeric.proposals[0]?.proposal.status).toBe('needs_evidence');

      // 未附素材：核查不得断言，提案进入 needs_evidence。
      const noMedia = await runProposalRound({
        accountId: ACCOUNT,
        goal: 'conversion',
        angleIds: [saved.angle_id],
        referenceIds: [reference.reference_id],
        ownMedia: [],
        references: [reference],
        angles: [saved],
        engine: createFixtureDiscussionEngine(),
        now: NOW,
      });
      expect(noMedia.proposals[0]?.verify[0]?.verdict).toBe('missing_evidence');
      expect(noMedia.proposals[0]?.proposal.status).toBe('needs_evidence');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fixture 引擎边界：缺角度/参考/段落/证据时零产出或拒绝断言；复审标题重复', async () => {
    const { createFixtureDiscussionEngine } = await import('../src/index.js');
    const engine = createFixtureDiscussionEngine();
    const baseInput = {
      accountId: ACCOUNT,
      goal: 'traffic' as const,
      angleIds: ['ang_11112222'],
      referenceIds: [reference.reference_id],
      ownMedia: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '素材' }],
      references: [reference],
      angles: [],
    };
    // 缺角度或参考 → 零产出。
    expect(await engine.propose({ ...baseInput })).toEqual([]);
    // 有角度但参考段落为空 → 零产出。
    expect(
      await engine.propose({
        ...baseInput,
        angles: [
          {
            schema_version: 1,
            angle_id: 'ang_11112222',
            account_id: ACCOUNT,
            reference_id: reference.reference_id,
            statement: 'x',
            audience: 'y',
            locator: { kind: 'time', start_ms: 0, end_ms: 2000 },
            rationale: 'r',
            created_by: 'e',
            created_at: '2026-03-01T00:00:00.000Z',
            updated_at: '2026-03-01T00:00:00.000Z',
          },
        ],
        references: [{ ...reference, segments: [] }],
      }),
    ).toEqual([]);

    // 核查：证据为空 → missing_evidence。
    const noEvidence = await engine.verify({
      draft: { ...draft('x'), evidence: [] },
      media: baseInput.ownMedia,
      references: [reference],
    });
    expect(noEvidence[0]?.verdict).toBe('missing_evidence');

    // 核查：无数字且无 speaker/action 声明 → fact ok。
    const plain = await engine.verify({
      draft: {
        ...draft('plain'),
        evidence: [
          {
            source_kind: 'own_media',
            source_id: 'own_1',
            quote: '一段没有数字的话',
            shot_note: null,
            speaker: null,
            action_object: null,
            time_range: { start_ms: 0, end_ms: 2000 },
            locator_kind: 'transcript',
            stale: false,
          },
        ],
      },
      media: baseInput.ownMedia,
      references: [reference],
    });
    expect(plain[0]?.verdict).toBe('ok');

    // 复审：标题重复 → duplicate；无重复 → 空。
    const dup = await engine.review({ drafts: [draft('同名'), draft('同名')], findings: [] });
    expect(dup.some((finding) => finding.kind === 'duplicate')).toBe(true);
    expect(await engine.review({ drafts: [draft('唯一')], findings: [] })).toEqual([]);

    // extractNumbers：去重；无数字返回空。
    const { extractNumbers } = await import('../src/index.js');
    expect(extractNumbers('卖了30份，另有20位，30份重复')).toEqual(['30', '20']);
    expect(extractNumbers('没有数字')).toEqual([]);
  });
});

describe('fixture 引擎边界补充（分支覆盖）', () => {
  it('propose：缺角度/参考/段落 → 空；有角度+参考 → 1 条含证据', async () => {
    const { createFixtureDiscussionEngine } = await import('../src/index.js');
    const engine = createFixtureDiscussionEngine();
    const angle = {
      schema_version: 1 as const,
      angle_id: 'ang_11112222',
      account_id: ACCOUNT,
      reference_id: reference.reference_id,
      statement: '用数字建立可信度',
      audience: '本地餐饮',
      locator: { kind: 'time' as const, start_ms: 0, end_ms: 2000 },
      rationale: '数字更有说服力',
      created_by: 'editor',
      created_at: '2026-03-01T00:00:00.000Z',
      updated_at: '2026-03-01T00:00:00.000Z',
    };
    const base = {
      accountId: ACCOUNT,
      goal: 'traffic' as const,
      angleIds: ['ang_11112222'],
      referenceIds: [reference.reference_id],
      ownMedia: [],
      references: [reference],
      angles: [angle],
    };
    expect(await engine.propose({ ...base, angles: [] })).toEqual([]);
    expect(await engine.propose({ ...base, references: [] })).toEqual([]);
    expect(await engine.propose({ ...base, references: [{ ...reference, segments: [] }] })).toEqual([]);
    const drafts = await engine.propose(base);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.evidence[0]?.source_kind).toBe('reference');

    // 无证据 → fact missing_evidence。
    const noEvidence = await engine.verify({ draft: { ...drafts[0]!, evidence: [] }, media: [], references: [reference] });
    expect(noEvidence[0]?.verdict).toBe('missing_evidence');
  });

  it('verify：无 speaker/action 声明时仅核对数字或 fact ok；review：无分歧返回空', async () => {
    const { createFixtureDiscussionEngine } = await import('../src/index.js');
    const engine = createFixtureDiscussionEngine();
    const plain = {
      title: '普通题',
      audience_reason: '受众',
      angle_ids: ['ang_11112222'],
      reference_ids: [reference.reference_id],
      evidence: [
        {
          source_kind: 'own_media' as const,
          source_id: 'own_1',
          quote: '今天卖了30份',
          shot_note: null,
          speaker: null,
          action_object: null,
          time_range: { start_ms: 0, end_ms: 2000 },
          locator_kind: 'transcript' as const,
          stale: false,
        },
      ],
      basis: ['依据'],
    };
    const ok = await engine.verify({
      draft: plain,
      media: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '今天卖了30份' }],
      references: [reference],
    });
    expect(ok.find((entry) => entry.kind === 'number')?.verdict).toBe('ok');

    const noAction = await engine.verify({
      draft: plain,
      media: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '没有数字' }],
      references: [reference],
    });
    expect(noAction.find((entry) => entry.kind === 'number')?.verdict).toBe('mismatch');

    expect(await engine.review({ drafts: [plain], findings: [] })).toEqual([]);
  });
});

describe('fixture 引擎补充分支（speaker ok / shot_note / review 跳过）', () => {
  const baseDraft = {
    title: '题',
    audience_reason: '受众',
    angle_ids: ['ang_11112222'],
    reference_ids: [reference.reference_id],
    basis: ['依据'],
  };

  it('speaker 一致 → ok 并定位；shot_note 作为证据文本；review 跳过缺动作的草稿', async () => {
    const { createFixtureDiscussionEngine } = await import('../src/index.js');
    const engine = createFixtureDiscussionEngine();
    const consistent = await engine.verify({
      draft: {
        ...baseDraft,
        evidence: [
          {
            source_kind: 'own_media',
            source_id: 'own_1',
            quote: null,
            shot_note: '志愿者借出备用灯',
            speaker: '志愿者',
            action_object: '借出备用灯',
            time_range: { start_ms: 0, end_ms: 2000 },
            locator_kind: 'transcript',
            stale: false,
          },
        ],
      },
      media: [{ media_id: 'own_1', start_ms: 0, end_ms: 2000, text: '志愿者借出备用灯。', speaker: '志愿者', action_object: '借出备用灯' }],
      references: [reference],
    });
    const ok = consistent.find((entry) => entry.kind === 'speaker');
    expect(ok?.verdict).toBe('ok');
    expect(ok?.locator).toMatchObject({ source_id: 'own_1' });

    // review：草稿缺 action_object → 跳过（不产生分歧）。
    const review = await engine.review({
      drafts: [
        { ...baseDraft, title: 'A', evidence: [{ source_kind: 'own_media', source_id: 'o', quote: 'x', shot_note: null, speaker: '甲', action_object: null, time_range: { start_ms: 0, end_ms: 1 }, locator_kind: 'transcript', stale: false }] },
        { ...baseDraft, title: 'B', evidence: [{ source_kind: 'own_media', source_id: 'o', quote: 'x', shot_note: null, speaker: '乙', action_object: null, time_range: { start_ms: 0, end_ms: 1 }, locator_kind: 'transcript', stale: false }] },
      ],
      findings: [],
    });
    expect(review.filter((finding) => finding.kind === 'disagreement')).toEqual([]);
  });
});

describe('角色对调检测（PRD §7 上线门槛，真实 runProposalRound 链路）', () => {
  it('默认 fixture 路径：参考段落说“维修员”、素材说“志愿者” → speaker/mismatch 并定位原片', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-roleswap-'));
    try {
      await initAccount({ root, id: 'acc_rs', mode: 1, name: '修理站', role: '维修员', audience: '住户' });
      const TEXT = '把备用灯借给了居民';
      // 参考作品：提案证据来自这里，speaker=维修员（提案写成维修员借灯）。
      const reference: ReferenceSource = {
        reference_id: 'ref_aaaa1111',
        account_id: 'acc_rs',
        title: '借灯',
        author: '小王',
        source: 'user_import',
        segments: [{ start_ms: 0, end_ms: 3000, text: TEXT, speaker: '维修员' }],
      };
      // 自有素材：真实画面是志愿者借灯（角色对调）。
      const ownMedia = [
        { media_id: 'own_1', start_ms: 0, end_ms: 3000, text: TEXT, speaker: '志愿者' },
      ];
      const angle: Angle = {
        schema_version: 1,
        angle_id: 'ang_aaaa1111',
        account_id: 'acc_rs',
        reference_id: reference.reference_id,
        statement: '借灯是建立信任的动作',
        audience: '住户',
        locator: { kind: 'transcript', start_ms: 0, end_ms: 3000, quote: TEXT },
        limitations: null,
        rationale: '复购与信任',
        created_by: 'editor',
        created_at: '2026-03-10T00:00:00.000Z',
        updated_at: '2026-03-10T00:00:00.000Z',
      };
      const result = await runProposalRound({
        accountId: 'acc_rs',
        goal: 'traffic',
        angleIds: [angle.angle_id],
        referenceIds: [reference.reference_id],
        ownMedia,
        references: [reference],
        angles: [angle],
        engine: createFixtureDiscussionEngine(),
        now: () => new Date('2026-03-10T00:00:00.000Z'),
      });
      expect(result.proposals.length).toBeGreaterThan(0);
      const findings = result.proposals.flatMap((entry) => entry.verify);
      const mismatch = findings.find(
        (finding) => finding.kind === 'speaker' && finding.verdict === 'mismatch',
      );
      expect(mismatch).toBeDefined();
      expect(mismatch?.detail).toContain('角色对调');
      expect(mismatch?.locator).toMatchObject({ source_kind: 'own_media', start_ms: 0, end_ms: 3000 });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('角色一致时不误报 mismatch', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-roleswap-ok-'));
    try {
      await initAccount({ root, id: 'acc_rs2', mode: 1, name: '修理站', role: '维修员', audience: '住户' });
      const TEXT = '把备用灯借给了居民';
      const reference: ReferenceSource = {
        reference_id: 'ref_bbbb2222',
        account_id: 'acc_rs2',
        title: '借灯',
        author: '小王',
        source: 'user_import',
        segments: [{ start_ms: 0, end_ms: 3000, text: TEXT, speaker: '志愿者' }],
      };
      const ownMedia = [
        { media_id: 'own_1', start_ms: 0, end_ms: 3000, text: TEXT, speaker: '志愿者' },
      ];
      const angle: Angle = {
        schema_version: 1,
        angle_id: 'ang_bbbb2222',
        account_id: 'acc_rs2',
        reference_id: reference.reference_id,
        statement: '借灯是建立信任的动作',
        audience: '住户',
        locator: { kind: 'transcript', start_ms: 0, end_ms: 3000, quote: TEXT },
        limitations: null,
        rationale: '复购与信任',
        created_by: 'editor',
        created_at: '2026-03-10T00:00:00.000Z',
        updated_at: '2026-03-10T00:00:00.000Z',
      };
      const result = await runProposalRound({
        accountId: 'acc_rs2',
        goal: 'traffic',
        angleIds: [angle.angle_id],
        referenceIds: [reference.reference_id],
        ownMedia,
        references: [reference],
        angles: [angle],
        engine: createFixtureDiscussionEngine(),
        now: () => new Date('2026-03-10T00:00:00.000Z'),
      });
      const findings = result.proposals.flatMap((entry) => entry.verify);
      expect(
        findings.some((finding) => finding.kind === 'speaker' && finding.verdict === 'mismatch'),
      ).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
