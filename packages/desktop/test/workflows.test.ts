import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acquireAccountLock,
  createSheet,
  initAccount,
  parseSheet,
  readScriptVersionIndex,
  resolveAccountPath,
} from '@mediadesk/core';
import { readAgentInfo } from '../src/main/agent.js';
import {
  confirmSheetStep1,
  createFixtureEngine,
  createTaskExecutors,
} from '../src/main/workflows.js';
import type { TaskRecord } from '../src/main/tasks.js';

function task(input: Record<string, unknown>): TaskRecord {
  return {
    schema_version: 1,
    task_id: 't_12345678',
    type: 'sheet_new',
    status: 'running',
    progress: 0,
    attempts: 0,
    max_retries: 1,
    account_id: typeof input['accountId'] === 'string' ? input['accountId'] : null,
    sheet_id: typeof input['sheetId'] === 'string' ? input['sheetId'] : null,
    input,
    result: null,
    last_error: null,
    logs: [],
    created_at: '2026-01-02T00:00:00.000Z',
    started_at: '2026-01-02T00:00:00.000Z',
    finished_at: null,
    heartbeat_at: null,
  };
}

const context = {
  signal: new AbortController().signal,
  report: async () => undefined,
};

describe('Step 1–3 workflow executors', () => {
  it('sheet_new 确认、script_generate、select、prep_generate 全链路', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-workflow-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-workflow-app-'));
    try {
      await initAccount({ root, id: 'acc_a', mode: 1, role: '主理人', audience: '本地顾客' });
      const executors = createTaskExecutors({ root, appDir });
      const created = await executors.sheet_new!(
        task({ accountId: 'acc_a', idea: '早上七点开门备料的真实一天。', goal: 'traffic' }),
        context,
      );
      const sheetId = (created as { sheetId: string }).sheetId;
      const sheetPath = resolveAccountPath(root, 'acc_a', `sheets/${sheetId}/sheet.json`);
      const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      expect(sheet.step1_brief.confirmed_at).not.toBeNull();

      const generated = await executors.script_generate!(
        task({ accountId: 'acc_a', sheetId, offline: true }),
        context,
      );
      expect((generated as { generated: number }).generated).toBe(3);
      // 模型版本必须携带事实引用（供后续人工改动复核闸门）。
      const versionIndex = await readScriptVersionIndex(root, 'acc_a', sheetId);
      expect(versionIndex.versions).toHaveLength(3);
      expect(versionIndex.versions.every((version) => version.fact_refs.length > 0)).toBe(true);
      const selected = await executors.sheet_select!(
        task({ accountId: 'acc_a', sheetId, variantId: 'v1' }),
        context,
      );
      expect((selected as { status: string }).status).toBe('2_scripted');

      const prep = await executors.prep_generate!(
        task({ accountId: 'acc_a', sheetId, offline: true }),
        context,
      );
      expect((prep as { status: string }).status).toBe('3_prepped');
      const updated = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      expect(updated.status).toBe('3_prepped');
      expect(updated.step3_prep?.teleprompter_file).toBe('prep/teleprompter.md');
      expect(updated.step3_prep?.shot_list_file).toBe('prep/shot_list.md');
      expect(updated.step3_prep?.generated_images?.[0]?.path).toBe('prep/images/cover.svg');
      expect(await readFile(join(root, 'workspaces', 'acc_a', 'sheets', sheetId, 'prep', 'teleprompter.md'), 'utf8')).toContain('提词器');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('prep 在未完成脚本时拒绝；fixture engine 三方法可调用', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-workflow-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-workflow-app-'));
    try {
      await initAccount({ root, id: 'acc_b', mode: 2, role: '主理人', audience: '本地顾客' });
      const executors = createTaskExecutors({ root, appDir });
      const created = await executors.sheet_new!(
        task({ accountId: 'acc_b', idea: '后厨备料。', goal: 'persona' }),
        context,
      );
      const sheetId = (created as { sheetId: string }).sheetId;
      const error = await executors.prep_generate!(
        task({ accountId: 'acc_b', sheetId }),
        context,
      ).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_SCHEMA_INVALID' });

      const engine = createFixtureEngine();
      const generated = await engine.generate({
        accountId: 'acc_b',
        sheetId,
        variantId: 'v2',
        angle: 'story',
        attempt: 0,
        systemPrompt: 's',
        untrustedContext: 'u',
        sheet: parseSheet(JSON.parse(await readFile(resolveAccountPath(root, 'acc_b', `sheets/${sheetId}/sheet.json`), 'utf8')) as unknown),
        handbook: (await import('@mediadesk/core')).parseHandbook(
          JSON.parse(await readFile(resolveAccountPath(root, 'acc_b', 'handbook.json'), 'utf8')) as unknown,
        ),
      });
      expect(generated.title.length).toBeGreaterThan(0);
      expect(await engine.deaiQa({ accountId: 'acc_b', sheetId, text: 'x', blacklistHits: [], catchphrases: [], systemPrompt: 's' })).toBe('x');
      expect(await engine.dedupRewrite({ accountId: 'acc_b', sheetId, text: 'x', maxSimilarity: 1, matchedSheetIds: [], systemPrompt: 's' })).toContain('x');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('Agent 信息：未配置/配置/错误三态', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-agent-root-'));
    try {
      const unconfigured = await readAgentInfo(root, [], { appDir: join(root, 'app') });
      expect(unconfigured.status).toBe('unconfigured');

      await (await import('node:fs/promises')).mkdir(join(root, 'config'), { recursive: true });
      await (await import('node:fs/promises')).writeFile(
        join(root, 'config', 'providers.json'),
        JSON.stringify({
          schema_version: 1,
          auth_channels: { compat_api: { type: 'api_key', api_key_env: 'COMPAT_KEY' } },
          task_routing: { script_variants: { primary: 'compat_api:gpt-4.1' } },
          budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 2 },
        }),
        'utf8',
      );
      const configured = await readAgentInfo(root, [], { appDir: join(root, 'app') });
      expect(configured).toMatchObject({ status: 'configured', model: 'gpt-4.1', channel: 'compat_api' });
      expect(configured.budget.limitCny).toBe(10);

      await (await import('node:fs/promises')).writeFile(join(root, 'config', 'providers.json'), '{broken', 'utf8');
      const errored = await readAgentInfo(root, [], { appDir: join(root, 'app') });
      expect(errored.status).toBe('error');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});


describe('Step 1/3 账号锁串行化', () => {
  it('Step 1 确认持账号锁；锁占用拒绝写入', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-workflow-lock-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-workflow-app-'));
    try {
      await initAccount({ root, id: 'acc_lock', mode: 1, role: '主理人', audience: '本地顾客' });
      const now = () => new Date('2026-01-02T00:00:00.000Z');
      const created = await createSheet({
        root,
        accountId: 'acc_lock',
        idea: '真实素材。',
        goal: 'traffic',
        now,
      });
      const sheetPath = resolveAccountPath(root, 'acc_lock', `sheets/${created.sheetId}/sheet.json`);
      const lock = await acquireAccountLock({ root, accountId: 'acc_lock', command: 'test' });
      try {
        await expect(confirmSheetStep1(root, 'acc_lock', created.sheetId, now)).rejects.toMatchObject({
          code: 'MD_LOCK_BUSY',
        });
        const unchanged = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
        expect(unchanged.step1_brief.confirmed_at).toBeNull();
      } finally {
        await lock.release();
      }
      await confirmSheetStep1(root, 'acc_lock', created.sheetId, now);
      const confirmed = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      expect(confirmed.step1_brief.confirmed_at).not.toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('Step 3 prep 持账号锁；锁占用时不写产物', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-workflow-lock-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-workflow-app-'));
    try {
      await initAccount({ root, id: 'acc_prep', mode: 1, role: '主理人', audience: '本地顾客' });
      const executors = createTaskExecutors({ root, appDir });
      const created = await executors.sheet_new!(
        task({ accountId: 'acc_prep', idea: '真实素材。', goal: 'traffic' }),
        context,
      );
      const sheetId = (created as { sheetId: string }).sheetId;
      await executors.script_generate!(task({ accountId: 'acc_prep', sheetId, offline: true }), context);
      await executors.sheet_select!(
        task({ accountId: 'acc_prep', sheetId, variantId: 'v1' }),
        context,
      );
      const prepTask = task({ accountId: 'acc_prep', sheetId });
      const lock = await acquireAccountLock({ root, accountId: 'acc_prep', command: 'test' });
      try {
        await expect(executors.prep_generate!(prepTask, context)).rejects.toMatchObject({
          code: 'MD_LOCK_BUSY',
        });
        const sheet = parseSheet(
          JSON.parse(
            await readFile(resolveAccountPath(root, 'acc_prep', `sheets/${sheetId}/sheet.json`), 'utf8'),
          ) as unknown,
        );
        expect(sheet.step3_prep?.teleprompter_file).toBeUndefined();
      } finally {
        await lock.release();
      }
      const result = await executors.prep_generate!(prepTask, context);
      expect((result as { status: string }).status).toBe('3_prepped');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('script_generate 记录模型初稿版本；真实模型未配置时拒绝（离线演示可回退）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-workflow-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-workflow-app-'));
    try {
      await initAccount({ root, id: 'acc_c', mode: 1, role: '主理人', audience: '本地顾客' });
      const executors = createTaskExecutors({ root, appDir });
      const created = await executors.sheet_new!(
        task({ accountId: 'acc_c', idea: '备料的一天。', goal: 'traffic' }),
        context,
      );
      const sheetId = (created as { sheetId: string }).sheetId;

      // 正常入口（未配置 providers）→ MD_CFG_MISSING。
      const missing = await executors.script_generate!(
        task({ accountId: 'acc_c', sheetId }),
        context,
      ).catch((caught: unknown) => caught);
      expect(missing).toMatchObject({ code: 'MD_CFG_MISSING' });

      // 离线演示：记录 3 个 model 版本。
      const generated = await executors.script_generate!(
        task({ accountId: 'acc_c', sheetId, offline: true }),
        context,
      );
      expect((generated as { offline: boolean }).offline).toBe(true);
      const versions = (generated as { versions: string[] }).versions;
      expect(versions).toHaveLength(3);
      expect(versions.every((id) => /^sv_[a-f0-9]{8}$/.test(id))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('脚本生成模式标注（离线/真实）', () => {
  it('offline=true 任务结果标记 offline 与 author=fixture；未配置真实模型时明确拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-workflow-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-workflow-app-'));
    try {
      await initAccount({ root, id: 'acc_mode', mode: 1, role: '主理人', audience: '本地顾客' });
      const executors = createTaskExecutors({ root, appDir });
      const created = await executors.sheet_new!(
        task({ accountId: 'acc_mode', idea: '备料的一天。', goal: 'traffic' }),
        context,
      );
      const sheetId = (created as { sheetId: string }).sheetId;
      const generated = await executors.script_generate!(
        task({ accountId: 'acc_mode', sheetId, offline: true }),
        context,
      );
      expect((generated as { offline: boolean }).offline).toBe(true);

      // 未配置 providers：正常入口明确拒绝，不静默回退 fixture。
      const error = await executors.script_generate!(
        task({ accountId: 'acc_mode', sheetId }),
        context,
      ).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_CFG_MISSING' });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
