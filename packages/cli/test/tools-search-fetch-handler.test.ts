import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@mediadesk/core';
import type { CommandContext } from '../src/define.js';
import { command as searchCommand } from '../src/commands/tools-search.command.js';
import { command as fetchCommand } from '../src/commands/tools-fetch.command.js';

async function invoke(
  definition: typeof searchCommand,
  args: string[],
  ctx: CommandContext,
): Promise<unknown> {
  const leaf = new Command(definition.path.at(-1));
  leaf.exitOverride();
  definition.configure?.(leaf);
  let result: unknown;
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

async function seed(root: string, search: boolean, fetch: boolean): Promise<void> {
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(
    join(root, 'config', 'providers.json'),
    JSON.stringify({
      schema_version: 3,
      auth_channels: {
        compat_api: { type: 'api_key', base_url: '${OPENAI_COMPAT_BASE_URL}', api_key_env: 'OPENAI_COMPAT_API_KEY' },
      },
      task_routing: { deconstruct_and_writer: { primary: 'compat_api:your-text-model' } },
      budget_guard: { daily_api_limit_cny: 50, max_images_per_sheet: 4 },
      deepseek_tools: {
        enabled: true,
        base_url: 'https://api.deepseek.com',
        api_key_env: 'DEEPSEEK_API_KEY',
        search: { enabled: search },
        fetch: { enabled: fetch },
      },
    }),
    'utf8',
  );
}

describe('tools search/fetch handler（进程内分支）', () => {
  it('缺 providers → MD_CFG_MISSING（search/fetch）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-search-inproc-'));
    try {
      const ctx = context(root, { DEEPSEEK_API_KEY: 'sk-test' });
      await expect(invoke(searchCommand, ['--query', 'x'], ctx)).rejects.toMatchObject({ code: 'MD_CFG_MISSING' });
      await expect(invoke(fetchCommand, ['--url', 'https://example.com'], ctx)).rejects.toMatchObject({
        code: 'MD_CFG_MISSING',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('未启用 → MD_DS_TOOLS_DISABLED；非法 max-chars / count 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-search-inproc-'));
    try {
      await seed(root, false, false);
      const ctx = context(root, { DEEPSEEK_API_KEY: 'sk-test' });
      await expect(invoke(searchCommand, ['--query', 'x'], ctx)).rejects.toMatchObject({
        code: 'MD_DS_TOOLS_DISABLED',
      });
      await expect(invoke(fetchCommand, ['--url', 'https://example.com'], ctx)).rejects.toMatchObject({
        code: 'MD_DS_TOOLS_DISABLED',
      });

      await seed(root, true, true);
      await expect(
        invoke(fetchCommand, ['--url', 'https://example.com', '--max-chars', '0'], ctx),
      ).rejects.toMatchObject({ code: 'MD_USAGE' });
      // 非法 count 在进入网络前被 searchWeb 拒绝。
      await expect(invoke(searchCommand, ['--query', 'x', '--count', '999'], ctx)).rejects.toMatchObject({
        code: 'MD_DS_TOOLS_FAILED',
      });
      // SSRF：内网 URL 在发请求前拒绝。
      await expect(
        invoke(fetchCommand, ['--url', 'https://10.0.0.1/a'], ctx),
      ).rejects.toMatchObject({ code: 'MD_DS_TOOLS_FAILED' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
