import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parseDeconstructReport, parseSheet } from '@mediadesk/core';
import {
  DECONSTRUCT_DEFAULT_CREDIT_UNITS,
  DECONSTRUCT_STYLES,
  buildDeconstructVariants,
  validateVariantDraft,
  deconstruct,
  scoreDeconstructReport,
  type DeconstructAnalysis,
  type DeconstructEngine,
  type DeconstructVariantDraft,
  type DeconstructVariantEngine,
} from '../src/index.js';

const ACCOUNT = 'acc_dec2';
const SHEET = '20260102_120000_abcd';
const NOW = () => new Date('2026-01-03T03:04:05.000Z');
const TTL = 7 * 24 * 60 * 60 * 1000;

const SEGMENTS = [
  { start_ms: 0, end_ms: 2500, text: '三小时卖出三十份，我却差点关门。' },
  { start_ms: 2500, end_ms: 5000, text: '老客带新客排队，后厨人手不够。' },
  { start_ms: 5000, end_ms: 8000, text: '把备料拆成三段，先做能立刻出餐的。' },
];

const ANALYSIS: DeconstructAnalysis = {
  hook: { text: '三小时卖出三十份，我却差点关门。', start_ms: 0, end_ms: 2500, why: '结果与冲突同屏' },
  structure: [
    { role: 'hook', start_ms: 0, end_ms: 2500, summary: '结果开场', quote: '三小时卖出三十份' },
    { role: 'conflict', start_ms: 2500, end_ms: 5000, summary: '人手不足', quote: '后厨人手不够' },
    { role: 'turn', start_ms: 5000, end_ms: 8000, summary: '拆分备料', quote: '把备料拆成三段' },
  ],
  emotion_turns: [{ at_ms: 2500, emotion: 'tension', reason: '冲突出现', quote: '后厨人手不够' }],
  conversion: { cta: '评论区说说你的做法', design: '用问题引导评论' },
  reuse_suggestions: ['用结果开场替换平铺直叙'],
};

function analysisEngine(overrides: Partial<DeconstructEngine> = {}): DeconstructEngine {
  return {
    async analyze() {
      return ANALYSIS;
    },
    ...overrides,
  };
}

/** 3 版 fake：风格差异明显、事实来自逐字稿；failStyles 指定失败版本。 */
function variantEngine(
  override: (style: string) => Partial<DeconstructVariantDraft> | null = () => null,
  failStyles: string[] = [],
): DeconstructVariantEngine {
  return {
    async generateVariant(input): Promise<DeconstructVariantDraft> {
      const extra = override(input.style);
      if (failStyles.includes(input.style)) {
        throw new MdeskError('MD_DECONSTRUCT_ENGINE_FAILED', `fixture ${input.style} 失败`);
      }
      const draft: DeconstructVariantDraft = {
        title:
          input.style === 'oral'
            ? '三小时卖出三十份，我差点关门'
            : input.style === 'insight'
              ? '备料拆三段的清单'
              : '那晚后厨差点崩了',
        hook: '三小时卖出三十份，我却差点关门。',
        body_markdown:
          input.style === 'oral'
            ? '三小时卖出三十份，后厨人手不够。把备料拆成三段，先做能立刻出餐的。'
            : input.style === 'insight'
              ? '一、备料拆三段；二、先做能立刻出餐的；三、老客带新客排队时保持节奏。'
              : '那天老客带新客排队，后厨人手不够。后来把备料拆成三段，先做能立刻出餐的。',
        cta: '评论区说说你的做法。',
        estimated_duration_sec: 35,
      };
      return { ...draft, ...extra };
    },
    async deaiQa(input) {
      return input.text;
    },
  };
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-deconstruct2-'));
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: 1,
      persona: { role: '店主', target_audience: '顾客', catchphrases: ['真实记录'] },
      editing_rules: { master_template: 'templates/master' },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: SHEET,
        account_id: ACCOUNT,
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
      sheet_id: SHEET,
      account_id: ACCOUNT,
      duration_ms: 8000,
      segments: SEGMENTS,
    }),
    'utf8',
  );
  return root;
}

function mapCache() {
  const store = new Map<string, unknown>();
  return {
    store,
    cache: {
      async get(key: string) {
        return store.get(key);
      },
      async set(key: string, value: unknown) {
        store.set(key, value);
      },
    },
  };
}

function ledger() {
  const events: string[] = [];
  const taskIds = new Set<string>();
  let reserved = 0;
  return {
    events,
    taskIds,
    credits: {
      async reserve(input: { taskId: string; units: number }) {
        events.push(`reserve:${String(input.units)}`);
        taskIds.add(input.taskId);
        reserved += 1;
        return { id: `r${reserved}`, units: input.units };
      },
      async commit() {
        events.push('commit');
      },
      async rollback() {
        events.push('rollback');
      },
    },
  };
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

describe('拆解下半程：3 版新稿', () => {
  it('生成 3 版（口语/干货/故事），写 variants/，数字来自源', async () => {
    const root = await makeRoot();
    try {
      const { report } = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        variantEngine: variantEngine(),
        now: NOW,
      });
      expect(report.variants).toHaveLength(3);
      expect(report.variants?.map((variant) => variant.style)).toEqual(['oral', 'insight', 'story']);
      expect(report.variants?.map((variant) => variant.variant_id)).toEqual(['v1', 'v2', 'v3']);
      const oral = report.variants?.[0];
      expect(oral?.body_markdown).toContain('三小时卖出三十份');
      expect(oral?.deai?.passed).toBe(true);
      for (const variant of report.variants ?? []) {
        const md = await readFile(
          join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'variants', `${variant.variant_id}_${variant.style}.md`),
          'utf8',
        );
        expect(md).toContain(`# ${variant.title}`);
        expect(md).toContain(variant.cta);
        const json = JSON.parse(
          await readFile(
            join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'variants', `${variant.variant_id}_${variant.style}.json`),
            'utf8',
          ),
        ) as { style: string };
        expect(json.style).toBe(variant.style);
      }
      expect(report.variant_failures).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('新稿改动源数字（三十份→三万份）被拒绝；单版失败隔离其余版本', async () => {
    const root = await makeRoot();
    try {
      const tampered = await catchMdesk(
        deconstruct({
          root,
          accountId: ACCOUNT,
          sheetId: SHEET,
          engine: analysisEngine(),
          variantEngine: variantEngine(() => ({ body_markdown: '三小时卖出三万份，后厨人手不够。' })),
          variantMaxRetries: 0,
          now: NOW,
        }),
      );
      expect(tampered.code).toBe('MD_DECONSTRUCT_ENGINE_FAILED');
      // 全部版本都被篡改 → 全失败 → 整体失败且不写报告
      await expect(
        readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'deconstruct_report.json'), 'utf8'),
      ).rejects.toThrow();

      const partial = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        // 仅 insight（v2）失败；其余两版成功，失败被隔离记录。
        variantEngine: variantEngine(undefined, ['insight']),
        variantMaxRetries: 0,
        now: NOW,
      });
      expect(partial.report.variants).toHaveLength(2);
      expect(partial.report.variant_failures).toHaveLength(1);
      expect(partial.report.variant_failures?.[0]?.style).toBe('insight');
      expect(partial.report.variant_failures?.[0]?.code).toBe('MD_DECONSTRUCT_ENGINE_FAILED');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('buildDeconstructVariants：去 AI 味后数字变化被拒绝', async () => {
    const root = await makeRoot();
    try {
      const report = parseDeconstructReport({
        schema_version: 1,
        account_id: ACCOUNT,
        sheet_id: SHEET,
        source_kind: 'asr_json',
        source_hash: 'a'.repeat(64),
        duration_ms: 8000,
        transcript: {
          segments: SEGMENTS.map((segment) => ({
            ...segment,
            chars: Array.from(segment.text).length,
          })),
          chars: Array.from(SEGMENTS.map((segment) => segment.text).join('')).length,
          text: SEGMENTS.map((segment) => segment.text).join(''),
        },
        hook: ANALYSIS.hook,
        structure: ANALYSIS.structure,
        emotion_turns: ANALYSIS.emotion_turns,
        conversion: ANALYSIS.conversion,
        comments_used: 0,
        pain_points: [],
        reuse_suggestions: ANALYSIS.reuse_suggestions,
        disclaimer: 'x',
        cache_hit: false,
        created_at: '2026-01-03T00:00:00.000Z',
      });
      const engine = variantEngine();
      const result = await buildDeconstructVariants({
        report,
        engine: {
          ...engine,
          async deaiQa(input) {
            return `${input.text} 三万份`;
          },
        },
        persona: { role: '店主', targetAudience: '顾客' },
        deai: {
          blacklist: { schema_version: 1, terms: [], patterns: [] },
          catchphrases: [],
          systemPrompt: 'deai',
        },
        maxRetries: 0,
        now: NOW,
      });
      expect(result.variants).toHaveLength(0);
      expect(result.failures).toHaveLength(3);
      for (const failure of result.failures) {
        expect(failure.code).toBe('MD_DECONSTRUCT_ENGINE_FAILED');
      }
      expect(DECONSTRUCT_STYLES).toEqual(['oral', 'insight', 'story']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('拆解下半程：输入校验', () => {
  it('非法草稿/风格组合/空去 AI 味结果被拒绝', async () => {
    expect(() =>
      validateVariantDraft({
        title: '',
        hook: 'x',
        body_markdown: 'x',
        cta: 'x',
        estimated_duration_sec: 30,
      }),
    ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_ENGINE_FAILED' }));
    expect(() =>
      validateVariantDraft({
        title: 'x',
        hook: 'x',
        body_markdown: 'x',
        cta: 'x',
        estimated_duration_sec: 1000,
      }),
    ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_ENGINE_FAILED' }));

    const root = await makeRoot();
    try {
      const report = parseDeconstructReport({
        schema_version: 1,
        account_id: ACCOUNT,
        sheet_id: SHEET,
        source_kind: 'asr_json',
        source_hash: 'a'.repeat(64),
        duration_ms: 8000,
        transcript: {
          segments: SEGMENTS.map((segment) => ({
            ...segment,
            chars: Array.from(segment.text).length,
          })),
          chars: Array.from(SEGMENTS.map((segment) => segment.text).join('')).length,
          text: SEGMENTS.map((segment) => segment.text).join(''),
        },
        hook: ANALYSIS.hook,
        structure: ANALYSIS.structure,
        emotion_turns: ANALYSIS.emotion_turns,
        conversion: ANALYSIS.conversion,
        comments_used: 0,
        pain_points: [],
        reuse_suggestions: ANALYSIS.reuse_suggestions,
        disclaimer: 'x',
        cache_hit: false,
        created_at: '2026-01-03T00:00:00.000Z',
      });
      const base = {
        report,
        engine: variantEngine(),
        persona: { role: '店主', targetAudience: '顾客' },
        deai: {
          blacklist: { schema_version: 1 as const, terms: [], patterns: [] },
          catchphrases: [],
          systemPrompt: 'deai',
        },
        maxRetries: 0,
        now: NOW,
      };
      await expect(
        buildDeconstructVariants({
          ...base,
          styles: ['oral', 'oral', 'story'] as never,
        }),
      ).rejects.toMatchObject({ code: 'MD_DECONSTRUCT_INVALID' });

      const emptyDeai = await buildDeconstructVariants({
        ...base,
        engine: {
          ...variantEngine(),
          async deaiQa() {
            return '   ';
          },
        },
      });
      expect(emptyDeai.variants).toHaveLength(0);
      expect(emptyDeai.failures).toHaveLength(3);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('拆解下半程：可解释评分', () => {
  it('四项 0–25、总分等于之和、标注非官方', async () => {
    const root = await makeRoot();
    try {
      const { report } = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        now: NOW,
      });
      const score = report.score;
      expect(score).toBeDefined();
      expect(score?.items).toHaveLength(4);
      expect(score?.items.map((item) => item.key)).toEqual([
        'hook',
        'structure',
        'reuse',
        'speakability',
      ]);
      expect(score?.total).toBe(score?.items.reduce((sum, item) => sum + item.score, 0));
      for (const item of score?.items ?? []) {
        expect(item.score).toBeGreaterThanOrEqual(0);
        expect(item.score).toBeLessThanOrEqual(25);
        expect(item.reason.length).toBeGreaterThan(0);
      }
      expect(score?.disclaimer).toContain('不代表平台官方');
      expect(scoreDeconstructReport(report).total).toBe(score?.total);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('拆解下半程：缓存 7 天免扣 / 失败退回 / 明细', () => {
  it('缓存命中免扣（不 reserve）；报告记录 cache_expires_at；换评论不命中', async () => {
    const root = await makeRoot();
    const { cache } = mapCache();
    try {
      const first = ledger();
      const run1 = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        cache,
        credits: first.credits,
        now: NOW,
      });
      expect(first.events).toEqual(['reserve:2', 'commit']);
      expect(run1.report.cache_hit).toBe(false);
      expect(run1.report.cache_expires_at).toBe(new Date(NOW().getTime() + TTL).toISOString());

      const second = ledger();
      const run2 = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        cache,
        credits: second.credits,
        now: NOW,
      });
      expect(run2.report.cache_hit).toBe(true);
      // 命中免扣：不预扣、不结算。
      expect(second.events).toEqual([]);

      const third = ledger();
      const run3 = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        cache,
        credits: third.credits,
        comments: [
          { id: 'c1', text: '求备料清单', source: 'user_export', authorized: true },
        ],
        now: NOW,
      });
      expect(run3.report.cache_hit).toBe(false);
      expect(run3.report.comments_used).toBe(1);
      expect(third.events).toEqual(['reserve:2', 'commit']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('creditUnits 可覆盖；默认 2 与 #38 成本表一致', async () => {
    const root = await makeRoot();
    try {
      const custom = ledger();
      await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        credits: custom.credits,
        creditUnits: 5,
        now: NOW,
      });
      expect(custom.events).toEqual(['reserve:5', 'commit']);
      expect(DECONSTRUCT_DEFAULT_CREDIT_UNITS).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('失败→成功重试真实扣 2；第 8 天缓存过期重生成再扣 2', async () => {
    const root = await makeRoot();
    const { cache, store } = mapCache();
    try {
      // 第一次失败：reserve 后 rollback。
      const failing = ledger();
      const failingEngine = analysisEngine({
        async analyze() {
          throw new MdeskError('MD_DECONSTRUCT_ENGINE_FAILED', 'model down');
        },
      });
      await expect(
        deconstruct({
          root,
          accountId: ACCOUNT,
          sheetId: SHEET,
          engine: failingEngine,
          credits: failing.credits,
          now: NOW,
        }),
      ).rejects.toMatchObject({ code: 'MD_DECONSTRUCT_ENGINE_FAILED' });
      expect(failing.events).toEqual(['reserve:2', 'rollback']);

      // 重试成功：必须重新预扣（新 nonce），不被上次 reserve 去重。
      const retry = ledger();
      await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        cache,
        credits: retry.credits,
        now: NOW,
      });
      expect(retry.events).toEqual(['reserve:2', 'commit']);
      expect(retry.taskIds.size).toBe(1);
      // 失败与成功使用不同 taskId。
      for (const id of retry.taskIds) {
        expect(failing.taskIds.has(id)).toBe(false);
      }

      // 第 8 天缓存过期（清空 store 模拟过期）：重生成再扣 2，taskId 再次不同。
      store.clear();
      const day8 = ledger();
      await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        cache,
        credits: day8.credits,
        now: NOW,
      });
      expect(day8.events).toEqual(['reserve:2', 'commit']);
      for (const id of day8.taskIds) {
        expect(retry.taskIds.has(id)).toBe(false);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缓存命中不落盘：评论 A→B→A 后磁盘保持最新 B 报告与变体一致', async () => {
    const root = await makeRoot();
    const { cache } = mapCache();
    const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
    const target = join(sheetDir, 'deconstruct_report.json');
    try {
      const commentA = [{ id: 'a1', text: '求备料清单', source: 'user_export' as const, authorized: true as const }];
      const commentB = [{ id: 'b1', text: '求动线图', source: 'user_export' as const, authorized: true as const }];

      await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: analysisEngine(), variantEngine: variantEngine(), cache, comments: commentA, now: NOW,
      });
      const reportA = JSON.parse(await readFile(target, 'utf8')) as { comments_used: number; pain_points: unknown[] };

      await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: analysisEngine(), variantEngine: variantEngine(), cache, comments: commentB, now: NOW,
      });
      const reportB = JSON.parse(await readFile(target, 'utf8')) as { comments_used: number; pain_points: unknown[] };
      expect(reportB.comments_used).toBe(1);
      expect(reportB.pain_points).not.toEqual(reportA.pain_points);
      const variantBefore = await readFile(join(sheetDir, 'variants', 'v1_oral.json'), 'utf8');

      // 回到评论 A：命中缓存，但不得把磁盘回滚为 A（保持最新 B 与其变体）。
      const hitA = await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: analysisEngine(), variantEngine: variantEngine(), cache, comments: commentA, now: NOW,
      });
      expect(hitA.report.cache_hit).toBe(true);
      const diskAfter = JSON.parse(await readFile(target, 'utf8')) as { comments_used: number; pain_points: unknown[] };
      expect(diskAfter.comments_used).toBe(1);
      expect(diskAfter.pain_points).toEqual(reportB.pain_points);
      expect(await readFile(join(sheetDir, 'variants', 'v1_oral.json'), 'utf8')).toBe(variantBefore);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('失败退回积分、保留旧报告与旧变体', async () => {
    const root = await makeRoot();
    try {
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      const target = join(sheetDir, 'deconstruct_report.json');
      const first = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        variantEngine: variantEngine(),
        now: NOW,
      });
      const originalReport = await readFile(target, 'utf8');
      const originalMd = await readFile(join(sheetDir, 'variants', 'v1_oral.md'), 'utf8');
      expect(first.report.variants).toHaveLength(3);

      const failing = ledger();
      const error = await catchMdesk(
        deconstruct({
          root,
          accountId: ACCOUNT,
          sheetId: SHEET,
          engine: analysisEngine({
            async analyze() {
              throw new Error('model down');
            },
          }),
          credits: failing.credits,
          now: NOW,
        }),
      );
      expect(error.code).toBe('MD_DECONSTRUCT_ENGINE_FAILED');
      expect(failing.events).toEqual(['reserve:2', 'rollback']);
      expect(await readFile(target, 'utf8')).toBe(originalReport);
      expect(await readFile(join(sheetDir, 'variants', 'v1_oral.md'), 'utf8')).toBe(originalMd);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('变体写盘失败回滚：不覆盖旧报告/旧变体', async () => {
    const root = await makeRoot();
    try {
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      const target = join(sheetDir, 'deconstruct_report.json');
      await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: analysisEngine(),
        variantEngine: variantEngine(),
        now: NOW,
      });
      const originalReport = await readFile(target, 'utf8');

      // 先放一个同名只读目录，令写变体失败（模拟磁盘/权限故障）。
      const blocked = join(sheetDir, 'variants', 'v2_insight.md');
      await rm(blocked, { force: true });
      await mkdir(blocked, { recursive: true });

      const failing = ledger();
      const error = await catchMdesk(
        deconstruct({
          root,
          accountId: ACCOUNT,
          sheetId: SHEET,
          engine: analysisEngine(),
          variantEngine: variantEngine(),
          variantMaxRetries: 0,
          credits: failing.credits,
          now: NOW,
        }),
      );
      expect(error).toBeDefined();
      expect(failing.events).toEqual(['reserve:2', 'rollback']);
      expect(await readFile(target, 'utf8')).toBe(originalReport);
      // 清理只读目录后再删根。
      await rm(blocked, { recursive: true, force: true });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
