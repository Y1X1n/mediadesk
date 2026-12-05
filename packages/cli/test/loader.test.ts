import { describe, expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCommands } from '../src/loader.js';

async function makeTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-loader-'));
}

describe('loader / 命令自动发现', () => {
  it('发现夹具命令，且排除 test 与下划线文件', async () => {
    const dir = await makeTempDir();
    await writeFile(
      join(dir, 'fixture.command.js'),
      `export const command = { path: ['fixture', 'ping'], summary: 'fixture', run: async () => ({}) };\n`,
    );
    await writeFile(
      join(dir, 'ignored.command.test.js'),
      `export const command = { path: ['ignored'], summary: 'x', run: async () => ({}) };\n`,
    );
    await writeFile(
      join(dir, '_ignored.command.js'),
      `export const command = { path: ['ignored2'], summary: 'x', run: async () => ({}) };\n`,
    );
    try {
      const definitions = await loadCommands({ dir });
      expect(definitions.map((def) => def.path.join(' '))).toEqual(['fixture ping']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('重复叶子路径在装载时报错（退出码 6）', async () => {
    const dir = await makeTempDir();
    const body = `export const command = { path: ['dup'], summary: 'dup', run: async () => ({}) };\n`;
    await writeFile(join(dir, 'a.command.js'), body);
    await writeFile(join(dir, 'b.command.js'), body);
    try {
      await expect(loadCommands({ dir })).rejects.toMatchObject({
        code: 'MD_COMMAND_DUPLICATE',
        exitCode: 6,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});