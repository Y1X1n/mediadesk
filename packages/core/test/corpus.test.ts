import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { MdeskError } from '../src/errors.js';
import { resolveAccountPath } from '../src/fs/path-guard.js';
import { acquireAccountLock } from '../src/fs/lock.js';
import { parseCorpusMeta } from '../src/schema/corpus.js';
import { initAccount } from '../src/services/account.js';
import { addCorpus, MAX_CORPUS_BYTES } from '../src/services/corpus.js';

const ACCOUNT = 'acc_corpus';
const FIXED_NOW = () => new Date('2026-01-01T00:00:00.000Z');

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-corpus-'));
}

async function setupAccount(): Promise<string> {
  const root = await tempRoot();
  await initAccount({ root, id: ACCOUNT, mode: 1 });
  return root;
}

async function catchMdeskAsync(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

async function corpusPaths(root: string, id: string) {
  return {
    txt: join(root, 'workspaces', ACCOUNT, 'corpus', `${id}.txt`),
    meta: join(root, 'workspaces', ACCOUNT, 'corpus', `${id}.meta.json`),
  };
}

async function readMeta(root: string, id: string) {
  return JSON.parse(
    await readFile(join(root, 'workspaces', ACCOUNT, 'corpus', `${id}.meta.json`), 'utf8'),
  ) as Record<string, unknown>;
}

describe('corpus add：文本与元数据', () => {
  it('文本归一、哈希 ID、charCount、tags/source/title 与相对 meta', async () => {
    const root = await setupAccount();
    try {
      const text = '第一行：你好，世界。\r\n第二行 "引号"\r\n\r\n😀 结束\r';
      const normalized = '第一行：你好，世界。\n第二行 "引号"\n\n😀 结束\n';
      const result = await addCorpus({
        root,
        accountId: ACCOUNT,
        text,
        title: '测试语料',
        source: 'chat_log',
        tags: ['开场', '反转', '开场', '  '],
        now: FIXED_NOW,
      });
      expect(result).toEqual({
        corpusId: expect.stringMatching(/^c_[a-f0-9]{8}$/),
        duplicate: false,
        title: '测试语料',
        charCount: Array.from(normalized).length,
        textFile: `${result.corpusId}.txt`,
        warnings: [],
      });
      const sha = createHash('sha256').update(normalized, 'utf8').digest('hex');
      expect(result.corpusId).toBe(`c_${sha.slice(0, 8)}`);

      const paths = await corpusPaths(root, result.corpusId);
      expect(await readFile(paths.txt, 'utf8')).toBe(normalized);
      const meta = parseCorpusMeta(await readMeta(root, result.corpusId));
      expect(meta).toEqual({
        schema_version: 1,
        corpus_id: result.corpusId,
        account_id: ACCOUNT,
        added_at: '2026-01-01T00:00:00.000Z',
        source: 'chat_log',
        title: '测试语料',
        tags: ['开场', '反转'],
        sha256: sha,
        char_count: Array.from(normalized).length,
        text_file: `${result.corpusId}.txt`,
      });
      expect(JSON.stringify(meta)).not.toContain(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('文件输入：BOM/CRLF 归一、首行标题、original_filename=basename', async () => {
    const root = await setupAccount();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-corpus-input-'));
    try {
      const sourcePath = join(external, 'sample.txt');
      await writeFile(sourcePath, '\uFEFF\r\n\r\n第一行标题\r\n第二行 😀\r\n', 'utf8');
      const result = await addCorpus({ root, accountId: ACCOUNT, file: sourcePath, now: FIXED_NOW });
      expect(result.title).toBe('第一行标题');
      expect(result.charCount).toBe(Array.from('\n\n第一行标题\n第二行 😀\n').length);
      const paths = await corpusPaths(root, result.corpusId);
      expect(await readFile(paths.txt, 'utf8')).toBe('\n\n第一行标题\n第二行 😀\n');
      const meta = await readMeta(root, result.corpusId);
      expect(meta.original_filename).toBe('sample.txt');
      expect(meta.source).toBe('manual');
      expect(JSON.stringify(meta)).not.toContain(external);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });
});

describe('corpus add：去重与新 ID', () => {
  it('同账号同 hash 返回既有 ID、duplicate warning、不重写文件', async () => {
    const root = await setupAccount();
    try {
      const first = await addCorpus({ root, accountId: ACCOUNT, text: '同一段素材', title: '第一次' });
      const paths = await corpusPaths(root, first.corpusId);
      const txtBefore = await readFile(paths.txt);
      const metaBefore = await readFile(paths.meta);

      const second = await addCorpus({
        root,
        accountId: ACCOUNT,
        text: '同一段素材',
        title: '第二次',
        tags: ['不应写入'],
      });
      expect(second).toEqual({
        corpusId: first.corpusId,
        duplicate: true,
        title: '第一次',
        charCount: Array.from('同一段素材').length,
        textFile: `${first.corpusId}.txt`,
        warnings: ['duplicate'],
      });
      expect(await readFile(paths.txt)).toEqual(txtBefore);
      expect(await readFile(paths.meta)).toEqual(metaBefore);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('不同文本生成新 ID 与独立文件；跨账号不串写', async () => {
    const root = await tempRoot();
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1 });
      await initAccount({ root, id: 'acc_other', mode: 3 });
      const first = await addCorpus({ root, accountId: ACCOUNT, text: '素材 A' });
      const second = await addCorpus({ root, accountId: ACCOUNT, text: '素材 B' });
      expect(second.corpusId).not.toBe(first.corpusId);

      await addCorpus({ root, accountId: 'acc_other', text: '素材 A' });
      const otherCorpus = join(root, 'workspaces', 'acc_other', 'corpus');
      const selfCorpus = join(root, 'workspaces', ACCOUNT, 'corpus');
      expect(existsSync(join(otherCorpus, `${first.corpusId}.txt`))).toBe(true);
      expect(existsSync(join(otherCorpus, `${second.corpusId}.txt`))).toBe(false);
      expect(existsSync(join(selfCorpus, `${second.corpusId}.txt`))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('corpus add：标题、标签与输错', () => {
  it('标题缺省取首行/文件名；空标题回退；tags 仅显式', async () => {
    const root = await setupAccount();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-corpus-title-'));
    try {
      const textResult = await addCorpus({
        root,
        accountId: ACCOUNT,
        text: '  \n\n首行标题\n正文',
        title: '',
      });
      expect(textResult.title).toBe('首行标题');
      const noTags = await readMeta(root, textResult.corpusId);
      expect(noTags.tags).toEqual([]);

      const fileName = 'only-newlines.txt';
      const sourcePath = join(external, fileName);
      await writeFile(sourcePath, '\n\n', 'utf8');
      const fileResult = await addCorpus({ root, accountId: ACCOUNT, file: sourcePath });
      expect(fileResult.title).toBe(basename(fileName));
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });

  it('超长标题截断 80、tags 最多 20 个去重', async () => {
    const root = await setupAccount();
    try {
      const result = await addCorpus({
        root,
        accountId: ACCOUNT,
        text: '标题截断测试',
        title: '题'.repeat(100),
        tags: Array.from({ length: 25 }, (_, index) => `tag${index}`),
      });
      expect(result.title).toHaveLength(80);
      const meta = await readMeta(root, result.corpusId);
      expect(meta.tags).toHaveLength(20);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('--file/--text 二选一错误：同用或都缺退出 2', async () => {
    const root = await setupAccount();
    try {
      const both = await catchMdeskAsync(
        addCorpus({ root, accountId: ACCOUNT, file: 'a.txt', text: 'a' }),
      );
      expect(both.code).toBe('MD_CORPUS_INPUT');
      expect(both.exitCode).toBe(2);
      const none = await catchMdeskAsync(addCorpus({ root, accountId: ACCOUNT }));
      expect(none.exitCode).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('空文本/空文件 → MD_CORPUS_INPUT（1）', async () => {
    const root = await setupAccount();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-corpus-empty-'));
    try {
      let error = await catchMdeskAsync(addCorpus({ root, accountId: ACCOUNT, text: '' }));
      expect(error.code).toBe('MD_CORPUS_INPUT');
      expect(error.exitCode).toBe(1);
      const emptyFile = join(external, 'empty.txt');
      await writeFile(emptyFile, '', 'utf8');
      error = await catchMdeskAsync(
        addCorpus({ root, accountId: ACCOUNT, file: emptyFile }),
      );
      expect(error.code).toBe('MD_CORPUS_INPUT');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });
});

describe('corpus add：编码与大小边界', () => {
  it('缺失文件 → MD_CORPUS_INPUT；无效 UTF-8/NUL → MD_CORPUS_ENCODING', async () => {
    const root = await setupAccount();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-corpus-encoding-'));
    try {
      let error = await catchMdeskAsync(
        addCorpus({ root, accountId: ACCOUNT, file: join(external, 'missing.txt') }),
      );
      expect(error.code).toBe('MD_CORPUS_INPUT');
      expect(error.exitCode).toBe(1);

      const invalidUtf8 = join(external, 'invalid.txt');
      await writeFile(invalidUtf8, Buffer.from([0xc3, 0x28]));
      error = await catchMdeskAsync(addCorpus({ root, accountId: ACCOUNT, file: invalidUtf8 }));
      expect(error.code).toBe('MD_CORPUS_ENCODING');
      expect(error.exitCode).toBe(1);

      const nulFile = join(external, 'nul.txt');
      await writeFile(nulFile, Buffer.from([0x61, 0x00, 0x62]));
      error = await catchMdeskAsync(addCorpus({ root, accountId: ACCOUNT, file: nulFile }));
      expect(error.code).toBe('MD_CORPUS_ENCODING');

      error = await catchMdeskAsync(
        addCorpus({ root, accountId: ACCOUNT, text: 'a\u0000b' }),
      );
      expect(error.code).toBe('MD_CORPUS_ENCODING');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });

  it('5MB 边界：等于通过、加 1 字节拒绝', async () => {
    const root = await setupAccount();
    const external = await mkdtemp(join(tmpdir(), 'mdesk-corpus-size-'));
    try {
      const exact = join(external, 'exact.txt');
      await writeFile(exact, Buffer.alloc(MAX_CORPUS_BYTES, 0x61));
      const result = await addCorpus({ root, accountId: ACCOUNT, file: exact });
      expect(result.charCount).toBe(MAX_CORPUS_BYTES);

      const tooLarge = join(external, 'large.txt');
      await writeFile(tooLarge, Buffer.alloc(MAX_CORPUS_BYTES + 1, 0x61));
      const error = await catchMdeskAsync(
        addCorpus({ root, accountId: ACCOUNT, file: tooLarge }),
      );
      expect(error.code).toBe('MD_CORPUS_TOO_LARGE');
      expect(error.exitCode).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(external, { recursive: true, force: true });
    }
  });
});

describe('corpus add：账号、锁与原子性', () => {
  it('账号不存在/非法 handbook → MD_ACC_NOT_FOUND；非法 ID → 1', async () => {
    const root = await tempRoot();
    try {
      let error = await catchMdeskAsync(
        addCorpus({ root, accountId: 'acc_missing', text: 'x' }),
      );
      expect(error.code).toBe('MD_ACC_NOT_FOUND');
      expect(error.exitCode).toBe(1);
      error = await catchMdeskAsync(addCorpus({ root, accountId: '../acc_b', text: 'x' }));
      expect(error.code).toBe('MD_ACC_INVALID_ID');

      await initAccount({ root, id: ACCOUNT, mode: 1 });
      await writeFile(
        join(root, 'workspaces', ACCOUNT, 'handbook.json'),
        '{bad',
        'utf8',
      );
      error = await catchMdeskAsync(addCorpus({ root, accountId: ACCOUNT, text: 'x' }));
      expect(error.code).toBe('MD_ACC_NOT_FOUND');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('账号锁占用退出 4；锁释放后可入库；成功不残留 .lock', async () => {
    const root = await setupAccount();
    const lock = await acquireAccountLock({ root, accountId: ACCOUNT, command: 'test' });
    try {
      const error = await catchMdeskAsync(
        addCorpus({ root, accountId: ACCOUNT, text: 'locked input' }),
      );
      expect(error.code).toBe('MD_LOCK_BUSY');
      expect(error.exitCode).toBe(4);
    } finally {
      await lock.release();
    }
    try {
      const result = await addCorpus({ root, accountId: ACCOUNT, text: 'after unlock' });
      expect(result.duplicate).toBe(false);
      expect(existsSync(join(root, 'workspaces', ACCOUNT, '.lock'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('txt 原子写失败 → 6，无 meta；修复后可重试成功', async () => {
    const root = await setupAccount();
    try {
      const text = '原子写失败夹具';
      const sha = createHash('sha256').update(text, 'utf8').digest('hex');
      const id = `c_${sha.slice(0, 8)}`;
      const paths = await corpusPaths(root, id);
      await mkdir(paths.txt);
      const error = await catchMdeskAsync(addCorpus({ root, accountId: ACCOUNT, text }));
      expect(error.code).toBe('MD_IO_ATOMIC');
      expect(error.exitCode).toBe(6);
      expect(existsSync(paths.meta)).toBe(false);
      expect(existsSync(join(root, 'workspaces', ACCOUNT, '.lock'))).toBe(false);

      await rm(paths.txt, { recursive: true, force: true });
      const retried = await addCorpus({ root, accountId: ACCOUNT, text });
      expect(retried.corpusId).toBe(id);
      expect(existsSync(paths.meta)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('meta 写失败留下无引用 txt；重试补写 meta 成功', async () => {
    const root = await setupAccount();
    try {
      const text = 'meta 失败夹具';
      const sha = createHash('sha256').update(text, 'utf8').digest('hex');
      const id = `c_${sha.slice(0, 8)}`;
      const paths = await corpusPaths(root, id);
      const error = await catchMdeskAsync(
        addCorpus({
          root,
          accountId: ACCOUNT,
          text,
          hooks: {
            beforeMetaWrite: () => {
              throw new Error('injected meta failure');
            },
          },
        }),
      );
      expect(error.code).toBe('MD_IO_ATOMIC');
      expect(error.exitCode).toBe(6);
      expect(existsSync(paths.txt)).toBe(true);
      expect(existsSync(paths.meta)).toBe(false);
      expect(existsSync(join(root, 'workspaces', ACCOUNT, '.lock'))).toBe(false);

      const retried = await addCorpus({ root, accountId: ACCOUNT, text });
      expect(retried.duplicate).toBe(false);
      expect(retried.corpusId).toBe(id);
      expect(existsSync(paths.meta)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('跨账号 corpus 路径拒绝：.. 与绝对路径', async () => {
    const root = await tempRoot();
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1 });
      await initAccount({ root, id: 'acc_other', mode: 1 });
      expect(
        catchMdesk(() =>
          resolveAccountPath(root, ACCOUNT, '../acc_other/corpus/x.txt'),
        ).code,
      ).toBe('MD_PATH_ESCAPE');
      expect(
        catchMdesk(() => resolveAccountPath(root, ACCOUNT, '/tmp/x.txt')).code,
      ).toBe('MD_PATH_ABSOLUTE');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});