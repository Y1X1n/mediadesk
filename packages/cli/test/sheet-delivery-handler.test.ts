import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, initAccount, parseSheet } from '@mediadesk/core';
import type { CommandContext, CommandResult } from '../src/define.js';
import { command as deliveryCommand } from '../src/commands/sheet-delivery.command.js';

const ACCOUNT = 'acc_delivery_cli';
const SHEET = '20260310_120000_f07b';

async function invoke(args: string[], ctx: CommandContext): Promise<CommandResult | void> {
  const leaf = new Command('delivery');
  leaf.exitOverride();
  deliveryCommand.configure?.(leaf);
  let result: CommandResult | void;
  leaf.action(async () => {
    result = await deliveryCommand.run([], ctx);
  });
  await leaf.parseAsync(args, { from: 'user' });
  return result;
}

function context(root: string): CommandContext {
  return {
    root,
    rootSource: 'flag',
    json: true,
    verbose: false,
    color: false,
    command: 'sheet delivery',
    env: {},
    logger: createLogger({ sink: () => undefined }),
  };
}

async function seed(root: string): Promise<void> {
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '交付账号', role: '店主', audience: '顾客' });
  const dir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'script_final.md'), '# 定稿\n', 'utf8');
  await writeFile(
    join(dir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: SHEET,
        account_id: ACCOUNT,
        status: '2_scripted',
        created_at: '2026-03-10T00:00:00.000Z',
        updated_at: '2026-03-10T00:00:00.000Z',
        step1_brief: { core_story: '历史素材' },
        step2_script: { selected_final: 'script_final.md' },
      }),
    ),
    'utf8',
  );
}

describe('sheet delivery handler（F07，进程内）', () => {
  it('输出交付视图；无证据/旧单显式提示；缺参用法错误', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-delivery-cli-'));
    try {
      await seed(root);
      const ctx = context(root);
      const result = (await invoke(
        ['--account', ACCOUNT, '--sheet', SHEET],
        ctx,
      )) as { data: { files: { final_script: { exists: boolean } }; facts: unknown[]; notes: string[] }; human: string };
      expect(result.data.files.final_script.exists).toBe(true);
      expect(result.data.facts).toEqual([]);
      expect(result.data.notes.join(' ')).toContain('无证据链接');
      expect(result.human).toContain('事实定位：无证据链接');

      await expect(invoke([], ctx)).rejects.toBeInstanceOf(Error);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
