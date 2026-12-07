import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parseDeconstructReport, parseSheet } from '@mediadesk/core';
import {
  assertAuthorizedComments,
  buildProvidedSource,
  deconstruct,
  loadSourceFromSheet,
  readDeconstructReport,
  type DeconstructAnalysis,
  type DeconstructEngine,
} from '../src/index.js';

const ACCOUNT = 'acc_dec';
const SHEET = '20260101_120000_abcd';
const NOW = () => new Date('2026-01-02T03:04:05.000Z');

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

function engine(overrides: Partial<DeconstructEngine> = {}): DeconstructEngine {
  return {
    async analyze() {
      return ANALYSIS;
    },
    ...overrides,
  };
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-deconstruct-'));
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: 1,
      persona: { role: '店主', target_audience: '顾客' },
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
        created_at: '2026-01-01T12:00:00.000Z',
        updated_at: '2026-01-01T12:00:00.000Z',
        status_history: [{ from: null, to: '3_prepped', at: '2026-01-01T12:00:00.000Z' }],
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

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('拆解：逐字稿/结构/报告契约', () => {
  it('asr.json → 报告：逐字稿字数、钩子/结构/情绪/复用建议、评论空不编造', async () => {
    const root = await makeRoot();
    try {
      const { report, reportPath } = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        now: NOW,
      });
      expect(report).toMatchObject({
        account_id: ACCOUNT,
        sheet_id: SHEET,
        source_kind: 'asr_json',
        duration_ms: 8000,
        comments_used: 0,
        pain_points: [],
        cache_hit: false,
      });
      expect(report.transcript.segments).toHaveLength(3);
      expect(report.transcript.chars).toBe(
        Array.from(SEGMENTS.map((segment) => segment.text).join('')).length,
      );
      expect(report.transcript.segments[0]?.chars).toBe(Array.from(SEGMENTS[0]!.text).length);
      expect(report.hook.quote ?? report.hook.text).toBe('三小时卖出三十份，我却差点关门。');
      expect(report.structure.map((node) => node.role)).toEqual(['hook', 'conflict', 'turn']);
      expect(report.reuse_suggestions.length).toBeGreaterThan(0);
      const disk = parseDeconstructReport(JSON.parse(await readFile(reportPath, 'utf8')) as unknown);
      expect(disk.source_hash).toMatch(/^[a-f0-9]{64}$/);
      expect(await readDeconstructReport(root, ACCOUNT, SHEET)).toMatchObject({ sheet_id: SHEET });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('授权评论 → 痛点统计；未授权/爬取来源拒绝', async () => {
    const root = await makeRoot();
    try {
      const comments = [
        { id: 'c1', text: '求具体备料清单', source: 'official_api' as const, authorized: true as const },
        { id: 'c2', text: '求具体备料清单', source: 'user_export' as const, authorized: true as const },
      ];
      const { report } = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        comments,
        now: NOW,
      });
      expect(report.comments_used).toBe(2);
      expect(report.pain_points).toEqual([
        { text: '求具体备料清单', count: 2, comment_ids: ['c1', 'c2'] },
      ]);

      expect(() =>
        assertAuthorizedComments([{ id: 'x', text: 'x', source: 'scraped', authorized: true }]),
      ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_INVALID' }));
      expect(() =>
        assertAuthorizedComments([{ id: 'x', text: 'x', source: 'official_api', authorized: false }]),
      ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_INVALID' }));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('空输入/超长/时间戳越界/非法 duration 拒绝', async () => {
    expect(() =>
      buildProvidedSource({ accountId: ACCOUNT, sheetId: SHEET, segments: [], durationMs: 1000 }),
    ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_INVALID' }));
    const tooMany = Array.from({ length: 5001 }, (_, index) => ({
      start_ms: index * 10,
      end_ms: index * 10 + 10,
      text: '句',
    }));
    expect(() =>
      buildProvidedSource({ accountId: ACCOUNT, sheetId: SHEET, segments: tooMany, durationMs: 60_000 }),
    ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_INVALID' }));
    expect(() =>
      buildProvidedSource({
        accountId: ACCOUNT,
        sheetId: SHEET,
        segments: [{ start_ms: 0, end_ms: 9000, text: '句' }],
        durationMs: 8000,
      }),
    ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_INVALID' }));
    expect(() =>
      buildProvidedSource({
        accountId: ACCOUNT,
        sheetId: SHEET,
        segments: [{ start_ms: 0, end_ms: 1000, text: '句' }],
        durationMs: 0,
      }),
    ).toThrow(expect.objectContaining({ code: 'MD_DECONSTRUCT_INVALID' }));

    const root = await makeRoot();
    try {
      const outOfRange = engine({
        async analyze() {
          return { ...ANALYSIS, hook: { ...ANALYSIS.hook, end_ms: 99_999 } };
        },
      });
      const error = await catchMdesk(
        deconstruct({ root, accountId: ACCOUNT, sheetId: SHEET, engine: outOfRange, now: NOW }),
      );
      expect(error.code).toBe('MD_DECONSTRUCT_ENGINE_FAILED');
      expect(
        await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'deconstruct_report.json'), 'utf8').catch(
          () => undefined,
        ),
      ).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('拆解：缓存、跨账号、失败与来源', () => {
  it('缓存键含账号/sheet/源哈希：命中不重跑引擎，跨账号不命中', async () => {
    const root = await makeRoot();
    const store = new Map<string, unknown>();
    const cache = {
      async get(key: string) {
        return store.get(key);
      },
      async set(key: string, value: unknown) {
        store.set(key, value);
      },
    };
    try {
      let calls = 0;
      const counting = engine({
        async analyze() {
          calls += 1;
          return ANALYSIS;
        },
      });
      await deconstruct({ root, accountId: ACCOUNT, sheetId: SHEET, engine: counting, cache, now: NOW });
      expect(calls).toBe(1);
      const hit = await deconstruct({ root, accountId: ACCOUNT, sheetId: SHEET, engine: counting, cache, now: NOW });
      expect(hit.report.cache_hit).toBe(true);
      expect(calls).toBe(1);

      const source = await loadSourceFromSheet({ root, accountId: ACCOUNT, sheetId: SHEET });
      expect(source.kind).toBe('asr_json');
      const otherSheet = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: '20260101_120000_ffff',
        engine: counting,
        cache,
        source: buildProvidedSource({
          accountId: ACCOUNT,
          sheetId: '20260101_120000_ffff',
          segments: SEGMENTS,
          durationMs: 8000,
        }),
        now: NOW,
      });
      expect(otherSheet.report.cache_hit).toBe(false);
      expect(calls).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('引擎失败：积分回滚、不写报告、旧报告保留', async () => {
    const root = await makeRoot();
    const events: string[] = [];
    const credits = {
      async reserve() {
        events.push('reserve');
        return { id: 'r1', units: 1 };
      },
      async commit() {
        events.push('commit');
      },
      async rollback() {
        events.push('rollback');
      },
    };
    try {
      const target = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'deconstruct_report.json');
      await writeFile(target, '{"old":true}', 'utf8');
      const failing = engine({
        async analyze() {
          throw new Error('model down');
        },
      });
      const error = await catchMdesk(
        deconstruct({ root, accountId: ACCOUNT, sheetId: SHEET, engine: failing, credits, now: NOW }),
      );
      expect(error.code).toBe('MD_DECONSTRUCT_ENGINE_FAILED');
      expect(events).toEqual(['reserve', 'rollback']);
      expect(await readFile(target, 'utf8')).toBe('{"old":true}');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺少 asr.json → MD_DECONSTRUCT_SOURCE_UNAVAILABLE；跨账号源拒绝', async () => {
    const root = await makeRoot();
    try {
      const sheetPath = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'sheet.json');
      const sheet = JSON.parse(await readFile(sheetPath, 'utf8')) as Record<string, unknown>;
      delete sheet['step4_asr'];
      await writeFile(sheetPath, JSON.stringify(sheet), 'utf8');
      const missing = await catchMdesk(
        deconstruct({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), now: NOW }),
      );
      expect(missing.code).toBe('MD_DECONSTRUCT_SOURCE_UNAVAILABLE');

      const cross = buildProvidedSource({
        accountId: 'acc_other',
        sheetId: SHEET,
        segments: SEGMENTS,
        durationMs: 8000,
      });
      const rejected = await catchMdesk(
        deconstruct({
          root,
          accountId: ACCOUNT,
          sheetId: SHEET,
          engine: engine(),
          source: cross,
          now: NOW,
        }),
      );
      expect(rejected.code).toBe('MD_DECONSTRUCT_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法源报告/缺失报告统一 MD_DECONSTRUCT_REPORT_INVALID', async () => {
    const root = await makeRoot();
    try {
      const missing = await catchMdesk(readDeconstructReport(root, ACCOUNT, SHEET));
      expect(missing.code).toBe('MD_DECONSTRUCT_REPORT_INVALID');
      const target = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'deconstruct_report.json');
      await writeFile(target, '{broken', 'utf8');
      const corrupt = await catchMdesk(readDeconstructReport(root, ACCOUNT, SHEET));
      expect(corrupt.code).toBe('MD_DECONSTRUCT_REPORT_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('复审：钩子/引用必须来自逐字稿，缓存键含评论', () => {
  it('编造钩子或引用 → ENGINE_FAILED，不写报告', async () => {
    const root = await makeRoot();
    try {
      const target = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'deconstruct_report.json');
      await rm(target, { force: true });
      const cases: DeconstructAnalysis[] = [
        { ...ANALYSIS, hook: { ...ANALYSIS.hook, text: '一天卖出三万份，月入百万。' } },
        {
          ...ANALYSIS,
          structure: [
            { ...(ANALYSIS.structure[0] as (typeof ANALYSIS.structure)[number]), quote: '关注领取百万福利' },
            ...ANALYSIS.structure.slice(1),
          ],
        },
        {
          ...ANALYSIS,
          emotion_turns: [{ at_ms: 2500, emotion: 'tension', reason: 'x', quote: '限时抢购' }],
        },
      ];
      for (const analysis of cases) {
        const error = await catchMdesk(
          deconstruct({
            root,
            accountId: ACCOUNT,
            sheetId: SHEET,
            engine: engine({ async analyze() { return analysis; } }),
            now: NOW,
          }),
        );
        expect(error.code).toBe('MD_DECONSTRUCT_ENGINE_FAILED');
        await expect(readFile(target, 'utf8')).rejects.toThrow();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('正常引用（含标点差异）通过', async () => {
    const root = await makeRoot();
    try {
      const result = await deconstruct({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        now: NOW,
      });
      expect(result.report.hook.text).toBe('三小时卖出三十份，我却差点关门。');
      expect(result.report.structure[0]?.quote).toBe('三小时卖出三十份');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缓存键含评论哈希：换评论不命中，无评论无痛点', async () => {
    const root = await makeRoot();
    const store = new Map<string, unknown>();
    const cache = {
      async get(key: string) {
        return store.get(key);
      },
      async set(key: string, value: unknown) {
        store.set(key, value);
      },
    };
    try {
      let calls = 0;
      const counting = engine({
        async analyze() {
          calls += 1;
          return ANALYSIS;
        },
      });
      const c1 = [{ id: 'c1', text: '怎么加盟', source: 'user_export' as const, authorized: true }];
      const c2 = [{ id: 'c2', text: '价格多少', source: 'user_export' as const, authorized: true }];
      const first = await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: counting, cache, comments: c1, now: NOW,
      });
      expect(first.report.comments_used).toBe(1);
      expect(first.report.pain_points[0]?.text).toBe('怎么加盟');

      const second = await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: counting, cache, comments: c2, now: NOW,
      });
      expect(second.report.cache_hit).toBe(false);
      expect(second.report.pain_points[0]?.text).toBe('价格多少');
      expect(calls).toBe(2);

      const none = await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: counting, cache, comments: [], now: NOW,
      });
      expect(none.report.cache_hit).toBe(false);
      expect(none.report.comments_used).toBe(0);
      expect(none.report.pain_points).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('估算时间轴显式标注', () => {
  it('精确输入：报告 timing_mode=exact，结构节点无 estimated（回归）', async () => {
    const root = await makeRoot();
    try {
      const { report } = await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), now: NOW,
      });
      expect(report.timing_mode).toBe('exact');
      expect(report.structure.every((node) => node.estimated === undefined)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('estimated 输入：报告 timing_mode=estimated，镜头建议（结构节点）带 estimated 标记', async () => {
    const root = await makeRoot();
    try {
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      await writeFile(
        join(sheetDir, 'asr.json'),
        JSON.stringify({
          schema_version: 3,
          sheet_id: SHEET,
          account_id: ACCOUNT,
          duration_ms: 8000,
          timing_mode: 'estimated',
          timing_source: 'deepseek-asr/char-weight-v1',
          segments: SEGMENTS.map((segment) => ({ ...segment, timing: 'estimated' })),
        }),
        'utf8',
      );
      const { report, reportPath } = await deconstruct({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), now: NOW,
      });
      expect(report.timing_mode).toBe('estimated');
      expect(report.structure.length).toBeGreaterThan(0);
      expect(report.structure.every((node) => node.estimated === true)).toBe(true);

      // 落盘报告同样保留标注（读回校验）。
      const disk = parseDeconstructReport(JSON.parse(await readFile(reportPath, 'utf8')) as unknown);
      expect(disk.timing_mode).toBe('estimated');
      expect(disk.structure.every((node) => node.estimated === true)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
