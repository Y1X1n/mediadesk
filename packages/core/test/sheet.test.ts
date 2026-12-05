import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '../src/errors.js';
import { acquireAccountLock } from '../src/fs/lock.js';
import { parseSheet, type GoalType } from '../src/schema/sheet.js';
import { initAccount } from '../src/services/account.js';
import {
  createSheet,
  defaultSheetId,
  FRAMEWORK_PREFIX,
  MAX_IDEA_LENGTH,
} from '../src/services/sheet.js';

const ACCOUNT = 'acc_sheet';
const FIXED_NOW = new Date(2026, 0, 2, 3, 4, 5, 0);

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-sheet-'));
}

async function setupAccount(root: string, id = ACCOUNT): Promise<void> {
  await initAccount({ root, id, mode: 1 });
}

async function makeFramework(root: string, name = 'conflict.md'): Promise<string> {
  await mkdir(join(root, 'public_pool', 'frameworks'), { recursive: true });
  await writeFile(join(root, 'public_pool', 'frameworks', name), '# framework', 'utf8');
  return `${FRAMEWORK_PREFIX}${name}`;
}

/** Windows 用 junction（无需管理员权限），POSIX 用目录 symlink。 */
async function createDirectoryLink(link: string, target: string): Promise<void> {
  await rm(link, { recursive: true, force: true });
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

async function writeCorpusMeta(
  root: string,
  accountId: string,
  corpusId: string,
  owner = accountId,
): Promise<void> {
  const dir = join(root, 'workspaces', accountId, 'corpus');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${corpusId}.txt`), 'corpus body', 'utf8');
  await writeFile(
    join(dir, `${corpusId}.meta.json`),
    JSON.stringify({
      schema_version: 1,
      corpus_id: corpusId,
      account_id: owner,
      added_at: '2026-01-01T00:00:00.000Z',
      source: 'manual',
      title: 'fixture corpus',
      tags: [],
      sha256: 'a'.repeat(64),
      char_count: 11,
      text_file: `${corpusId}.txt`,
    }),
    'utf8',
  );
}

async function readSheet(root: string, accountId: string, sheetId: string) {
  return JSON.parse(
    await readFile(
      join(root, 'workspaces', accountId, 'sheets', sheetId, 'sheet.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;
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

function localStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

describe('sheet new：初始 1_brief', () => {
  it('创建合法 sheet.json、无 goal/framework/corpus 时写 null/空数组', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const result = await createSheet({
        root,
        accountId: ACCOUNT,
        idea: '  被裁当天反转  ',
        now: () => FIXED_NOW,
      });
      expect(result.status).toBe('1_brief');
      expect(result.accountId).toBe(ACCOUNT);
      expect(result.sheetId).toMatch(/^\d{8}_\d{6}_[a-f0-9]{4}$/);
      expect(result.sheetId.startsWith(localStamp(FIXED_NOW))).toBe(true);
      expect(result.path).toBe(`workspaces/${ACCOUNT}/sheets/${result.sheetId}`);
      expect(JSON.stringify(result.path)).not.toContain(root);

      const sheet = parseSheet(
        await readSheet(root, ACCOUNT, result.sheetId),
      );
      expect(sheet).toMatchObject({
        schema_version: 1,
        sheet_id: result.sheetId,
        account_id: ACCOUNT,
        status: '1_brief',
        created_at: FIXED_NOW.toISOString(),
        updated_at: FIXED_NOW.toISOString(),
        status_history: [{ from: null, to: '1_brief', at: FIXED_NOW.toISOString() }],
        step1_brief: {
          goal_type: null,
          core_story: '被裁当天反转',
          framework_ref: null,
          hit_corpus_ids: [],
          confirmed_at: null,
        },
      });
      expect(sheet.step2_script).toBeUndefined();
      expect(sheet.status_history).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('写入 goal/framework/corpus，且 corpus 仅当前账号', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const framework = await makeFramework(root);
      await writeCorpusMeta(root, ACCOUNT, 'c_aaaaaaaa');
      await writeCorpusMeta(root, ACCOUNT, 'c_bbbbbbbb');

      for (const goal of ['traffic', 'persona', 'conversion'] as GoalType[]) {
        const result = await createSheet({
          root,
          accountId: ACCOUNT,
          idea: `目标 ${goal}`,
          goal,
          framework,
          corpusIds: ['c_aaaaaaaa', 'c_bbbbbbbb', 'c_aaaaaaaa'],
          now: () => FIXED_NOW,
        });
        const sheet = parseSheet(await readSheet(root, ACCOUNT, result.sheetId));
        expect(sheet.step1_brief).toMatchObject({
          goal_type: goal,
          framework_ref: framework,
          hit_corpus_ids: ['c_aaaaaaaa', 'c_bbbbbbbb'],
          confirmed_at: null,
        });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('两个账号各一张、互不干扰；同账号多张 ID 唯一', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root, 'acc_one');
      await setupAccount(root, 'acc_two');
      const one = await createSheet({
        root,
        accountId: 'acc_one',
        idea: '账号一素材',
        now: () => FIXED_NOW,
      });
      const two = await createSheet({
        root,
        accountId: 'acc_two',
        idea: '账号二素材',
        now: () => FIXED_NOW,
      });
      const more = await Promise.all([
        createSheet({ root, accountId: 'acc_one', idea: '账号一素材 2', now: () => FIXED_NOW }),
        createSheet({ root, accountId: 'acc_one', idea: '账号一素材 3', now: () => FIXED_NOW }),
      ]);

      const ids = [one.sheetId, two.sheetId, more[0]!.sheetId, more[1]!.sheetId];
      expect(new Set(ids).size).toBe(4);
      expect(existsSync(join(root, 'workspaces', 'acc_one', 'sheets', one.sheetId, 'sheet.json'))).toBe(
        true,
      );
      expect(existsSync(join(root, 'workspaces', 'acc_two', 'sheets', two.sheetId, 'sheet.json'))).toBe(
        true,
      );
      const oneSheets = await readdir(join(root, 'workspaces', 'acc_one', 'sheets'));
      expect(oneSheets).toHaveLength(3);
      expect(oneSheets).toContain(one.sheetId);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('defaultSheetId 使用本地时间命名', () => {
    const id = defaultSheetId(new Date(2026, 10, 9, 8, 7, 6, 0));
    expect(id).toMatch(/^20261109_080706_[a-f0-9]{4}$/);
  });
});

describe('sheet new：idea 与账号边界', () => {
  it('idea 去空白后 1–2000 字；空/超长/全空白失败', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const exact = await createSheet({
        root,
        accountId: ACCOUNT,
        idea: '字'.repeat(MAX_IDEA_LENGTH),
        now: () => FIXED_NOW,
      });
      const sheet = parseSheet(await readSheet(root, ACCOUNT, exact.sheetId));
      expect(Array.from(sheet.step1_brief.core_story)).toHaveLength(MAX_IDEA_LENGTH);

      for (const idea of ['', '   \n\t  ', '字'.repeat(MAX_IDEA_LENGTH + 1)]) {
        const error = await catchMdeskAsync(
          createSheet({ root, accountId: ACCOUNT, idea }),
        );
        expect(error.code).toBe('MD_SHEET_INVALID_IDEA');
        expect(error.exitCode).toBe(1);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('账号不存在 / handbook 非法 / 非法账号 ID → 1', async () => {
    const root = await tempRoot();
    try {
      let error = await catchMdeskAsync(
        createSheet({ root, accountId: 'acc_missing', idea: 'x' }),
      );
      expect(error.code).toBe('MD_ACC_NOT_FOUND');
      expect(error.details).toEqual({ errors: ['MD_ACC_INVALID'] });
      error = await catchMdeskAsync(
        createSheet({ root, accountId: '../acc_b', idea: 'x' }),
      );
      expect(error.code).toBe('MD_ACC_INVALID_ID');

      await setupAccount(root);
      await writeFile(join(root, 'workspaces', ACCOUNT, 'handbook.json'), '{bad', 'utf8');
      error = await catchMdeskAsync(createSheet({ root, accountId: ACCOUNT, idea: 'x' }));
      expect(error.code).toBe('MD_ACC_NOT_FOUND');
      expect(error.details).toEqual({ errors: ['MD_SCHEMA_INVALID'] });
      expect(JSON.stringify(error.details)).not.toContain(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法 goal → MD_SCHEMA_INVALID（1）', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const error = await catchMdeskAsync(
        createSheet({
          root,
          accountId: ACCOUNT,
          idea: 'x',
          goal: 'bogus' as GoalType,
        }),
      );
      expect(error.code).toBe('MD_SCHEMA_INVALID');
      expect(error.exitCode).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('sheet new：framework 与 corpus 校验', () => {
  it('framework 不存在/不在 frameworks 下/逃逸 → MD_SHEET_FRAMEWORK_NOT_FOUND', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await mkdir(join(root, 'public_pool', 'frameworks'), { recursive: true });
      await writeFile(join(root, 'public_pool', 'benchmarks', 'x.md'), 'x', 'utf8').catch(
        () => undefined,
      );
      for (const framework of [
        'public_pool/frameworks/missing.md',
        'public_pool/benchmarks/x.md',
        '../escape.md',
        '/abs/framework.md',
        'public_pool/frameworks/',
        'public_pool/frameworks/../benchmarks/x.md',
      ]) {
        const error = await catchMdeskAsync(
          createSheet({ root, accountId: ACCOUNT, idea: 'x', framework }),
        );
        expect(error.code).toBe('MD_SHEET_FRAMEWORK_NOT_FOUND');
        expect(error.exitCode).toBe(1);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('framework 仅接受 frameworks 真实子树内的真实文件', async () => {
    const root = await tempRoot();
    const outside = await tempRoot();
    try {
      await setupAccount(root);
      await setupAccount(root, 'acc_b');
      const valid = await makeFramework(root);
      const result = await createSheet({
        root,
        accountId: ACCOUNT,
        idea: 'x',
        framework: valid,
      });
      expect(result.sheetId).toMatch(/^\d{8}_\d{6}_[a-f0-9]{4}$/);

      await mkdir(join(root, 'public_pool', 'frameworks', 'skeleton_dir'), {
        recursive: true,
      });
      await writeFile(join(root, 'workspaces', 'acc_b', 'secret.md'), 'secret', 'utf8');
      await createDirectoryLink(
        join(root, 'public_pool', 'frameworks', 'leak'),
        join(root, 'workspaces', 'acc_b'),
      );
      await writeFile(join(outside, 'outside.md'), 'outside', 'utf8');
      await createDirectoryLink(
        join(root, 'public_pool', 'frameworks', 'leak_outside'),
        outside,
      );
      const sheetsBeforeRejected = await readdir(join(root, 'workspaces', ACCOUNT, 'sheets'));

      for (const framework of [
        'public_pool/frameworks/skeleton_dir',
        'public_pool/frameworks/leak',
        'public_pool/frameworks/leak/secret.md',
        'public_pool/frameworks/leak_outside/outside.md',
      ]) {
        const error = await catchMdeskAsync(
          createSheet({ root, accountId: ACCOUNT, idea: 'x', framework }),
        );
        expect(error.code).toBe('MD_SHEET_FRAMEWORK_NOT_FOUND');
        expect(error.exitCode).toBe(1);
      }

      expect(await readdir(join(root, 'workspaces', ACCOUNT, 'sheets'))).toEqual(
        sheetsBeforeRejected,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('corpus 不存在/跨账号/非法 ID/meta 非法 → MD_SHEET_CORPUS_NOT_FOUND', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      await setupAccount(root, 'acc_other');
      await writeCorpusMeta(root, ACCOUNT, 'c_cccccccc');
      await writeCorpusMeta(root, 'acc_other', 'c_dddddddd');
      await writeCorpusMeta(root, ACCOUNT, 'c_eeeeeeee', 'acc_other');
      await mkdir(join(root, 'workspaces', ACCOUNT, 'corpus'), { recursive: true });
      await writeFile(
        join(root, 'workspaces', ACCOUNT, 'corpus', 'c_ffffffff.meta.json'),
        '{bad',
        'utf8',
      );

      for (const corpusId of [
        'c_99999999',
        'c_dddddddd',
        'c_eeeeeeee',
        'c_ffffffff',
        'not-a-corpus',
      ]) {
        const error = await catchMdeskAsync(
          createSheet({ root, accountId: ACCOUNT, idea: 'x', corpusIds: [corpusId] }),
        );
        expect(error.code).toBe('MD_SHEET_CORPUS_NOT_FOUND');
        expect(error.exitCode).toBe(1);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('合法 corpus 写入 hit_corpus_ids；超过 10 个 → MD_SCHEMA_INVALID', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const ids: string[] = [];
      for (let index = 0; index < 11; index += 1) {
        const id = `c_${index.toString(16).padStart(8, '0')}`;
        ids.push(id);
        await writeCorpusMeta(root, ACCOUNT, id);
      }
      const ok = await createSheet({
        root,
        accountId: ACCOUNT,
        idea: 'x',
        corpusIds: ids.slice(0, 10),
      });
      const sheet = parseSheet(await readSheet(root, ACCOUNT, ok.sheetId));
      expect(sheet.step1_brief.hit_corpus_ids).toEqual(ids.slice(0, 10));

      const error = await catchMdeskAsync(
        createSheet({ root, accountId: ACCOUNT, idea: 'x', corpusIds: ids }),
      );
      expect(error.code).toBe('MD_SCHEMA_INVALID');
      expect(error.exitCode).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('sheet new：冲突、锁与原子性', () => {
  it('sheet 目录已存在时重试生成新 ID', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const existing = '20260102_030405_aaaa';
      await mkdir(join(root, 'workspaces', ACCOUNT, 'sheets', existing));
      const ids = [existing, '20260102_030405_bbbb'];
      const result = await createSheet({
        root,
        accountId: ACCOUNT,
        idea: 'x',
        now: () => FIXED_NOW,
        sheetIdFactory: () => ids.shift() as string,
      });
      expect(result.sheetId).toBe('20260102_030405_bbbb');
      expect(existsSync(join(root, 'workspaces', ACCOUNT, 'sheets', existing))).toBe(true);
      expect(existsSync(join(root, 'workspaces', ACCOUNT, 'sheets', '20260102_030405_bbbb', 'sheet.json'))).toBe(
        true,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('所有候选目录都冲突 → MD_IO_ATOMIC（6）且无新目录', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const existing = '20260102_030405_cccc';
      await mkdir(join(root, 'workspaces', ACCOUNT, 'sheets', existing), { recursive: true });
      const error = await catchMdeskAsync(
        createSheet({
          root,
          accountId: ACCOUNT,
          idea: 'x',
          sheetIdFactory: () => existing,
        }),
      );
      expect(error.code).toBe('MD_IO_ATOMIC');
      expect(error.exitCode).toBe(6);
      expect(await readdir(join(root, 'workspaces', ACCOUNT, 'sheets'))).toEqual([existing]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('账号锁占用退出 4；成功后无 .lock 残留', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const lock = await acquireAccountLock({ root, accountId: ACCOUNT, command: 'test' });
      try {
        const error = await catchMdeskAsync(
          createSheet({ root, accountId: ACCOUNT, idea: 'x' }),
        );
        expect(error.code).toBe('MD_LOCK_BUSY');
        expect(error.exitCode).toBe(4);
      } finally {
        await lock.release();
      }
      const result = await createSheet({ root, accountId: ACCOUNT, idea: 'x' });
      expect(result.status).toBe('1_brief');
      expect(existsSync(join(root, 'workspaces', ACCOUNT, '.lock'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('sheet.json 写入失败回滚目录，不留半成品', async () => {
    const root = await tempRoot();
    try {
      await setupAccount(root);
      const sheetId = '20260102_030405_dddd';
      const error = await catchMdeskAsync(
        createSheet({
          root,
          accountId: ACCOUNT,
          idea: 'x',
          sheetIdFactory: () => sheetId,
          hooks: {
            beforeSheetWrite: () => {
              throw new Error('injected sheet failure');
            },
          },
        }),
      );
      expect(error.code).toBe('MD_IO_ATOMIC');
      expect(error.exitCode).toBe(6);
      expect(existsSync(join(root, 'workspaces', ACCOUNT, 'sheets', sheetId))).toBe(false);
      expect(existsSync(join(root, 'workspaces', ACCOUNT, '.lock'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});