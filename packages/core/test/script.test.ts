import { describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { tmpdir } from 'node:os';
import { MdeskError } from '../src/errors.js';
import { budgetLedgerPath } from '../src/services/ai/budget.js';
import { parseSheet, type Sheet } from '../src/schema/sheet.js';
import { initAccount } from '../src/services/account.js';
import { createSheet } from '../src/services/sheet.js';
import {
  SCRIPT_DEAI_FAILED,
  evaluateDedup,
  findRecentMatrixGroupScripts,
  generateScriptVariants,
  jaccardSimilarity,
  loadDeaiBlacklist,
  runDeaiStages,
  scanBlacklist,
  SCRIPT_DEDUP_FAILED,
  selectScriptVariant,
  type DedupCandidate,
  type ScriptGenerationEngine,
} from '../src/services/script/index.js';

const NOW = new Date(2026, 0, 2, 3, 4, 5, 0);
const SHEET = '20260101_120000_aaaa';
const CANDIDATE_SHEET = '20260101_110000_bbbb';
const GROUP = 'matrix_a';

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-script-'));
}

async function setupAccount(
  root: string,
  id = 'acc_a',
  mode: 1 | 2 | 3 = 1,
): Promise<void> {
  await initAccount({
    root,
    id,
    mode,
    role: '门店店主',
    audience: '同行与老客',
    ...(mode === 3 ? { matrixGroup: GROUP } : {}),
  });
}

async function setupSheet(
  root: string,
  accountId = 'acc_a',
  sheetId = SHEET,
  story = '早上七点开门，三个小时卖完了 30 份招牌菜。',
): Promise<void> {
  await createSheet({
    root,
    accountId,
    idea: story,
    goal: 'traffic',
    now: () => NOW,
    sheetIdFactory: () => sheetId,
  });
  const path = join(root, 'workspaces', accountId, 'sheets', sheetId, 'sheet.json');
  const raw = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  const step1 = raw['step1_brief'] as Record<string, unknown>;
  step1['goal_type'] = 'traffic';
  step1['confirmed_at'] = NOW.toISOString();
  raw['updated_at'] = NOW.toISOString();
  await writeFile(path, `${JSON.stringify(parseSheet(raw))}\n`, 'utf8');
}

async function setupCandidate(
  root: string,
  accountId: string,
  sheetId: string,
  text: string,
  updatedAt = NOW,
): Promise<void> {
  await setupAccount(root, accountId, 3);
  await createSheet({
    root,
    accountId,
    idea: '候选稿',
    now: () => updatedAt,
    sheetIdFactory: () => sheetId,
  });
  const sheetPath = join(root, 'workspaces', accountId, 'sheets', sheetId, 'sheet.json');
  const raw = JSON.parse(await readFile(sheetPath, 'utf8')) as Record<string, unknown>;
  const sheet = parseSheet({
    ...raw,
    status: '2_scripted',
    updated_at: updatedAt.toISOString(),
    step1_brief: {
      ...(raw['step1_brief'] as Record<string, unknown>),
      goal_type: 'traffic',
      confirmed_at: updatedAt.toISOString(),
    },
    step2_script: {
      variants_generated: ['variants/v1_conflict.md'],
      selected_final: 'script_final.md',
      deai_passed: true,
    },
    status_history: [
      { from: null, to: '1_brief', at: updatedAt.toISOString() },
      { from: '1_brief', to: '2_scripted', at: updatedAt.toISOString() },
    ],
  });
  await writeFile(sheetPath, `${JSON.stringify(sheet)}\n`, 'utf8');
  await writeFile(
    join(root, 'workspaces', accountId, 'sheets', sheetId, 'script_final.md'),
    text,
    'utf8',
  );
}

async function readSheetFile(root: string, accountId: string, sheetId: string): Promise<Sheet> {
  return parseSheet(
    JSON.parse(
      await readFile(join(root, 'workspaces', accountId, 'sheets', sheetId, 'sheet.json'), 'utf8'),
    ) as unknown,
  );
}

function makeEngine(overrides: Partial<ScriptGenerationEngine> = {}): ScriptGenerationEngine {
  return {
    async generate(input) {
      return {
        title: `${input.variantId} ${input.angle}`,
        hook: `从${input.angle}开始。`,
        body_markdown: `${input.sheet.step1_brief.core_story}\n这版是 ${input.variantId}。`,
        cta: '评论区聊聊。',
        estimated_duration_sec: 30,
      };
    },
    async deaiQa(input) {
      return input.text;
    },
    async dedupRewrite(input) {
      return `${input.text}\n换一种讲法。`;
    },
    ...overrides,
  };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('两阶段去 AI 味', () => {
  it('本地黑名单 + QA 通过才 deai_passed；数字不变', async () => {
    const blacklist = await loadDeaiBlacklist();
    const result = await runDeaiStages({
      accountId: 'acc_a',
      sheetId: SHEET,
      text: '这个方案能赋能门店，3 天卖出 30 份。',
      catchphrases: [],
      blacklist,
      engine: makeEngine({
        async deaiQa(input) {
          return input.text.replace('能门店', '能帮到门店');
        },
      }),
      systemPrompt: 'test',
      now: () => NOW,
    });
    expect(result.report.passed).toBe(true);
    expect(result.report.blacklist_hits).toContain('赋能');
    expect(result.text).toBe('这个方案能帮到门店，3 天卖出 30 份。');
  });

  it('数字保序+上下文：交换/挪位必须失败', async () => {
    const blacklist = await loadDeaiBlacklist();
    const cases = [
      ['3 天卖 30 份。', '30 天卖 3 份。'],
      ['第 3 个月亏 30 万。', '第 30 个月亏 3 万。'],
    ];
    for (const [before, after] of cases) {
      const result = await runDeaiStages({
        accountId: 'acc_a',
        sheetId: SHEET,
        text: before,
        catchphrases: [],
        blacklist,
        engine: makeEngine({
          async deaiQa() {
            return after;
          },
        }),
        systemPrompt: 'test',
        now: () => NOW,
      });
      expect(result.report.passed).toBe(false);
      expect(result.report.rewrites).toContain('number_guard_failed');
    }
    const unchanged = await runDeaiStages({
      accountId: 'acc_a',
      sheetId: SHEET,
      text: '3 天卖 30 份。',
      catchphrases: [],
      blacklist,
      engine: makeEngine({
        async deaiQa(input) {
          return input.text;
        },
      }),
      systemPrompt: 'test',
      now: () => NOW,
    });
    expect(unchanged.report.passed).toBe(true);
  });

  it('hook/cta 命中黑名单时整体 deai_passed=false', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      const engine = makeEngine({
        async generate(_input) {
          return {
            title: '正常标题',
            hook: '这个方案能赋能门店。',
            body_markdown: '正文 30 份。',
            cta: '评论区聊聊。',
            estimated_duration_sec: 30,
          };
        },
        async deaiQa(input) {
          return input.blacklistHits.includes('赋能')
            ? '这个方案能赋能门店。'
            : input.text;
        },
      });
      const result = await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine,
        now: () => NOW,
      });
      expect(result.variants).toHaveLength(3);
      for (const artifact of result.variants) {
        expect(artifact.variant.deai?.passed).toBe(false);
        expect(artifact.variant.deai?.blacklist_hits).toContain('赋能');
      }
      await expect(
        selectScriptVariant({ root, sheetId: SHEET, variantId: 'v1', now: () => NOW }),
      ).rejects.toMatchObject({ code: SCRIPT_DEAI_FAILED });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('QA 仍命中黑名单或改动数字时 deai_passed=false', async () => {
    const blacklist = await loadDeaiBlacklist();
    const stillHit = await runDeaiStages({
      accountId: 'acc_a',
      sheetId: SHEET,
      text: '赋能门店，3 天卖出 30 份。',
      catchphrases: [],
      blacklist,
      engine: makeEngine({
        async deaiQa(input) {
          return `${input.text} 赋能`;
        },
      }),
      systemPrompt: 'test',
      now: () => NOW,
    });
    expect(stillHit.report.passed).toBe(false);
    expect(scanBlacklist(stillHit.text, blacklist)).toContain('赋能');

    const changedNumber = await runDeaiStages({
      accountId: 'acc_a',
      sheetId: SHEET,
      text: '3 天卖出 30 份。',
      catchphrases: [],
      blacklist,
      engine: makeEngine({
        async deaiQa() {
          return '4 天卖出 30 份。';
        },
      }),
      systemPrompt: 'test',
      now: () => NOW,
    });
    expect(changedNumber.report.passed).toBe(false);
    expect(changedNumber.report.rewrites).toContain('number_guard_failed');
  });
});

describe('Mode-3 查重', () => {
  it('字符 3-gram Jaccard：34% 通过、36% 触发重写', async () => {
    const base = Array.from({ length: 100 }, (_, index) =>
      String.fromCodePoint(0x4e00 + index),
    ).join('');
    const tail = Array.from({ length: 100 }, (_, index) =>
      String.fromCodePoint(0x6000 + index),
    ).join('');
    const source34 = Array.from(base).slice(0, 69).join('') + tail;
    const source36 = Array.from(base).slice(0, 73).join('') + tail;
    const sim34 = jaccardSimilarity(base, source34);
    const sim36 = jaccardSimilarity(base, source36);
    expect(Math.round(sim34 * 100)).toBe(34);
    expect(Math.round(sim36 * 100)).toBe(36);

    const candidates: DedupCandidate[] = [
      { accountId: 'acc_b', sheetId: CANDIDATE_SHEET, text: base, updatedAt: NOW.toISOString() },
    ];
    const dissimilar = Array.from({ length: 200 }, (_, index) =>
      String.fromCodePoint(0x7000 + index),
    ).join('');
    const rewrite = vi.fn(async () => dissimilar);
    const pass = await evaluateDedup({
      accountId: 'acc_a',
      sheetId: SHEET,
      text: source34,
      candidates,
      engine: makeEngine({ dedupRewrite: rewrite }),
      systemPrompt: 'test',
    });
    expect(pass.report.rewritten).toBe(false);
    expect(pass.report.max_similarity).toBeLessThanOrEqual(0.35);
    expect(rewrite).toHaveBeenCalledTimes(0);

    const fail = await evaluateDedup({
      accountId: 'acc_a',
      sheetId: SHEET,
      text: source36,
      candidates,
      engine: makeEngine({ dedupRewrite: rewrite }),
      systemPrompt: 'test',
    });
    expect(fail.report.rewritten).toBe(true);
    expect(fail.report.matched_sheet_ids).toContain(CANDIDATE_SHEET);
    expect(rewrite).toHaveBeenCalledTimes(1);
  });

  it('查重审计不含正文/家目录，记录候选与动作', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-script-dedup-audit-'));
    try {
      const candidates: DedupCandidate[] = [
        {
          accountId: 'acc_b',
          sheetId: CANDIDATE_SHEET,
          text: '不可写入审计的正文 30 份',
          updatedAt: NOW.toISOString(),
        },
      ];
      const rewrittenText = Array.from({ length: 120 }, (_, index) =>
        String.fromCodePoint(0x8000 + index),
      ).join('');
      await evaluateDedup({
        accountId: 'acc_a',
        sheetId: SHEET,
        text: '不可写入审计的正文 30 份',
        candidates,
        engine: makeEngine({ dedupRewrite: async () => rewrittenText }),
        systemPrompt: 'test',
        audit: { appDir, now: () => NOW },
      });
      const log = await readFile(
        join(appDir, 'logs', 'script-dedup-audit.jsonl'),
        'utf8',
      );
      const record = JSON.parse(log.trim().split('\n')[0] as string) as Record<
        string,
        unknown
      >;
      expect(log).toContain('post_rewrite');
      expect(record).toMatchObject({
        account_id: 'acc_a',
        sheet_id: SHEET,
        candidate_account_id: 'acc_b',
        candidate_sheet_id: CANDIDATE_SHEET,
        similarity: 1,
        action: 'rewrite',
      });
      expect(log).not.toContain('不可写入审计的正文');
      expect(log).not.toContain(homedir());
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('重写后仍 >35%：重试 ≤2 后返回 MD_SCRIPT_DEDUP_FAILED', async () => {
    const candidates: DedupCandidate[] = [
      { accountId: 'acc_b', sheetId: CANDIDATE_SHEET, text: '相同正文 30 份', updatedAt: NOW.toISOString() },
    ];
    const rewrite = vi.fn(async (input: { text: string }) => input.text);
    const error = await catchMdesk(
      evaluateDedup({
        accountId: 'acc_a',
        sheetId: SHEET,
        text: '相同正文 30 份',
        candidates,
        engine: makeEngine({ dedupRewrite: rewrite }),
        systemPrompt: 'test',
      }),
    );
    expect(error.code).toBe(SCRIPT_DEDUP_FAILED);
    expect(error.exitCode).toBe(1);
    expect(rewrite).toHaveBeenCalledTimes(3);
  });

  it('matrixGroup 与当前账号不一致时拒绝扫描', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root, 'acc_a', 1);
      const error = await catchMdesk(
        findRecentMatrixGroupScripts({
          root,
          accountId: 'acc_a',
          matrixGroupId: GROUP,
          now: () => NOW,
        }),
      );
      expect(error.code).toBe('MD_SCHEMA_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('只扫描同 matrix_group_id 其他子号近 14 天 script_final', async () => {
    const root = await tempRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-script-audit-'));
    try {
      await setupAccount(root, 'acc_a', 3);
      await setupSheet(root, 'acc_a', SHEET);
      await setupCandidate(root, 'acc_b', CANDIDATE_SHEET, '同组候选稿件内容', NOW);
      await setupCandidate(
        root,
        'acc_c',
        '20260101_100000_cccc',
        '异组候选稿件内容',
        NOW,
      );
      const otherGroupHandbookPath = join(root, 'workspaces', 'acc_c', 'handbook.json');
      const handbook = JSON.parse(await readFile(otherGroupHandbookPath, 'utf8')) as Record<
        string,
        unknown
      >;
      handbook['matrix_group_id'] = 'matrix_other';
      await writeFile(otherGroupHandbookPath, `${JSON.stringify(handbook)}\n`, 'utf8');

      const candidates = await findRecentMatrixGroupScripts({
        root,
        accountId: 'acc_a',
        matrixGroupId: GROUP,
        appDir,
        now: () => NOW,
      });
      expect(candidates.map((candidate) => candidate.accountId)).toEqual(['acc_b']);
      expect(candidates[0]?.sheetId).toBe(CANDIDATE_SHEET);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('三版生成与 select 状态推进', () => {
  it('并发生成 3 版、每版 Zod、文件落盘；未 select 仍为 1_brief', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      const result = await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine: makeEngine(),
        now: () => NOW,
      });
      expect(result.variants).toHaveLength(3);
      expect(result.failures).toEqual([]);
      expect(result.variants.map((item) => item.variant.variant_id)).toEqual(['v1', 'v2', 'v3']);
      for (const artifact of result.variants) {
        expect(artifact.variant.angle).toBeTruthy();
        expect(
          await readFile(
            join(root, artifact.markdownPath),
            'utf8',
          ),
        ).toContain(artifact.variant.title);
      }
      expect((await readSheetFile(root, 'acc_a', SHEET)).status).toBe('1_brief');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('Mode-3 生成会把 >35% 变体交给查重重写并记录 dedup', async () => {
    const root = await tempRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-script-dedup-gen-'));
    try {
      const base = Array.from({ length: 100 }, (_, index) =>
        String.fromCodePoint(0x4e00 + index),
      ).join('');
      const tail = Array.from({ length: 100 }, (_, index) =>
        String.fromCodePoint(0x6000 + index),
      ).join('');
      const highSimilarity = Array.from(base).slice(0, 73).join('') + tail;
      await setupAccount(root, 'acc_a', 3);
      await setupSheet(root, 'acc_a', SHEET);
      await setupCandidate(root, 'acc_b', CANDIDATE_SHEET, base, NOW);
      const dissimilar = Array.from({ length: 200 }, (_, index) =>
        String.fromCodePoint(0x7000 + index),
      ).join('');
      const rewrite = vi.fn(async () => dissimilar);
      const result = await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine: makeEngine({
          async generate(input) {
            return {
              title: input.angle,
              hook: 'hook',
              body_markdown: highSimilarity,
              cta: 'cta',
              estimated_duration_sec: 30,
            };
          },
          dedupRewrite: rewrite,
        }),
        appDir,
        now: () => NOW,
      });
      expect(result.variants).toHaveLength(3);
      for (const artifact of result.variants) {
        expect(artifact.variant.dedup?.rewritten).toBe(true);
        expect(artifact.variant.dedup?.matched_sheet_ids).toContain(CANDIDATE_SHEET);
      }
      expect(rewrite).toHaveBeenCalledTimes(3);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('dedupRewrite 新增/交换数字：基线守卫使变体失败且无定稿', async () => {
    const root = await tempRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-script-dedup-num-'));
    try {
      const base = Array.from({ length: 100 }, (_, index) =>
        String.fromCodePoint(0x4e00 + index),
      ).join('');
      const tail = Array.from({ length: 100 }, (_, index) =>
        String.fromCodePoint(0x6000 + index),
      ).join('');
      const highSimilarity = Array.from(base).slice(0, 73).join('') + tail;
      await setupAccount(root, 'acc_a', 3);
      await setupSheet(root, 'acc_a', SHEET);
      await setupCandidate(root, 'acc_b', CANDIDATE_SHEET, base, NOW);
      const injected = Array.from({ length: 200 }, (_, index) =>
        String.fromCodePoint(0x7000 + index),
      ).join('') + ' 99 份';
      const rewrite = vi.fn(async () => injected);
      const error = await catchMdesk(
        generateScriptVariants({
          root,
          accountId: 'acc_a',
          sheetId: SHEET,
          maxRetries: 0,
          engine: makeEngine({
            async generate(input) {
              return {
                title: input.angle,
                hook: 'hook',
                body_markdown: highSimilarity,
                cta: 'cta',
                estimated_duration_sec: 30,
              };
            },
            dedupRewrite: rewrite,
          }),
          appDir,
          now: () => NOW,
        }),
      );
      expect(error.code).toBe('MD_SCRIPT_GENERATION_FAILED');
      const failures = (error.details as { failures: Array<{ code: string }> }).failures;
      expect(failures.map((failure) => failure.code)).toEqual([
        'MD_SCRIPT_DEAI_FAILED',
        'MD_SCRIPT_DEAI_FAILED',
        'MD_SCRIPT_DEAI_FAILED',
      ]);
      const variantsDir = join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'variants');
      expect(await readdir(variantsDir).catch(() => [])).toEqual([]);
      await expect(
        readFile(join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'script_final.md')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('3 版全部失败返回明确错误码且不写半成品', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      const error = await catchMdesk(
        generateScriptVariants({
          root,
          accountId: 'acc_a',
          sheetId: SHEET,
          maxRetries: 0,
          engine: makeEngine({
            async generate() {
              throw new Error('model timeout');
            },
          }),
          now: () => NOW,
        }),
      );
      expect(error.code).toBe('MD_SCRIPT_GENERATION_FAILED');
      await expect(
        readFile(join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'variants', 'v1_conflict.md')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('angles 必须为 3 个不同合法值', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      for (const angles of [
        ['conflict', 'story'],
        ['conflict', 'story', 'story'],
      ] as const) {
        const error = await catchMdesk(
          generateScriptVariants({
            root,
            accountId: 'acc_a',
            sheetId: SHEET,
            angles: angles as never,
            engine: makeEngine(),
            now: () => NOW,
          }),
        );
        expect(error.code).toBe('MD_SCHEMA_INVALID');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('单版失败隔离；重试 ≤2', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      const attempts = new Map<string, number>();
      const engine = makeEngine({
        async generate(input) {
          const count = (attempts.get(input.angle) ?? 0) + 1;
          attempts.set(input.angle, count);
          if (input.angle === 'story' && count < 3) {
            throw new Error('timeout');
          }
          return {
            title: input.angle,
            hook: 'hook',
            body_markdown: `正文 ${input.angle} 30 份。`,
            cta: 'cta',
            estimated_duration_sec: 30,
          };
        },
      });
      const result = await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine,
        maxRetries: 2,
        now: () => NOW,
      });
      expect(result.failures).toEqual([]);
      expect(attempts.get('story')).toBe(3);

      const failing = makeEngine({
        async generate(input) {
          if (input.angle === 'data') {
            throw new Error('model timeout');
          }
          return {
            title: input.angle,
            hook: 'hook',
            body_markdown: `正文 ${input.angle}。`,
            cta: 'cta',
            estimated_duration_sec: 30,
          };
        },
      });
      const partial = await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine: failing,
        maxRetries: 0,
        now: () => NOW,
      });
      expect(partial.variants).toHaveLength(2);
      expect(partial.failures).toHaveLength(1);
      expect(partial.failures[0]?.angle).toBe('data');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('select 后写 script_final、推进 2_scripted 与 history', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine: makeEngine(),
        now: () => NOW,
      });
      const selected = await selectScriptVariant({
        root,
        sheetId: SHEET,
        variantId: 'v1',
        now: () => NOW,
      });
      expect(selected.status).toBe('2_scripted');
      const sheet = await readSheetFile(root, 'acc_a', SHEET);
      expect(sheet.status).toBe('2_scripted');
      expect(sheet.step2_script).toMatchObject({
        selected_final: 'script_final.md',
        deai_passed: true,
      });
      expect(sheet.step2_script?.variants_generated).toHaveLength(3);
      expect(sheet.status_history?.at(-1)).toMatchObject({
        from: '1_brief',
        to: '2_scripted',
      });
      expect(
        await readFile(join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'script_final.md'), 'utf8'),
      ).toContain('v1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('deai 未通过不得 select；失败不覆盖旧 script_final', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      const badEngine = makeEngine({
        async generate(_input) {
          return {
            title: '坏稿',
            hook: 'hook',
            body_markdown: '赋能门店，3 天卖出 30 份。',
            cta: 'cta',
            estimated_duration_sec: 30,
          };
        },
        async deaiQa(input) {
          return `${input.text} 赋能`;
        },
      });
      await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine: badEngine,
        now: () => NOW,
      });
      const finalPath = join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'script_final.md');
      await writeFile(finalPath, '旧稿', 'utf8');
      const error = await catchMdesk(
        selectScriptVariant({ root, sheetId: SHEET, variantId: 'v1', now: () => NOW }),
      );
      expect(error.code).toBe(SCRIPT_DEAI_FAILED);
      expect(await readFile(finalPath, 'utf8')).toBe('旧稿');
      expect((await readSheetFile(root, 'acc_a', SHEET)).status).toBe('1_brief');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('select 前置闸门失败时恢复旧 script_final 且不推进', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupSheet(root);
      await generateScriptVariants({
        root,
        accountId: 'acc_a',
        sheetId: SHEET,
        engine: makeEngine(),
        now: () => NOW,
      });
      const sheetPath = join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'sheet.json');
      const raw = JSON.parse(await readFile(sheetPath, 'utf8')) as Record<string, unknown>;
      const step1 = raw['step1_brief'] as Record<string, unknown>;
      step1['confirmed_at'] = null;
      await writeFile(sheetPath, `${JSON.stringify(raw)}
`, 'utf8');
      const finalPath = join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'script_final.md');
      await writeFile(finalPath, '旧稿不能覆盖', 'utf8');
      const error = await catchMdesk(
        selectScriptVariant({ root, sheetId: SHEET, variantId: 'v1', now: () => NOW }),
      );
      expect(error.code).toBe('MD_SCHEMA_INVALID');
      expect(await readFile(finalPath, 'utf8')).toBe('旧稿不能覆盖');
      expect((await readSheetFile(root, 'acc_a', SHEET)).status).toBe('1_brief');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('预算超限拒绝且不生成文件', async () => {
    const root = await tempRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-script-budget-'));
    try {
      await setupAccount(root);
      await setupSheet(root);
      const path = budgetLedgerPath({ appDir, now: () => NOW });
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        JSON.stringify({
          schema_version: 1,
          date: '2026-01-02',
          limit_cny: 10,
          spent_cny: 10,
          usage: [],
        }),
        'utf8',
      );
      const engine = makeEngine();
      const generate = vi.spyOn(engine, 'generate');
      const error = await catchMdesk(
        generateScriptVariants({
          root,
          accountId: 'acc_a',
          sheetId: SHEET,
          engine,
          budget: { limitCny: 10, appDir, now: () => NOW },
          now: () => NOW,
        }),
      );
      expect(error.code).toBe('MD_BUDGET_EXCEEDED');
      expect(generate).toHaveBeenCalledTimes(0);
      await expect(
        readFile(join(root, 'workspaces', 'acc_a', 'sheets', SHEET, 'variants', 'v1_conflict.md')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});