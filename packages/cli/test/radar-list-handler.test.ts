import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, createLogger } from '@mediadesk/core';
import type { CommandContext, CommandResult } from '../src/define.js';
import { command as listCommand } from '../src/commands/radar-list.command.js';

const ACCOUNT = 'acc_radar_list_inproc';

function context(root: string): CommandContext {
  return {
    root,
    rootSource: 'flag',
    json: true,
    verbose: false,
    color: false,
    command: 'radar list',
    env: { MEDIADESK_OFFLINE: '1' },
    logger: createLogger({ sink: () => undefined }),
  };
}

async function invoke(args: string[], ctx: CommandContext): Promise<CommandResult | void> {
  const leaf = new Command('list');
  leaf.exitOverride();
  listCommand.configure?.(leaf);
  let result: CommandResult | void;
  leaf.action(async () => {
    result = await listCommand.run([], ctx);
  });
  await leaf.parseAsync(args, { from: 'user' });
  return result;
}

const HEADER =
  'source,source_item_id,canonical_url,author,title,published_at,observed_at,followers,likes,saves,plays,license,usage_scope';

async function seed(root: string): Promise<void> {
  const { importReferences, SUPPORTED_REFERENCE_SOURCES } = await import('@mediadesk/radar');
  const rows = [
    HEADER,
    'user_import,known,https://example.com/known,小王,低粉作品,2026-01-01T00:00:00.000Z,2026-01-02T00:00:00.000Z,800,80,30,5000,user_authorized,internal_reference',
    'user_import,unknown,https://example.com/unknown,小王,粉丝未知作品,2026-01-01T00:00:00.000Z,2026-01-02T00:00:00.000Z,,50,30,5000,user_authorized,internal_reference',
    'user_import,big,https://example.com/big,小王,大号作品,2026-01-01T00:00:00.000Z,2026-01-02T00:00:00.000Z,50000,500,30,5000,user_authorized,internal_reference',
  ].join('\n');
  await importReferences({ root, content: rows, accountId: ACCOUNT, allowedSources: SUPPORTED_REFERENCE_SOURCES });
}

describe('radar list handler（进程内覆盖分支）', () => {
  it('全量/低粉/最低点赞/limit 组合与排除原因', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-inproc-'));
    try {
      await seed(root);
      const ctx = context(root);

      const all = (await invoke(['--account', ACCOUNT], ctx)) as CommandResult;
      const allData = all.data as { total: number; included: number; excluded: unknown[] };
      expect(allData.total).toBe(3);
      expect(allData.included).toBe(3);
      expect(allData.excluded).toEqual([]);
      expect(all.human).toContain('粉丝未知');

      const low = (await invoke(['--account', ACCOUNT, '--low-fan'], ctx)) as CommandResult;
      const lowData = low.data as { included: number; excluded: Array<{ fansUnknown: boolean; excludedReason: string | null }> };
      expect(lowData.included).toBe(1);
      expect(lowData.excluded.find((entry) => entry.fansUnknown)?.excludedReason).toBe('fans_unknown');

      const minLikes = (await invoke(['--account', ACCOUNT, '--min-likes', '100', '--limit', '1'], ctx)) as CommandResult;
      const mlData = minLikes.data as { returned: number; items: Array<{ title: string }>; excluded: Array<{ excludedReason: string | null }> };
      expect(mlData.items.map((item) => item.title)).toEqual(['大号作品']);
      expect(mlData.returned).toBe(1);
      expect(mlData.excluded.filter((entry) => entry.excludedReason === 'likes_below_min')).toHaveLength(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法参数分支：缺 account / 非法 min-likes / 非法 limit', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-inproc-'));
    try {
      await seed(root);
      const ctx = context(root);
      const expectCode = async (args: string[], code: string): Promise<void> => {
        const error = await invoke(args, ctx).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(MdeskError);
        expect((error as MdeskError).code).toBe(code);
      };
      await expectCode(['--account', ACCOUNT, '--min-likes', '-1'], 'MD_USAGE');
      await expectCode(['--account', ACCOUNT, '--limit', 'x'], 'MD_USAGE');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
