import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '../src/errors.js';
import { resolveAccountPath } from '../src/fs/path-guard.js';
import { parseHandbook } from '../src/schema/handbook.js';
import {
  MODE_LABELS,
  PERSONA_PLACEHOLDER,
  getAccount,
  initAccount,
  listAccounts,
} from '../src/services/account.js';

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-account-'));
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

async function catchMdeskAsync(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

async function readHandbook(root: string, id: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(root, 'workspaces', id, 'handbook.json'), 'utf8'),
  ) as Record<string, unknown>;
}

/** Windows 用 junction（无需管理员权限），POSIX 用目录 symlink。 */
async function createDirectoryLink(link: string, target: string): Promise<void> {
  await rm(link, { recursive: true, force: true });
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

describe('account init', () => {
  it('创建 Mode-1 账号、默认 handbook、目录与相对 paths', async () => {
    const root = await tempRoot();
    try {
      const result = await initAccount({ root, id: 'acc_a', mode: 1 });
      expect(result.accountId).toBe('acc_a');
      expect(result.mode).toBe(1);
      expect(result.paths).toEqual({
        account: 'workspaces/acc_a',
        handbook: 'workspaces/acc_a/handbook.json',
        corpus: 'workspaces/acc_a/corpus',
        sheets: 'workspaces/acc_a/sheets',
      });
      expect(JSON.stringify(result.paths)).not.toContain(root);
      expect(result.warnings).toContain(
        'master_template 目录不存在：templates/acc_a_master（S3 前可为空）',
      );

      expect(await readdir(join(root, 'workspaces', 'acc_a'))).toEqual(
        expect.arrayContaining(['corpus', 'sheets']),
      );
      expect(existsSync(join(root, 'workspaces', 'acc_a', '.lock'))).toBe(false);

      const handbook = parseHandbook(await readHandbook(root, 'acc_a'));
      expect(handbook).toMatchObject({
        schema_version: 1,
        account_id: 'acc_a',
        display_name: 'acc_a',
        mode: 1,
        mode_label: MODE_LABELS[1],
        persona: {
          role: PERSONA_PLACEHOLDER,
          target_audience: PERSONA_PLACEHOLDER,
          catchphrases: [],
          conversion_cta: '',
          taboo_words: [],
        },
        editing_rules: {
          master_template: 'templates/acc_a_master',
          hook_strategy: 'pull_climax_to_front',
          max_hook_sec: 3.5,
          target_duration_sec: [40, 85],
          max_static_shot_sec: 5,
          jump_cut_scale: 1.12,
          max_silence_ms: 350,
          keep_ambient_real_sound: true,
          subtitle_max_chars_per_line: 11,
          sfx_policy: 'minimal_realistic',
        },
        learned_patterns: [],
      });
      expect('matrix_group_id' in handbook).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('Mode-3 默认 matrix_group_id=id，可显式覆盖；Mode-2 不写', async () => {
    const root = await tempRoot();
    try {
      await initAccount({ root, id: 'acc_three', mode: 3 });
      const mode3 = parseHandbook(await readHandbook(root, 'acc_three'));
      expect(mode3.matrix_group_id).toBe('acc_three');

      await initAccount({
        root,
        id: 'acc_four',
        mode: 3,
        matrixGroup: 'matrix_group_1',
      });
      const overridden = parseHandbook(await readHandbook(root, 'acc_four'));
      expect(overridden.matrix_group_id).toBe('matrix_group_1');

      await initAccount({ root, id: 'acc_two', mode: 2, matrixGroup: 'ignored_group' });
      const mode2 = parseHandbook(await readHandbook(root, 'acc_two'));
      expect('matrix_group_id' in mode2).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('保留显式 name/role/audience/cta，生成 mode_label 与模板 warning', async () => {
    const root = await tempRoot();
    try {
      await mkdir(join(root, 'templates', 'acc_x_master'), { recursive: true });
      const result = await initAccount({
        root,
        id: 'acc_x',
        mode: 2,
        name: '老王的号',
        role: '前大厂运营',
        audience: '想转行的运营',
        cta: '私信我',
      });
      expect(result.warnings).toEqual([]);
      const handbook = parseHandbook(await readHandbook(root, 'acc_x'));
      expect(handbook).toMatchObject({
        display_name: '老王的号',
        mode_label: MODE_LABELS[2],
        persona: {
          role: '前大厂运营',
          target_audience: '想转行的运营',
          conversion_cta: '私信我',
        },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('根目录不存在时递归创建；父路径为文件时退出 3 且不创建', async () => {
    const root = await tempRoot();
    try {
      const nested = join(root, 'a', 'b', 'workspace');
      const result = await initAccount({ root: nested, id: 'acc_nested', mode: 1 });
      expect(result.accountId).toBe('acc_nested');
      expect(existsSync(join(nested, 'workspaces', 'acc_nested', 'handbook.json'))).toBe(true);

      const blocker = join(root, 'blocker');
      await writeFile(blocker, 'x', 'utf8');
      const blockedRoot = join(blocker, 'workspace');
      const error = await catchMdeskAsync(
        initAccount({ root: blockedRoot, id: 'acc_blocked', mode: 1 }),
      );
      expect(error.code).toBe('MD_ROOT_NOT_WRITABLE');
      expect(error.exitCode).toBe(3);
      expect(existsSync(blockedRoot)).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('根路径为文件 / workspaces 为文件 → MD_ROOT_NOT_WRITABLE（3）', async () => {
    const root = await tempRoot();
    try {
      const rootFile = join(root, 'root-file');
      await writeFile(rootFile, 'x', 'utf8');
      let error = await catchMdeskAsync(
        initAccount({ root: rootFile, id: 'acc_a', mode: 1 }),
      );
      expect(error.code).toBe('MD_ROOT_NOT_WRITABLE');
      expect(error.exitCode).toBe(3);

      const wsRoot = join(root, 'ws-root');
      await mkdir(wsRoot);
      await writeFile(join(wsRoot, 'workspaces'), 'x', 'utf8');
      error = await catchMdeskAsync(initAccount({ root: wsRoot, id: 'acc_a', mode: 1 }));
      expect(error.code).toBe('MD_ROOT_NOT_WRITABLE');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法 ID / 非法 mode 在创建目录前退出 1', async () => {
    const root = join(await tempRoot(), 'not-created');
    try {
      for (const id of ['a1', 'Bad-ID', '../acc_x', '/abs', '']) {
        const error = await catchMdeskAsync(initAccount({ root, id, mode: 1 }));
        expect(error.code).toBe('MD_ACC_INVALID_ID');
        expect(error.exitCode).toBe(1);
      }
      for (const mode of [0, 4, Number.NaN]) {
        const error = await catchMdeskAsync(initAccount({ root, id: 'acc_a', mode }));
        expect(error.code).toBe('MD_SCHEMA_INVALID');
        expect(error.exitCode).toBe(1);
      }
      expect(existsSync(root)).toBe(false);
    } finally {
      await rm(join(root, '..'), { recursive: true, force: true });
    }
  });

  it('重复创建退出 4 且不覆盖现有 handbook', async () => {
    const root = await tempRoot();
    try {
      await initAccount({ root, id: 'acc_dup', mode: 1, name: '第一次' });
      const before = await readFile(
        join(root, 'workspaces', 'acc_dup', 'handbook.json'),
        'utf8',
      );
      const error = await catchMdeskAsync(
        initAccount({ root, id: 'acc_dup', mode: 3, name: '第二次' }),
      );
      expect(error.code).toBe('MD_ACC_EXISTS');
      expect(error.exitCode).toBe(4);
      const after = await readFile(
        join(root, 'workspaces', 'acc_dup', 'handbook.json'),
        'utf8',
      );
      expect(after).toBe(before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('目录创建后失败会回滚账号目录、workspaces 与新建根', async () => {
    const parent = await tempRoot();
    try {
      const root = join(parent, 'new-root');
      let observedLock = false;
      const error = await catchMdeskAsync(
        initAccount({
          root,
          id: 'acc_rollback',
          mode: 1,
          hooks: {
            beforeHandbookWrite: async () => {
              observedLock = existsSync(join(root, 'workspaces', 'acc_rollback', '.lock'));
              throw new Error('injected failure');
            },
          },
        }),
      );
      expect(observedLock).toBe(true);
      expect(error.code).toBe('MD_IO_ATOMIC');
      expect(error.exitCode).toBe(6);
      expect(existsSync(root)).toBe(false);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it('已有根失败时保留根，只清理账号目录与新建 workspaces', async () => {
    const root = await tempRoot();
    try {
      await mkdir(join(root, 'keep.txt'));
      const error = await catchMdeskAsync(
        initAccount({
          root,
          id: 'acc_rollback',
          mode: 1,
          hooks: {
            beforeHandbookWrite: () => {
              throw new Error('injected failure');
            },
          },
        }),
      );
      expect(error.code).toBe('MD_IO_ATOMIC');
      expect(existsSync(join(root, 'workspaces', 'acc_rollback'))).toBe(false);
      expect(existsSync(join(root, 'workspaces'))).toBe(false);
      expect(existsSync(join(root, 'keep.txt'))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('listAccounts / getAccount', () => {
  it('列出两个 Mode 不同账号并统计 sheets', async () => {
    const root = await tempRoot();
    try {
      await initAccount({ root, id: 'acc_a', mode: 1, name: 'A' });
      await initAccount({ root, id: 'acc_b', mode: 3, matrixGroup: 'matrix_group_1' });
      await mkdir(join(root, 'workspaces', 'acc_a', 'sheets', '20260101_120000_abcd'), {
        recursive: true,
      });
      await mkdir(join(root, 'workspaces', 'acc_a', 'sheets', '20260101_120001_abcd'), {
        recursive: true,
      });

      const listed = await listAccounts(root);
      expect(listed.invalid).toBe(0);
      expect(listed.accounts.map((account) => account.id)).toEqual(['acc_a', 'acc_b']);
      expect(listed.accounts[0]).toMatchObject({
        id: 'acc_a',
        displayName: 'A',
        mode: 1,
        modeLabel: MODE_LABELS[1],
        matrixGroupId: null,
        sheetCount: 2,
        valid: true,
        errors: [],
      });
      expect(listed.accounts[1]).toMatchObject({
        id: 'acc_b',
        displayName: 'acc_b',
        mode: 3,
        matrixGroupId: 'matrix_group_1',
        valid: true,
      });

      const got = await getAccount(root, 'acc_b');
      expect(got.mode).toBe(3);
      expect(got.valid).toBe(true);

      await rm(join(root, 'workspaces', 'acc_b', 'sheets'), { recursive: true, force: true });
      const gotWithoutSheets = await getAccount(root, 'acc_b');
      expect(gotWithoutSheets).toMatchObject({ valid: true, sheetCount: 0 });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('sheets 为跨账号 junction 时拒绝计数并标记 MD_PATH_ESCAPE', async () => {
    const root = await tempRoot();
    try {
      await initAccount({ root, id: 'acc_a', mode: 1 });
      await initAccount({ root, id: 'acc_b', mode: 1 });
      await mkdir(join(root, 'workspaces', 'acc_b', 'sheets', '20260101_120000_abcd'), {
        recursive: true,
      });
      await createDirectoryLink(
        join(root, 'workspaces', 'acc_a', 'sheets'),
        join(root, 'workspaces', 'acc_b', 'sheets'),
      );

      const got = await getAccount(root, 'acc_a');
      expect(got).toMatchObject({ valid: false, sheetCount: 0 });
      expect(got.errors.join(' ')).toContain('MD_PATH_ESCAPE');

      const listed = await listAccounts(root);
      const alpha = listed.accounts.find((account) => account.id === 'acc_a');
      const beta = listed.accounts.find((account) => account.id === 'acc_b');
      expect(alpha).toMatchObject({ valid: false, sheetCount: 0 });
      expect(alpha?.errors.join(' ')).toContain('MD_PATH_ESCAPE');
      expect(beta).toMatchObject({ valid: true, sheetCount: 1 });
      expect(listed.invalid).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('workspaces 为根外 junction 时 listAccounts 拒绝读取', async () => {
    const root = await tempRoot();
    const outside = await tempRoot();
    try {
      await initAccount({ root: outside, id: 'acc_out', mode: 1 });
      await createDirectoryLink(join(root, 'workspaces'), join(outside, 'workspaces'));

      const listed = await listAccounts(root);
      expect(listed).toMatchObject({ accounts: [], invalid: 0 });
      expect(listed.errors.join(' ')).toContain('MD_PATH_ESCAPE');
      expect(listed.errors.join(' ')).not.toContain(outside);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('错误信息不泄露绝对家目录', async () => {
    const homeRoot = await mkdtemp(join(homedir(), 'mdesk-account-redact-'));
    try {
      await mkdir(join(homeRoot, 'workspaces', 'acc_a'), { recursive: true });
      const got = await getAccount(homeRoot, 'acc_a');
      expect(got.valid).toBe(false);
      expect(got.errors.join(' ')).not.toContain(homedir());
      expect(got.errors.join(' ')).toContain('~');

      const listed = await listAccounts(homeRoot);
      const summary = listed.accounts.find((account) => account.id === 'acc_a');
      expect(summary?.errors.join(' ')).not.toContain(homedir());
      expect(summary?.errors.join(' ')).toContain('~');
    } finally {
      await rm(homeRoot, { recursive: true, force: true });
    }
  });

  it('非法 handbook / 非法 ID 目录被标记而不崩溃', async () => {
    const root = await tempRoot();
    try {
      await initAccount({ root, id: 'acc_a', mode: 1 });
      const bad = join(root, 'workspaces', 'acc_bad');
      await mkdir(bad, { recursive: true });
      await writeFile(join(bad, 'handbook.json'), '{bad', 'utf8');
      const wrongAccount = join(root, 'workspaces', 'acc_wrong');
      await mkdir(wrongAccount, { recursive: true });
      const handbook = await readHandbook(root, 'acc_a');
      await writeFile(
        join(wrongAccount, 'handbook.json'),
        JSON.stringify({ ...handbook, account_id: 'acc_other' }),
        'utf8',
      );
      const invalidId = join(root, 'workspaces', 'Bad-ID');
      await mkdir(invalidId, { recursive: true });

      const listed = await listAccounts(root);
      expect(listed.invalid).toBe(3);
      const badSummary = listed.accounts.find((account) => account.id === 'acc_bad');
      expect(badSummary).toMatchObject({ valid: false, mode: null });
      expect(badSummary?.errors.join(' ')).toContain('MD_SCHEMA_INVALID');
      const wrongSummary = listed.accounts.find((account) => account.id === 'acc_wrong');
      expect(wrongSummary).toMatchObject({ valid: false });
      expect(wrongSummary?.errors).toContain('handbook.account_id 与账号目录不一致');
      const invalidIdSummary = listed.accounts.find((account) => account.id === 'Bad-ID');
      expect(invalidIdSummary?.errors).toContain('账号 ID 非法');

      const got = await getAccount(root, 'acc_bad');
      expect(got.valid).toBe(false);
      expect(got.errors.length).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺失账号/缺失根/非目录入口：只读且不抛错', async () => {
    const root = await tempRoot();
    try {
      const missing = await getAccount(root, 'acc_missing');
      expect(missing).toMatchObject({ valid: false, errors: ['账号目录不存在'] });
      const listed = await listAccounts(root);
      expect(listed).toEqual({ accounts: [], invalid: 0, errors: [] });

      await writeFile(join(root, 'workspaces-file'), 'x', 'utf8');
      const missingRoot = join(root, 'missing-root');
      expect(await listAccounts(missingRoot)).toEqual({
        accounts: [],
        invalid: 0,
        errors: [],
      });
      const fileRoot = join(root, 'workspaces-file');
      const fileList = await listAccounts(fileRoot);
      expect(fileList.accounts).toEqual([]);

      await mkdir(join(root, 'workspaces', 'acc_a'), { recursive: true });
      await writeFile(join(root, 'workspaces', 'plain-file'), 'x', 'utf8');
      const listWithFile = await listAccounts(root);
      expect(listWithFile.accounts.map((account) => account.id)).toEqual(['acc_a']);
      expect(listWithFile.invalid).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('getAccount 非法 ID / 跨账号路径拒绝', async () => {
    const root = await tempRoot();
    try {
      await expect(getAccount(root, '../acc_b')).rejects.toMatchObject({
        code: 'MD_ACC_INVALID_ID',
      });
      await expect(getAccount(root, '/abs')).rejects.toMatchObject({
        code: 'MD_ACC_INVALID_ID',
      });
      await initAccount({ root, id: 'acc_a', mode: 1 });
      await initAccount({ root, id: 'acc_b', mode: 1 });
      expect(catchMdesk(() => resolveAccountPath(root, 'acc_a', '../acc_b/handbook.json')).code).toBe(
        'MD_PATH_ESCAPE',
      );
      expect(catchMdesk(() => resolveAccountPath(root, 'acc_a', '/abs/handbook.json')).code).toBe(
        'MD_PATH_ABSOLUTE',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});