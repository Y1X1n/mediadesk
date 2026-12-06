import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@mediadesk/core';
import type { CommandContext, CommandResult } from '../src/define.js';
import { command as ttsCommand } from '../src/commands/tools-tts.command.js';
import { command as ocrCommand } from '../src/commands/tools-ocr.command.js';

const ACCOUNT = 'acc_tools_inproc';
const SHEET = '20261208_000000_abcd';

async function invoke(
  definition: typeof ttsCommand,
  args: string[],
  ctx: CommandContext,
): Promise<CommandResult | void> {
  const leaf = new Command(definition.path.at(-1));
  leaf.exitOverride();
  definition.configure?.(leaf);
  let result: CommandResult | void;
  leaf.action(async () => {
    result = await definition.run([], ctx);
  });
  await leaf.parseAsync(args, { from: 'user' });
  return result;
}

function context(root: string, env: NodeJS.ProcessEnv = {}): CommandContext {
  return {
    root,
    rootSource: 'flag',
    json: true,
    verbose: false,
    color: false,
    command: 'tools',
    env,
    logger: createLogger({ sink: () => undefined }),
  };
}

async function seed(root: string, tts: boolean, ocr: boolean): Promise<void> {
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(
    join(root, 'config', 'providers.json'),
    JSON.stringify({
      schema_version: 3,
      auth_channels: {
        compat_api: { type: 'api_key', base_url: '${OPENAI_COMPAT_BASE_URL}', api_key_env: 'OPENAI_COMPAT_API_KEY' },
      },
      task_routing: { deconstruct_and_writer: { primary: 'compat_api:your-text-model' } },
      budget_guard: { daily_api_limit_cny: 50, max_images_per_sheet: 4, daily_tts_chars: 0 },
      deepseek_tools: {
        enabled: true,
        base_url: 'https://api.deepseek.com',
        api_key_env: 'DEEPSEEK_API_KEY',
        tts: { enabled: tts },
        ocr: { enabled: ocr },
      },
    }),
    'utf8',
  );
}

describe('tools tts/ocr handler（进程内分支）', () => {
  it('tts：缺 text/file 用法错误；未启用禁用；预算 0 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-tools-inproc-'));
    try {
      await seed(root, false, false);
      const ctx = context(root, { DEEPSEEK_API_KEY: 'sk-test' });
      await expect(
        invoke(ttsCommand, ['--account', ACCOUNT, '--sheet', SHEET], ctx),
      ).rejects.toMatchObject({ code: 'MD_USAGE' });
      await expect(
        invoke(ttsCommand, ['--account', ACCOUNT, '--sheet', SHEET, '--text', '你好', '--consent'], ctx),
      ).rejects.toMatchObject({ code: 'MD_DS_TOOLS_DISABLED' });

      await seed(root, true, false);
      const budget = await invoke(
        ttsCommand,
        ['--account', ACCOUNT, '--sheet', SHEET, '--text', '你好', '--consent'],
        ctx,
      ).catch((caught: unknown) => caught);
      expect(budget).toMatchObject({ code: 'MD_DS_TOOLS_BUDGET' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('ocr：未启用禁用；不支持类型拒绝；非法 purpose 用法错误', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-tools-inproc-'));
    try {
      await seed(root, false, false);
      const ctx = context(root, { DEEPSEEK_API_KEY: 'sk-test' });
      const img = join(root, 'a.png');
      await writeFile(img, Buffer.from([1]), 'utf8');
      await expect(
        invoke(ocrCommand, ['--file', img, '--consent'], ctx),
      ).rejects.toMatchObject({ code: 'MD_DS_TOOLS_DISABLED' });

      await seed(root, false, true);
      const txt = join(root, 'a.txt');
      await writeFile(txt, 'x', 'utf8');
      const unsupported = await invoke(ocrCommand, ['--file', txt, '--consent'], ctx).catch(
        (caught: unknown) => caught,
      );
      expect((unsupported as { message?: string }).message).toContain('不支持');

      await expect(
        invoke(ocrCommand, ['--file', img, '--purpose', 'bogus', '--consent'], ctx),
      ).rejects.toMatchObject({ code: 'MD_USAGE' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('缺 providers.json → MD_CFG_MISSING', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-tools-inproc-'));
    try {
      const ctx = context(root, { DEEPSEEK_API_KEY: 'sk-test' });
      await expect(
        invoke(ttsCommand, ['--account', ACCOUNT, '--sheet', SHEET, '--text', '你好', '--consent'], ctx),
      ).rejects.toMatchObject({ code: 'MD_CFG_MISSING' });
      const img = join(root, 'a.png');
      await writeFile(img, Buffer.from([1]), 'utf8');
      await expect(invoke(ocrCommand, ['--file', img, '--consent'], ctx)).rejects.toMatchObject({
        code: 'MD_CFG_MISSING',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
