import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@mediadesk/core';
import type { CommandContext, CommandResult } from '../src/define.js';
import { command as versionCommand } from '../src/commands/script-version.command.js';

const ACCOUNT = 'acc_f06_inproc';
const SHEET = '20260504_000000_abcd';

async function invoke(args: string[], ctx: CommandContext): Promise<CommandResult | void> {
  const leaf = new Command('version');
  leaf.exitOverride();
  versionCommand.configure?.(leaf);
  let result: CommandResult | void;
  leaf.action(async () => {
    result = await versionCommand.run([], ctx);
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
    command: 'script version',
    env,
    logger: createLogger({ sink: () => undefined }),
  };
}

async function seed(root: string): Promise<void> {
  const accountDir = join(root, 'workspaces', ACCOUNT);
  await mkdir(join(accountDir, 'sheets', SHEET), { recursive: true });
  await writeFile(
    join(accountDir, 'sheets', SHEET, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      status: '1_brief',
      created_at: '2026-05-04T00:00:00.000Z',
      updated_at: '2026-05-04T00:00:00.000Z',
      step1_brief: { core_story: '素材', confirmed_at: '2026-05-04T00:00:00.000Z' },
    }),
    'utf8',
  );
}

describe('script version handler（进程内覆盖分支）', () => {
  it('非法 facts/expected-revision/不可读文件/空正文拒绝；human 摘要', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-inproc-'));
    try {
      await seed(root);
      const ctx = context(root);
      const md = join(root, 'm.md');
      await writeFile(md, '正文', 'utf8');
      const badFacts = join(root, 'bad-facts.json');
      await writeFile(badFacts, JSON.stringify({ not: 'array' }), 'utf8');
      const emptyMd = join(root, 'empty.md');
      await writeFile(emptyMd, '   ', 'utf8');

      await expect(
        invoke(
          ['--account', ACCOUNT, '--sheet', SHEET, '--record', '--origin', 'model', '--file', md, '--facts', badFacts],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'MD_SCRIPT_VERSION_INVALID' });

      await expect(
        invoke(
          ['--account', ACCOUNT, '--sheet', SHEET, '--record', '--origin', 'model', '--file', md, '--expected-revision', 'x'],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'MD_SCRIPT_VERSION_INVALID' });

      await expect(
        invoke(
          ['--account', ACCOUNT, '--sheet', SHEET, '--record', '--origin', 'model', '--file', join(root, 'nope.md')],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'MD_SCRIPT_VERSION_INVALID' });

      await expect(
        invoke(
          ['--account', ACCOUNT, '--sheet', SHEET, '--record', '--origin', 'model', '--file', emptyMd],
          ctx,
        ),
      ).rejects.toMatchObject({ code: 'MD_SCRIPT_VERSION_INVALID' });

      const recorded = await invoke(
        ['--account', ACCOUNT, '--sheet', SHEET, '--record', '--origin', 'human', '--file', md, '--author', 'editor'],
        ctx,
      );
      expect((recorded as CommandResult).human).toContain('已记录版本');

      const listed = await invoke(['--account', ACCOUNT, '--sheet', SHEET, '--list'], ctx);
      expect((listed as CommandResult).human).toContain('[human]');

      const teleprompter = await invoke(
        ['--account', ACCOUNT, '--sheet', SHEET, '--teleprompter', (recorded as { data: { version: { version_id: string } } }).data.version.version_id],
        ctx,
      );
      expect((teleprompter as CommandResult).human).toContain('正文');

      // 空版本列表的 human 提示（新账号无版本）。
      const empty = await invoke(['--account', 'acc_empty', '--sheet', SHEET], ctx);
      expect((empty as CommandResult).human).toContain('暂无脚本版本');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
