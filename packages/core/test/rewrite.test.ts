import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MdeskError,
  REWRITE_DEFAULT_CREDIT_UNITS,
  parseRewriteReport,
  parseSheet,
  runRewrite,
  finalizeRewrite,
  assertAuthorizedComments,
  reviewText,
  scoreRewrite,
  buildTitleCandidates,
  buildTopicCandidates,
  factTokens,
  numbersGrounded,
  type RewriteEngine,
  type RewriteReservation,
} from '../src/index.js';

const ACCOUNT = 'acc_rw';
const SHEET = '20260101_120000_abcd';
const NOW = () => new Date('2026-01-02T03:04:05.000Z');

const SIX = {
  hook: '三小时卖出三十份，我却差点关门。',
  pain: '老客带新客排队，后厨人手不够。',
  solution: '把备料拆成三段，先做能立刻出餐的。',
  evidence: '当天出餐三十份，排队二十分钟。',
  turn: '真正的问题不是人多，而是动线乱。',
  action: '评论区说说你的门店动线，关注我继续拆。',
};

function engine(overrides: Partial<RewriteEngine> = {}): RewriteEngine {
  let sequence = 0;
  return {
    async decompose() {
      return SIX;
    },
    async rewrite(input) {
      sequence += 1;
      return {
        body_markdown: `${input.style} 版本：${SIX.hook}\n${SIX.pain}\n${SIX.solution}\n${SIX.evidence}\n${SIX.turn}\n${SIX.action}`,
        estimated_duration_sec: 40 + sequence,
      };
    },
    async metadata() {
      return {
        titles: [
          { title: '三小时三十份的真实一天', style: 'result' as const },
          { title: '为什么排队反而更忙', style: 'curiosity' as const },
        ],
        topics: ['门店动线', '备料'],
      };
    },
    async deaiQa(input) {
      return input.text;
    },
    async dedupRewrite(input) {
      return input.text;
    },
    ...overrides,
  };
}

async function makeRoot(options: { mode?: 1 | 3; matrixGroupId?: string } = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-rewrite-'));
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: options.mode ?? 1,
      ...(options.matrixGroupId === undefined ? {} : { matrix_group_id: options.matrixGroupId }),
      persona: { role: '店主', target_audience: '本地顾客', catchphrases: ['记住这一点'] },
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
        status: '1_brief',
        created_at: '2026-01-01T12:00:00.000Z',
        updated_at: '2026-01-01T12:00:00.000Z',
        status_history: [{ from: null, to: '1_brief', at: '2026-01-01T12:00:00.000Z' }],
        step1_brief: {
          goal_type: 'traffic',
          core_story: '早上七点开门，三小时卖出三十份，老客带新客排队，当天出餐三十份，排队二十分钟。',
          confirmed_at: '2026-01-01T12:00:00.000Z',
        },
      }),
    ),
    'utf8',
  );
  return root;
}

function ledger() {
  const events: string[] = [];
  let reservation: RewriteReservation | undefined;
  return {
    events,
    async reserve(input: { taskId: string; units: number }) {
      reservation = { id: `res_${input.taskId}`, units: input.units };
      events.push(`reserve:${input.units}`);
      return reservation;
    },
    async commit(value: RewriteReservation) {
      events.push(`commit:${value.units}`);
    },
    async rollback(value: RewriteReservation) {
      events.push(`rollback:${value.units}`);
    },
  };
}

describe('六点改写：结构、三版、过检、评分、标题', () => {
  it('六点完整、3 版差异、评分四项、标题/话题，写 report 不写 sheet', async () => {
    const root = await makeRoot();
    try {
      const { report, reportPath } = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        now: NOW,
      });
      expect(report.six_point).toEqual(SIX);
      expect(report.variants.map((variant) => variant.style)).toEqual(['oral', 'insight', 'story']);
      expect(new Set(report.variants.map((variant) => variant.body_markdown)).size).toBe(3);
      expect(report.score.total).toBe(report.score.items.reduce((sum, item) => sum + item.score, 0));
      expect(report.score.items.map((item) => item.key)).toEqual([
        'hook',
        'resonance',
        'speakability',
        'structure',
      ]);
      expect(report.titles.length).toBeGreaterThan(0);
      expect(report.topics.length).toBeGreaterThan(0);
      expect(report.review.disclaimer).toContain('不替代平台审核');
      expect(report.score.disclaimer).toContain('不代表平台流量');
      expect(report.cache_hit).toBe(false);
      const disk = parseRewriteReport(JSON.parse(await readFile(reportPath, 'utf8')) as unknown);
      expect(disk.variants).toHaveLength(3);
      const sheet = parseSheet(
        JSON.parse(
          await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'sheet.json'), 'utf8'),
        ) as unknown,
      );
      expect(sheet.step2_script?.selected_final).toBeUndefined();
      expect(sheet.status).toBe('1_brief');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('过检检出违规/极限/导流/重复并给修复建议，不承诺过审', () => {
    const result = reviewText({
      text: '加微信 abc123 免费领取，绝对第一，扫码进群。',
      dedupMaxSimilarity: 0.8,
      dedupThreshold: 0.35,
    });
    expect(result.passed).toBe(false);
    const categories = new Set(result.risks.map((risk) => risk.category));
    expect(categories.has('violation')).toBe(true);
    expect(categories.has('superlative')).toBe(true);
    expect(categories.has('diversion')).toBe(true);
    expect(categories.has('duplicate')).toBe(true);
    for (const risk of result.risks) {
      expect(risk.suggestion.length).toBeGreaterThan(0);
    }
    const clean = reviewText({ text: '当天出餐三十份，排队二十分钟。', dedupThreshold: 0.35 });
    expect(clean.passed).toBe(true);
    expect(clean.risks).toEqual([]);
  });

  it('评分可解释且不超过 100；标题模板不编造数字', () => {
    const score = scoreRewrite({ sixPoint: SIX, body: '我是店主，当天出餐三十份。' });
    expect(score.total).toBeLessThanOrEqual(100);
    expect(score.total).toBeGreaterThan(0);
    expect(score.items).toHaveLength(4);
    for (const item of score.items) {
      expect(item.reason.length).toBeGreaterThan(0);
    }
    const titles = buildTitleCandidates(SIX);
    expect(titles.length).toBeGreaterThanOrEqual(3);
    expect(titles.every((title) => title.title.length <= 60)).toBe(true);
    expect(buildTopicCandidates(SIX.evidence).length).toBeGreaterThan(0);
  });
});

describe('授权评论、缓存、积分、失败与定稿', () => {
  it('未授权评论拒绝；授权评论计数', async () => {
    expect(() =>
      assertAuthorizedComments([
        { id: 'c1', text: '评论', source: 'scraped', authorized: true },
      ]),
    ).toThrow(expect.objectContaining({ code: 'MD_REWRITE_INVALID' }));
    expect(() =>
      assertAuthorizedComments([{ id: 'c1', text: '评论', source: 'official_api', authorized: false }]),
    ).toThrow(expect.objectContaining({ code: 'MD_REWRITE_INVALID' }));
    const comments = assertAuthorizedComments([
      { id: 'c1', text: '评论', source: 'user_export', authorized: true },
    ]);
    expect(comments).toHaveLength(1);

    const root = await makeRoot();
    try {
      const { report } = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        comments,
        now: NOW,
      });
      expect(report.comments_used).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缓存命中不重跑引擎；未命中写入缓存', async () => {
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
        async decompose(_input) {
          calls += 1;
          return SIX;
        },
      });
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: counting, cache, now: NOW });
      expect(calls).toBe(1);
      expect(store.size).toBe(1);
      const second = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: counting,
        cache,
        now: NOW,
      });
      expect(calls).toBe(1);
      expect(second.report.cache_hit).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('积分成功结算、失败回滚', async () => {
    const root = await makeRoot();
    try {
      const ok = ledger();
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), credits: ok, now: NOW });
      expect(ok.events).toEqual(['reserve:2', 'commit:2']);

      const failing = ledger();
      const failingEngine = engine({
        async decompose() {
          throw new MdeskError('MD_REWRITE_ENGINE_FAILED', '模型失败');
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: failingEngine, credits: failing, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_ENGINE_FAILED' });
      expect(failing.events).toEqual(['reserve:2', 'rollback:2']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('creditUnits 可覆盖；默认 2 与 #38 成本表一致', async () => {
    const root = await makeRoot();
    try {
      const custom = ledger();
      await runRewrite({
        root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), credits: custom, creditUnits: 5, now: NOW,
      });
      expect(custom.events).toEqual(['reserve:5', 'commit:5']);
      expect(REWRITE_DEFAULT_CREDIT_UNITS).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缓存过期后重跑真实扣费：day0 扣 2、day8 再扣 2；同 run 内 taskId 唯一', async () => {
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
    const seenTaskIds = new Set<string>();
    const events: string[] = [];
    const credits = {
      async reserve(input: { taskId: string; units: number }) {
        seenTaskIds.add(input.taskId);
        events.push(`reserve:${String(input.units)}`);
        return { id: input.taskId, units: input.units };
      },
      async commit(value: { id: string; units: number }) {
        events.push(`commit:${String(value.units)}`);
      },
      async rollback(value: { id: string; units: number }) {
        events.push(`rollback:${String(value.units)}`);
      },
    };
    try {
      const day0 = () => new Date('2026-01-01T00:00:00.000Z');
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), cache, credits, now: day0 });
      expect(events).toEqual(['reserve:2', 'commit:2']);

      // 同一天命中缓存：不再预扣。
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), cache, credits, now: day0 });
      expect(events).toEqual(['reserve:2', 'commit:2']);

      // 第 8 天缓存过期：重新生成必须真实再扣 2（taskId 含 run nonce，不被去重为 0）。
      store.clear();
      const day8 = () => new Date('2026-01-09T00:00:00.000Z');
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), cache, credits, now: day8 });
      expect(events).toEqual(['reserve:2', 'commit:2', 'reserve:2', 'commit:2']);
      expect(seenTaskIds.size).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('人工定稿写入 script_final 与 sheet；旧稿失败保留', async () => {
    const root = await makeRoot();
    try {
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), now: NOW });
      const result = await finalizeRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        style: 'oral',
        now: NOW,
      });
      expect(result.title).toBe('三小时三十份的真实一天');
      const script = await readFile(result.scriptFinalPath, 'utf8');
      expect(script).toContain('## 钩子');
      const sheet = parseSheet(
        JSON.parse(
          await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'sheet.json'), 'utf8'),
        ) as unknown,
      );
      expect(sheet.step2_script?.selected_final).toBe('script_final.md');
      expect(sheet.step2_script?.deai_passed).toBe(true);
      expect(sheet.step2_script?.variants_generated).toHaveLength(3);

      await expect(
        finalizeRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, style: 'story', titleIndex: 99, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });
      const preserved = await readFile(result.scriptFinalPath, 'utf8');
      expect(preserved).toBe(script);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('已推进（2_scripted）后定稿不同版本默认拒绝；force 才覆盖', async () => {
    const root = await makeRoot();
    try {
      const sheetPath = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'sheet.json');
      const raw = JSON.parse(await readFile(sheetPath, 'utf8')) as Record<string, unknown>;
      raw['status'] = '2_scripted';
      await writeFile(sheetPath, JSON.stringify(raw), 'utf8');

      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), now: NOW });
      const first = await finalizeRewrite({
        root, accountId: ACCOUNT, sheetId: SHEET, style: 'oral', now: NOW,
      });
      const original = await readFile(first.scriptFinalPath, 'utf8');

      // 不同版本（story）在已推进状态再定稿：默认拒绝，旧稿不变。
      await expect(
        finalizeRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, style: 'story', now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_FINALIZE_LOCKED' });
      expect(await readFile(first.scriptFinalPath, 'utf8')).toBe(original);

      // force 允许覆盖，且内容改变。
      const forced = await finalizeRewrite({
        root, accountId: ACCOUNT, sheetId: SHEET, style: 'story', force: true, now: NOW,
      });
      expect(forced.status).toBe('2_scripted');
      expect(await readFile(first.scriptFinalPath, 'utf8')).not.toBe(original);

      // 同版本再定稿（内容相同）不触发锁定。
      await expect(
        finalizeRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, style: 'story', now: NOW }),
      ).resolves.toMatchObject({ style: 'story' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('改写边界：来源/模型复核/权限', () => {
  it('授权文本模式与 account 自动定位；空文本拒绝', async () => {
    const root = await makeRoot();
    try {
      const { report } = await runRewrite({
        root,
        sheetId: SHEET,
        engine: engine(),
        sourceText: '三小时卖出三十份，当天出餐三十份，排队二十分钟。',
        now: NOW,
      });
      expect(report.account_id).toBe(ACCOUNT);
      expect(report.source_kind).toBe('authorized_text');
      await expect(
        runRewrite({ root, sheetId: SHEET, engine: engine(), sourceText: '   ', now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });
      await expect(
        runRewrite({ root, sheetId: 'bad-id', engine: engine(), sourceText: 'x', now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('模型复核失败显式 MD_REWRITE_REVIEW_FAILED；复核风险合并', async () => {
    const root = await makeRoot();
    try {
      const risky = engine({
        async review() {
          return [
            {
              category: 'diversion' as const,
              severity: 'high' as const,
              excerpt: '模型发现外链',
              suggestion: '移除外链',
            },
          ];
        },
      });
      const { report } = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: risky,
        now: NOW,
      });
      expect(report.review.model_reviewed).toBe(true);
      expect(report.review.risks.some((risk) => risk.excerpt === '模型发现外链')).toBe(true);
      expect(report.review.passed).toBe(false);

      const failing = engine({
        async review() {
          throw new Error('review down');
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: failing, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_REVIEW_FAILED' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('Mode-3 同组查重生效；六点缺失拒绝', async () => {
    const root = await makeRoot({ mode: 3, matrixGroupId: 'grp_a' });
    try {
      const { report } = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        now: NOW,
      });
      expect(report.variants.every((variant) => variant.dedup_max_similarity >= 0)).toBe(true);
      const missing = engine({
        async decompose() {
          return { ...SIX, turn: '' };
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: missing, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_ENGINE_FAILED' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('定稿缺 report 版本/非法 ID 拒绝；旧稿不被覆盖', async () => {
    const root = await makeRoot();
    try {
      await expect(
        finalizeRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, style: 'oral', now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_REPORT_INVALID' });
      await expect(
        finalizeRewrite({ root, accountId: '../bad', sheetId: SHEET, style: 'oral', now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), now: NOW });
      const scriptPath = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'script_final.md');
      await writeFile(scriptPath, '旧稿\n', 'utf8');
      await expect(
        finalizeRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, style: 'oral', titleIndex: 99, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });
      expect(await readFile(scriptPath, 'utf8')).toBe('旧稿\n');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('改写覆盖补充分支', () => {
  it('过检未提供重复相似度、无风险时通过；话题兜底', async () => {
    const clean = reviewText({ text: '当天出餐三十份，排队二十分钟。', dedupThreshold: 0.35 });
    expect(clean.passed).toBe(true);
    expect(clean.risks).toEqual([]);
    const rate = reviewText({ text: '评论区刷屏求转发抽奖。', dedupThreshold: 0.35 });
    expect(rate.risks.some((risk) => risk.category === 'rate_limit')).toBe(true);
    expect(buildTopicCandidates('这是一段没有任何专名的普通文本。')).toEqual(['真实记录']);
  });

  it('指定 accountId 与缺失 sheet 路径', async () => {
    const root = await makeRoot();
    try {
      const { report } = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        sourceText: '三小时卖出三十份，当天出餐三十份，排队二十分钟。',
        now: NOW,
      });
      expect(report.account_id).toBe(ACCOUNT);
      await expect(
        runRewrite({
          root,
          sheetId: '20260101_120000_ffff',
          engine: engine(),
          sourceText: '授权文本 B',
          now: NOW,
        }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('空评论数组、评论上限、非对象评论拒绝', async () => {
    expect(assertAuthorizedComments(undefined)).toEqual([]);
    expect(assertAuthorizedComments([])).toEqual([]);
    const many = Array.from({ length: 51 }, (_, index) => ({
      id: `c${index}`,
      text: '评论',
      source: 'official_api',
      authorized: true,
    }));
    expect(() => assertAuthorizedComments(many)).toThrow(
      expect.objectContaining({ code: 'MD_REWRITE_INVALID' }),
    );
    expect(() => assertAuthorizedComments([null])).toThrow(
      expect.objectContaining({ code: 'MD_REWRITE_INVALID' }),
    );
  });

  it('引擎返回非法正文/时长拒绝', async () => {
    const root = await makeRoot();
    try {
      const shortBody = engine({
        async rewrite(_input) {
          return { body_markdown: '   ', estimated_duration_sec: 30 };
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: shortBody, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_ENGINE_FAILED' });
      const badDuration = engine({
        async rewrite(_input) {
          return { body_markdown: '正文内容', estimated_duration_sec: 9999 };
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: badDuration, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_ENGINE_FAILED' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('模型未给标题/话题时使用本地模板；评分理由覆盖', async () => {
    const root = await makeRoot();
    try {
      const emptyMeta = engine({
        async metadata() {
          return { titles: [], topics: [] };
        },
      });
      const { report } = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: emptyMeta,
        now: NOW,
      });
      expect(report.titles.length).toBeGreaterThan(0);
      expect(report.topics.length).toBeGreaterThan(0);
      const low = scoreRewrite({
        sixPoint: { hook: '短', pain: '', solution: '', evidence: '', turn: '', action: '' },
        body: '短',
      });
      expect(low.total).toBeLessThan(100);
      expect(low.items[1]?.reason.length).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('复审 B1-B4：事实基线、缓存隔离、报告归属与损坏', () => {
  it('B1 源数字被改写 → 失败且不生成报告', async () => {
    const root = await makeRoot();
    try {
      const tampered = engine({
        async rewrite(input) {
          return {
            body_markdown: `三天卖了三万份，当天出餐三百份。${input.sixPoint.action}`,
            estimated_duration_sec: 40,
          };
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: tampered, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_ENGINE_FAILED' });
      const report = await readFile(
        join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'rewrite_report.json'),
        'utf8',
      ).catch(() => undefined);
      expect(report).toBeUndefined();

      const badSix = engine({
        async decompose() {
          return { ...SIX, evidence: '当天出餐三百份，排队二十分钟。' };
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: badSix, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_ENGINE_FAILED' });

      const badTitle = engine({
        async metadata() {
          return {
            titles: [{ title: '三天卖出三万份', style: 'result' as const }],
            topics: ['动线'],
          };
        },
      });
      await expect(
        runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: badTitle, now: NOW }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_ENGINE_FAILED' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('B2 缓存键含账号/制片单/模型：跨账号与换模型不串号', async () => {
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
      await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        cache,
        modelVersion: 'model-a',
        now: NOW,
      });
      expect(store.size).toBe(1);
      const otherModel = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        cache,
        modelVersion: 'model-b',
        now: NOW,
      });
      expect(otherModel.report.cache_hit).toBe(false);
      expect(store.size).toBe(2);

      const accB = await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: '20260101_120000_ffff',
        engine: engine(),
        cache,
        modelVersion: 'model-a',
        sourceText: '三小时卖出三十份，当天出餐三十份，排队二十分钟。',
        now: NOW,
      });
      expect(accB.report.sheet_id).toBe('20260101_120000_ffff');
      expect(accB.report.cache_hit).toBe(false);
      expect(store.size).toBe(3);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('B3 跨账号报告定稿拒绝（MD_REWRITE_REPORT_INVALID/1）', async () => {
    const root = await makeRoot();
    try {
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), now: NOW });
      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      const report = JSON.parse(await readFile(join(sheetDir, 'rewrite_report.json'), 'utf8')) as Record<string, unknown>;
      report['account_id'] = 'acc_other';
      await writeFile(join(sheetDir, 'rewrite_report.json'), JSON.stringify(report), 'utf8');
      const error = await finalizeRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        style: 'oral',
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(MdeskError);
      expect((error as MdeskError).code).toBe('MD_REWRITE_REPORT_INVALID');
      expect((error as MdeskError).exitCode).toBe(1);
      const script = await readFile(join(sheetDir, 'script_final.md'), 'utf8').catch(() => undefined);
      expect(script).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('B4 报告缺失/损坏统一 MD_REWRITE_REPORT_INVALID/1', async () => {
    const root = await makeRoot();
    try {
      const missing = await finalizeRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        style: 'oral',
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect(missing).toBeInstanceOf(MdeskError);
      expect((missing as MdeskError).code).toBe('MD_REWRITE_REPORT_INVALID');
      expect((missing as MdeskError).exitCode).toBe(1);

      const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
      await writeFile(join(sheetDir, 'rewrite_report.json'), '{broken', 'utf8');
      const corrupt = await finalizeRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        style: 'oral',
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect((corrupt as MdeskError).code).toBe('MD_REWRITE_REPORT_INVALID');
      expect((corrupt as MdeskError).exitCode).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('nit：极限词“第一次/第三天”不误报；积分 taskId 随运行唯一', async () => {
    const clean = reviewText({ text: '第一次开店，第三天就排起队。', dedupThreshold: 0.35 });
    expect(clean.risks.some((risk) => risk.category === 'superlative')).toBe(false);
    const superlative = reviewText({ text: '这是最好的选择。', dedupThreshold: 0.35 });
    expect(superlative.risks.some((risk) => risk.category === 'superlative')).toBe(true);

    const root = await makeRoot();
    try {
      const first = ledger();
      const second = ledger();
      await runRewrite({ root, accountId: ACCOUNT, sheetId: SHEET, engine: engine(), credits: first, now: NOW });
      await runRewrite({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        engine: engine(),
        credits: second,
        modelVersion: 'model-b',
        now: NOW,
      });
      expect(first.events).toEqual(['reserve:2', 'commit:2']);
      expect(second.events).toEqual(['reserve:2', 'commit:2']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('事实数字归一：中文数词/阿拉伯数字/无单位/百分比', () => {
  const grounded = (source: string, output: string): boolean => numbersGrounded(source, output);

  it('中文与阿拉伯数字互相等价，不误判为篡改', () => {
    expect(grounded('三小时卖出三十份，当天出餐三十份，排队二十分钟。', '3小时卖出30份，当天出餐30份，排队20分钟。')).toBe(true);
    expect(grounded('3小时卖出30份', '三小时卖出三十份')).toBe(true);
    expect(grounded('播放五万', '播放5万')).toBe(true);
    expect(grounded('转化率百分之三十', '转化率30%')).toBe(true);
  });

  it('篡改数值或单位必须拦截', () => {
    expect(grounded('三小时卖出三十份', '三天卖出三十份')).toBe(false);
    expect(grounded('三小时卖出三十份', '三小时卖出三万份')).toBe(false);
    expect(grounded('播放五万', '播放八万')).toBe(false);
    expect(grounded('出餐三百', '出餐三千')).toBe(false);
    expect(grounded('转化率百分之三十', '转化率百分之五十')).toBe(false);
    expect(grounded('点赞三千', '点赞三万')).toBe(false);
    expect(grounded('涨粉一万', '涨粉十万')).toBe(false);
  });

  it('省略允许；口语词与序数不误报', () => {
    expect(grounded('三小时卖出三十份，排队二十分钟', '三小时卖出三十份')).toBe(true);
    expect(grounded('我们一起出发', '我们一起出发')).toBe(true);
    expect(grounded('第一次开店', '第一次开店')).toBe(true);
    expect(grounded('十分好看', '十分好看')).toBe(true);
    expect(grounded('现场十分热闹', '现场十分热闹')).toBe(true);
    expect(grounded('千万要注意', '千万要注意')).toBe(true);
    expect(grounded('万一失败', '万一失败')).toBe(true);
    expect(grounded('百忙之中', '百忙之中')).toBe(true);
    expect(grounded('第二天开门', '第二天开门')).toBe(true);
  });

  it('无单位中文数量词入 token（播放五万）', () => {
    const tokens = factTokens('播放五万，出餐三百，点赞三千，涨粉一万');
    expect(tokens.map((token) => token.value)).toEqual([50000, 300, 3000, 10000]);
    expect(tokens.every((token) => token.unit === null)).toBe(true);
  });
});
