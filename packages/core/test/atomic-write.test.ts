import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { atomicWriteFile, atomicWriteJson } from '../src/fs/atomic-write.js';

async function makeDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-atomic-'));
}

describe('原子写', () => {
  it('写入 JSON 新文件并保持无临时文件', async () => {
    const dir = await makeDir();
    try {
      const file = join(dir, 'data.json');
      await atomicWriteJson(file, { hello: '世界', list: [1, 2] });
      const text = await readFile(file, 'utf8');
      expect(text).toBe('{"hello":"世界","list":[1,2]}\n');
      const leftovers = (await readdir(dir)).filter((name) => name.endsWith('.tmp'));
      expect(leftovers).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('覆盖已有文件', async () => {
    const dir = await makeDir();
    try {
      const file = join(dir, 'data.json');
      await writeFile(file, 'old', 'utf8');
      await atomicWriteFile(file, 'new');
      expect(await readFile(file, 'utf8')).toBe('new');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('目标为目录时失败，退出 6，且清理临时文件', async () => {
    const dir = await makeDir();
    try {
      const target = join(dir, 'as-dir');
      await mkdir(target);
      await expect(atomicWriteJson(target, { a: 1 })).rejects.toMatchObject({
        code: 'MD_IO_ATOMIC',
        exitCode: 6,
      });
      const leftovers = (await readdir(dir)).filter(
        (name) => name.startsWith(`.${basename(target)}`) && name.endsWith('.tmp'),
      );
      expect(leftovers).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('并发写同一文件不损坏 JSON', async () => {
    const dir = await makeDir();
    try {
      const file = join(dir, 'race.json');
      await Promise.all([
        atomicWriteJson(file, { value: 'left', n: 1 }),
        atomicWriteJson(file, { value: 'right', n: 2 }),
      ]);
      const parsed = JSON.parse(await readFile(file, 'utf8')) as { value: string };
      expect(['left', 'right']).toContain(parsed.value);
      const leftovers = (await readdir(dir)).filter((name) => name.endsWith('.tmp'));
      expect(leftovers).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});