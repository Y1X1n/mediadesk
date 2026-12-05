import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@mediadesk/core';
import type { CommandContext, CommandDefinition, CommandResult } from '../src/define.js';
import { command as fetchCommand } from '../src/commands/materials-fetch.command.js';
import { command as importCommand } from '../src/commands/materials-import.command.js';
import { command as listCommand } from '../src/commands/materials-list.command.js';

const EXAMPLE = fileURLToPath(
  new URL('../../../config/materials_sources.example.json', import.meta.url),
);

async function invoke(
  definition: CommandDefinition,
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

function context(root: string, env: NodeJS.ProcessEnv): CommandContext {
  return {
    root,
    rootSource: 'flag',
    json: true,
    verbose: false,
    color: false,
    command: 'materials',
    env,
    logger: createLogger({ sink: () => undefined }),
  };
}

describe('materials command handlers（进程内覆盖）', () => {
  it('fetch/import/list 主路径与参数拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-materials-cmd-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-materials-cmd-app-'));
    const previousHome = process.env['USERPROFILE'];
    const previousPosixHome = process.env['HOME'];
    process.env['USERPROFILE'] = appDir;
    process.env['HOME'] = appDir;
    try {
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(root, 'config', 'materials_sources.json'), await readFile(EXAMPLE, 'utf8'), 'utf8');
      const fixture = join(root, 'config', 'public_api_fixture.json');
      await writeFile(
        fixture,
        JSON.stringify({
          items: [
            {
              canonical_url: 'https://example.com/a',
              title: '覆盖热点',
              summary: '覆盖摘要',
              tags: ['覆盖'],
              content_hash: 'c'.repeat(64),
            },
          ],
        }),
        'utf8',
      );
      const env = { ...process.env, MEDIADESK_OFFLINE: '1' };
      const ctx = context(root, env);
      const fetched = await invoke(
        fetchCommand,
        [
          '--source',
          'public_api_fixture',
          '--keyword',
          '覆盖',
          '--limit',
          '10',
          '--config',
          join(root, 'config', 'materials_sources.json'),
          '--fixture',
          fixture,
        ],
        ctx,
      );
      expect(fetched?.data).toMatchObject({ fetched: 1 });

      const imported = await invoke(
        importCommand,
        [
          '--url',
          'https://example.com/user-inproc',
          '--title',
          '内联导入',
          '--summary',
          '内联导入摘要',
          '--license',
          'user_owned',
        ],
        ctx,
      );
      expect(imported?.data).toMatchObject({ imported: 1 });

      const exportFile = join(root, 'user-export.json');
      await writeFile(
        exportFile,
        JSON.stringify({
          items: [
            {
              canonical_url: 'https://example.com/user-file',
              title: '文件导入',
              summary: 'JSON 文件导入摘要',
              license: 'user_authorized',
              authorization: {
                type: 'user_authorized',
                evidence_path: 'public_pool/materials/evidence/file.txt',
                confirmed_at: '2026-01-02T03:04:05.000Z',
              },
            },
          ],
        }),
        'utf8',
      );
      const importedFile = await invoke(importCommand, ['--file', exportFile], ctx);
      expect(importedFile?.data).toMatchObject({ imported: 1 });

      const listed = await invoke(listCommand, ['--license', 'public_domain'], ctx);
      expect(listed?.data).toMatchObject({ count: 1 });

      await expect(
        invoke(fetchCommand, ['--source', 'public_api_fixture'], ctx),
      ).rejects.toMatchObject({ code: 'MD_SCHEMA_INVALID' });
      await expect(
        invoke(importCommand, ['--file', 'missing.json', '--url', 'https://example.com/x'], ctx),
      ).rejects.toMatchObject({ code: 'MD_SCHEMA_INVALID' });
      await expect(invoke(importCommand, [], ctx)).rejects.toMatchObject({
        code: 'MD_SCHEMA_INVALID',
      });
      await expect(
        invoke(listCommand, ['--license', 'bogus'], ctx),
      ).rejects.toMatchObject({ code: 'MD_SCHEMA_INVALID' });
    } finally {
      if (previousHome === undefined) {
        delete process.env['USERPROFILE'];
      } else {
        process.env['USERPROFILE'] = previousHome;
      }
      if (previousPosixHome === undefined) {
        delete process.env['HOME'];
      } else {
        process.env['HOME'] = previousPosixHome;
      }
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});