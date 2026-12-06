import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  ANGLES_ROOT,
  extractAngle,
  runProposalRound,
  saveAngle,
  summarizeReview,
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
});

describe('离线 fixture 引擎（确定性）', () => {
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
