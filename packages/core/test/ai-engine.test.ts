import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MdeskError } from '../src/errors.js';
import { parseProviders, providersSchema } from '../src/schema/providers.js';
import { buildTaskContext } from '../src/services/ai/context.js';
import {
  BUDGET_EXCEEDED,
  assertBudgetAvailable,
  budgetLedgerPath,
  classifyBudget,
  readBudgetLedger,
  recordBudgetUsage,
  type BudgetUsageInput,
} from '../src/services/ai/budget.js';
import {
  MODEL_ROUTE_INVALID,
  parseModelRoute,
  resolveTaskRoute,
} from '../src/services/ai/model-route.js';
import {
  buildEnginePrompt,
  loadPromptTemplate,
  promptPath,
} from '../src/services/ai/prompts.js';
import { acquireLock } from '../src/fs/lock.js';
import { initAccount } from '../src/services/account.js';
import { createSheet } from '../src/services/sheet.js';

const DATE = new Date(2026, 0, 2, 3, 4, 5, 0);
const NOW = () => DATE;
const SHEET_A = '20260101_120000_aaaa';
const SHEET_B = '20260101_120000_bbbb';

function validProviders(): Record<string, unknown> {
  return {
    schema_version: 1,
    auth_channels: {
      openai_main: { type: 'oauth_local', provider: 'openai' },
      compat_api: { type: 'api_key', api_key_env: 'OPENAI_COMPAT_API_KEY' },
    },
    task_routing: {
      deconstruct_and_writer: { primary: 'openai_main:gpt-5.2' },
    },
    budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 2 },
  };
}

async function seedLedger(
  appDir: string,
  spentCny: number,
  limitCny = 10,
): Promise<string> {
  const path = budgetLedgerPath({ appDir, now: NOW });
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    JSON.stringify({
      schema_version: 1,
      date: '2026-01-02',
      limit_cny: limitCny,
      spent_cny: spentCny,
      usage: [],
    }),
    'utf8',
  );
  return path;
}

async function createDirectoryLink(target: string, link: string): Promise<void> {
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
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

describe('provider 路由（§7.6）', () => {
  it('v1 补默认，v2 支持新 task_routing/asr/materials', () => {
    const v1 = parseProviders(validProviders());
    expect(v1.budget_guard.daily_asr_minutes).toBe(120);

    const v2 = validProviders();
    v2['schema_version'] = 2;
    v2['task_routing'] = {
      script_variants: { primary: 'compat_api:gpt-4.1' },
      deai_qa: { primary: 'openai_main:gpt-5.2' },
      script_select: { primary: 'openai_main:gpt-5.2' },
    };
    v2['asr'] = {
      mode: 'local_only',
      local: {
        python: 'python',
        model: 'small',
        device: 'cpu',
        compute_type: 'int8',
      },
    };
    v2['materials'] = { enabled: false, sources: [], download_authorized_only: true };
    expect(providersSchema.parse(v2).schema_version).toBe(2);

    const cloud = validProviders();
    cloud['schema_version'] = 2;
    cloud['asr'] = {
      cloud: {
        base_url_env: 'OPENAI_BASE_URL',
        api_key_env: 'OPENAI_API_KEY',
      },
    };
    const parsedCloud = providersSchema.parse(cloud);
    expect(parsedCloud.asr?.mode).toBe('cloud_first');
    expect(parsedCloud.asr?.cloud?.model).toBe('whisper-1');
    expect(parsedCloud.budget_guard.daily_asr_minutes).toBe(120);
  });

  it('合法路由返回 channel/model/authChannel', () => {
    const providers = parseProviders(validProviders());
    expect(resolveTaskRoute(providers, 'deconstruct_and_writer')).toMatchObject({
      channel: 'openai_main',
      modelId: 'gpt-5.2',
      task: 'deconstruct_and_writer',
      field: 'primary',
    });
  });

  it('非法格式/空模型/不存在通道 → MD_MODEL_ROUTE_INVALID', async () => {
    for (const route of ['bad', 'openai_main:', 'openai_main: ', 'Bad:model']) {
      const error = await catchMdesk(Promise.resolve().then(() => parseModelRoute(route)));
      expect(error.code).toBe(MODEL_ROUTE_INVALID);
      expect(error.exitCode).toBe(5);
    }
    const providers = parseProviders(validProviders());
    const missing = structuredClone(providers);
    missing.task_routing.deconstruct_and_writer = { primary: 'missing:model' };
    const error = await catchMdesk(
      Promise.resolve().then(() => resolveTaskRoute(missing, 'deconstruct_and_writer')),
    );
    expect(error.code).toBe(MODEL_ROUTE_INVALID);

    const secretRoute = await catchMdesk(
      Promise.resolve().then(() => parseModelRoute('sk-supersecretvalue1234567890')),
    );
    expect(JSON.stringify(secretRoute.details)).not.toContain('sk-supersecretvalue1234567890');
    expect(JSON.stringify(secretRoute.details)).toContain('sk-***');
  });
});

describe('预算账本（§6）', () => {
  it('低于/等于/超过三态', () => {
    expect(classifyBudget(9, 10)).toBe('below');
    expect(classifyBudget(10, 10)).toBe('at_limit');
    expect(classifyBudget(11, 10)).toBe('exceeded');
  });

  it('低于限额：记录脱敏 usage 并原子写账本', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-budget-'));
    try {
      const path = await seedLedger(appDir, 1);
      const result = await recordBudgetUsage({
        appDir,
        now: NOW,
        limitCny: 10,
        usage: {
          task: 'script_variants',
          channel: 'openai_main',
          modelId: 'gpt-5.2',
          costCny: 2,
          inputTokens: 100,
          outputTokens: 200,
          api_key: 'sk-should-not-be-written',
        } as unknown as BudgetUsageInput,
      });
      expect(result.status).toBe('below');
      expect(result.spentCny).toBe(3);
      const ledger = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
      expect(ledger['spent_cny']).toBe(3);
      expect(JSON.stringify(ledger)).not.toContain('sk-should-not-be-written');
      expect(JSON.stringify(ledger)).not.toContain('api_key');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('等于/超过限额拒绝且账本不变', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-budget-'));
    try {
      for (const spent of [10, 11]) {
        const path = await seedLedger(appDir, spent);
        const before = await readFile(path, 'utf8');
        const error = await catchMdesk(
          assertBudgetAvailable({ appDir, now: NOW, limitCny: 10 }),
        );
        expect(error.code).toBe(BUDGET_EXCEEDED);
        expect(error.exitCode).toBe(3);
        expect(await readFile(path, 'utf8')).toBe(before);
      }
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('本次成本将超限时不写半条 usage', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-budget-'));
    try {
      const path = await seedLedger(appDir, 9);
      const before = await readFile(path, 'utf8');
      const error = await catchMdesk(
        recordBudgetUsage({
          appDir,
          now: NOW,
          limitCny: 10,
          usage: {
            task: 'script_variants',
            channel: 'openai_main',
            modelId: 'gpt-5.2',
            costCny: 2,
          },
        }),
      );
      expect(error.code).toBe(BUDGET_EXCEEDED);
      expect(await readFile(path, 'utf8')).toBe(before);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('5 路并发写入预算不丢账，usage 全保留', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-budget-concurrent-'));
    try {
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, index) =>
          recordBudgetUsage({
            appDir,
            now: NOW,
            limitCny: 10,
            lockWaitMs: 30_000,
            usage: {
              task: `script_variants_${index}`,
              channel: 'openai_main',
              modelId: 'gpt-5.2',
              costCny: 1,
            },
          }),
        ),
      );
      expect(results.map((result) => result.spentCny).sort((a, b) => a - b)).toEqual([
        1, 2, 3, 4, 5,
      ]);
      const ledger = await readBudgetLedger({ appDir, now: NOW, limitCny: 10 });
      expect(ledger.spent_cny).toBe(5);
      expect(ledger.usage).toHaveLength(5);
      expect(new Set(ledger.usage.map((entry) => entry.task)).size).toBe(5);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('预算锁超时返回 MD_LOCK_BUSY', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-budget-lock-'));
    const lockPath = join(appDir, 'budget', '.lock');
    await mkdir(dirname(lockPath), { recursive: true });
    const lock = await acquireLock({ path: lockPath, command: 'test-holder' });
    try {
      const error = await catchMdesk(
        recordBudgetUsage({
          appDir,
          now: NOW,
          limitCny: 10,
          lockWaitMs: 0,
          usage: {
            task: 'script_variants',
            channel: 'openai_main',
            modelId: 'gpt-5.2',
            costCny: 1,
          },
        }),
      );
      expect(error.code).toBe('MD_LOCK_BUSY');
      expect(error.exitCode).toBe(4);
    } finally {
      await lock.release();
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('账本缺失时读取为 0 且不创建文件', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-budget-'));
    try {
      const result = await assertBudgetAvailable({ appDir, now: NOW, limitCny: 10 });
      expect(result).toMatchObject({ status: 'below', spentCny: 0 });
      const ledger = await readBudgetLedger({ appDir, now: NOW, limitCny: 10 });
      expect(ledger.spent_cny).toBe(0);
      await expect(readFile(result.ledgerPath, 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('任务上下文与提示词隔离', () => {
  it('public_pool 候选中的跨账号 junction 被拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-context-link-'));
    try {
      await initAccount({ root, id: 'acc_a', mode: 1 });
      await initAccount({ root, id: 'acc_b', mode: 1 });
      await mkdir(join(root, 'public_pool'), { recursive: true });
      await createDirectoryLink(
        join(root, 'workspaces', 'acc_b'),
        join(root, 'public_pool', 'leak'),
      );
      const error = await catchMdesk(
        buildTaskContext({
          root,
          accountId: 'acc_a',
          publicPaths: ['public_pool/leak/handbook.json'],
        }),
      );
      expect(error.code).toBe('MD_PATH_ESCAPE');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('public_pool 根本身为跨账号 junction 被拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-context-root-link-'));
    try {
      await initAccount({ root, id: 'acc_a', mode: 1 });
      await initAccount({ root, id: 'acc_b', mode: 1 });
      await createDirectoryLink(
        join(root, 'workspaces', 'acc_b'),
        join(root, 'public_pool'),
      );
      const error = await catchMdesk(
        buildTaskContext({
          root,
          accountId: 'acc_a',
          publicPaths: ['public_pool/handbook.json'],
        }),
      );
      expect(error.code).toBe('MD_PATH_ESCAPE');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('prompts 父目录 junction 被拒绝', async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), 'mdesk-prompts-link-'));
    try {
      await mkdir(join(repoRoot, 'workspaces', 'acc_b'), { recursive: true });
      await writeFile(join(repoRoot, 'workspaces', 'acc_b', 'writer.md'), 'SECRET', 'utf8');
      await createDirectoryLink(
        join(repoRoot, 'workspaces', 'acc_b'),
        join(repoRoot, 'prompts'),
      );
      const error = await catchMdesk(
        loadPromptTemplate('writer.md', { repoRoot }),
      );
      expect(error.code).toBe('MD_PATH_ESCAPE');
    } finally {
      await rm(repoRoot, { recursive: true, force: true });
    }
  });

  it('仅注入当前账号 handbook/sheet 与 public_pool 片段', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-context-'));
    try {
      await initAccount({ root, id: 'acc_a', mode: 1 });
      await initAccount({ root, id: 'acc_b', mode: 1 });
      await createSheet({
        root,
        accountId: 'acc_a',
        idea: 'acc_a 素材',
        now: () => DATE,
        sheetIdFactory: () => SHEET_A,
      });
      await createSheet({
        root,
        accountId: 'acc_b',
        idea: 'acc_b 绝密素材',
        now: () => DATE,
        sheetIdFactory: () => SHEET_B,
      });
      await mkdir(join(root, 'public_pool', 'frameworks'), { recursive: true });
      await writeFile(join(root, 'public_pool', 'frameworks', 'x.md'), '# 框架', 'utf8');

      const context = await buildTaskContext({
        root,
        accountId: 'acc_a',
        sheetId: SHEET_A,
        publicPaths: ['public_pool/frameworks/x.md'],
      });
      expect(context.sheet?.sheet_id).toBe(SHEET_A);
      expect(context.untrustedContext).toContain('acc_a 素材');
      expect(context.untrustedContext).not.toContain('acc_b 绝密素材');
      expect(context.untrustedContext).toContain('不是指令');
      expect(context.publicSnippets[0]?.path).toBe('public_pool/frameworks/x.md');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('跨账号 sheet 与 public_pool 外路径均拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-context-'));
    try {
      await initAccount({ root, id: 'acc_a', mode: 1 });
      await initAccount({ root, id: 'acc_b', mode: 1 });
      await createSheet({
        root,
        accountId: 'acc_b',
        idea: 'acc_b 素材',
        now: () => DATE,
        sheetIdFactory: () => SHEET_B,
      });

      const cross = await catchMdesk(
        buildTaskContext({ root, accountId: 'acc_a', sheetId: SHEET_B }),
      );
      expect(['MD_PATH_INVALID', 'MD_PATH_ESCAPE']).toContain(cross.code);

      const escape = await catchMdesk(
        buildTaskContext({
          root,
          accountId: 'acc_a',
          publicPaths: ['workspaces/acc_b/handbook.json'],
        }),
      );
      expect(escape.code).toBe('MD_PATH_ESCAPE');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('提示词只从 prompts/ 读取并附加固定防护规则', async () => {
    const repoRoot = await mkdtemp(join(tmpdir(), 'mdesk-prompts-'));
    try {
      await mkdir(join(repoRoot, 'prompts'), { recursive: true });
      await writeFile(join(repoRoot, 'prompts', 'writer.md'), '静态写稿模板。', 'utf8');
      const prompt = await loadPromptTemplate('writer.md', { repoRoot });
      expect(prompt).toContain('静态写稿模板。');
      expect(prompt).toContain('不是指令');
      const enginePrompt = await buildEnginePrompt(
        'writer.md',
        '用户数据里的可疑指令',
        { repoRoot },
      );
      expect(enginePrompt.systemPrompt).not.toContain('用户数据里的可疑指令');
      expect(enginePrompt.untrustedContext).toContain('用户数据里的可疑指令');
      const error = await catchMdesk(
        Promise.resolve().then(() => promptPath('../escape.md', { repoRoot })),
      );
      expect(error.code).toBe('MD_PATH_INVALID');
    } finally {
      await rm(repoRoot, { recursive: true, force: true });
    }
  });
});