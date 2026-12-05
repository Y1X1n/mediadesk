import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { MdeskError } from '../src/errors.js';
import {
  accountLockPath,
  isPathStrictlyInside,
  resolveAccountPath,
  resolveSheetPath,
  resolveWorkspacePath,
  sheetLockPath,
  sheetRelativePath,
  validateRelativePath,
} from '../src/fs/path-guard.js';
import { findHomeRelativePathProblem, findRelativePathProblem } from '../src/fs/path-rules.js';

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

async function createDirLink(target: string, linkPath: string): Promise<void> {
  await symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

async function makeWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-path-'));
  await mkdir(join(root, 'workspaces', 'acc_a'), { recursive: true });
  await mkdir(join(root, 'workspaces', 'acc_b'), { recursive: true });
  return root;
}

describe('相对路径字符串规则（§4.9）', () => {
  it('合法路径通过', () => {
    for (const value of [
      'media/raw.mp4',
      'sheets/20260101_120000_abcd/asr.json',
      '语料/口播 01.txt',
      'templates/acc_main_master',
      'a.b/c_d.txt',
    ]) {
      expect(findRelativePathProblem(value)).toBeNull();
      expect(() => validateRelativePath(value)).not.toThrow();
    }
  });

  const invalid: [string, string][] = [
    ['', 'MD_PATH_INVALID'],
    ['a'.repeat(241), 'MD_PATH_INVALID'],
    ['/etc/passwd', 'MD_PATH_ABSOLUTE'],
    ['//server/share/x', 'MD_PATH_ABSOLUTE'],
    ['\\\\server\\share\\x', 'MD_PATH_ABSOLUTE'],
    ['C:/Windows/System32', 'MD_PATH_ABSOLUTE'],
    ['C:relative-drive', 'MD_PATH_ABSOLUTE'],
    ['a\\b', 'MD_PATH_INVALID'],
    ['a/\u0000b', 'MD_PATH_INVALID'],
    ['a/\u001fb', 'MD_PATH_INVALID'],
    ['a//b', 'MD_PATH_INVALID'],
    ['a/', 'MD_PATH_INVALID'],
    ['./a', 'MD_PATH_INVALID'],
    ['a/./b', 'MD_PATH_INVALID'],
    ['..', 'MD_PATH_ESCAPE'],
    ['a/../../b', 'MD_PATH_ESCAPE'],
    ['CON', 'MD_PATH_INVALID'],
    ['cOn.txt', 'MD_PATH_INVALID'],
    ['PRN', 'MD_PATH_INVALID'],
    ['AUX', 'MD_PATH_INVALID'],
    ['NUL', 'MD_PATH_INVALID'],
    ['COM1', 'MD_PATH_INVALID'],
    ['com9.log', 'MD_PATH_INVALID'],
    ['LPT1', 'MD_PATH_INVALID'],
    ['lpt9.txt', 'MD_PATH_INVALID'],
    ['trail.', 'MD_PATH_INVALID'],
    ['trail ', 'MD_PATH_INVALID'],
    ['dir./file', 'MD_PATH_INVALID'],
    ['dir /file', 'MD_PATH_INVALID'],
  ];

  for (const [value, code] of invalid) {
    it(`拒绝 ${JSON.stringify(value)} → ${code}`, () => {
      const error = catchMdesk(() => validateRelativePath(value));
      expect(error.code).toBe(code);
      expect(error.exitCode).toBe(1);
    });
  }

  it('home-relative 只允许 ~/', () => {
    expect(findHomeRelativePathProblem('~/.mediadesk/pi-agent/auth.json')).toBeNull();
    for (const value of ['/home/a', '~/', '~/.mediadesk/../escape', '~\\auth.json']) {
      expect(findHomeRelativePathProblem(value)).not.toBeNull();
    }
  });
});

describe('包含性判断', () => {
  it('严格子路径为 true，相等/兄弟/外部为 false', () => {
    const parent = join('root', 'a');
    expect(isPathStrictlyInside(parent, join(parent, 'b'))).toBe(true);
    expect(isPathStrictlyInside(parent, parent)).toBe(false);
    expect(isPathStrictlyInside(parent, join('root', 'ab'))).toBe(false);
    expect(isPathStrictlyInside(parent, join('other', 'a'))).toBe(false);
    expect(isPathStrictlyInside(`${parent}${sep}`, join(parent, 'b'))).toBe(true);
  });
});

describe('工作区根包含性', () => {
  it('根内文件解析成功', async () => {
    const root = await makeWorkspace();
    try {
      await mkdir(join(root, 'media'), { recursive: true });
      const file = join(root, 'media', 'raw.mp4');
      await writeFile(file, 'x');
      expect(resolveWorkspacePath(root, 'media/raw.mp4')).toBe(file);
      expect(resolveWorkspacePath(root, 'media/missing.mp4')).toBe(
        join(root, 'media', 'missing.mp4'),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('根不存在时报 MD_PATH_INVALID', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-path-'));
    const missingRoot = join(root, 'missing');
    try {
      const error = catchMdesk(() => resolveWorkspacePath(missingRoot, 'a.txt'));
      expect(error.code).toBe('MD_PATH_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('账号隔离与真实路径', () => {
  it('账号内文件/新文件解析成功', async () => {
    const root = await makeWorkspace();
    try {
      const account = join(root, 'workspaces', 'acc_a');
      await mkdir(join(account, 'media'), { recursive: true });
      await writeFile(join(account, 'media', 'raw.mp4'), 'x');
      expect(resolveAccountPath(root, 'acc_a', 'media/raw.mp4')).toBe(
        join(account, 'media', 'raw.mp4'),
      );
      expect(resolveAccountPath(root, 'acc_a', 'media/new.mp4')).toBe(
        join(account, 'media', 'new.mp4'),
      );
      expect(resolveAccountPath(root, 'acc_missing', 'media/new.mp4')).toBe(
        join(root, 'workspaces', 'acc_missing', 'media', 'new.mp4'),
      );
      expect(accountLockPath(root, 'acc_a')).toBe(join(account, '.lock'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法账号 ID / 相对路径拒绝', async () => {
    const root = await makeWorkspace();
    try {
      expect(catchMdesk(() => resolveAccountPath(root, 'Bad-Id', 'a.txt')).code).toBe(
        'MD_ACC_INVALID_ID',
      );
      expect(catchMdesk(() => resolveAccountPath(root, 'acc_a', '../acc_b/secret.txt')).code).toBe(
        'MD_PATH_ESCAPE',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('符号链接/junction 指向账号外 → MD_PATH_ESCAPE', async () => {
    const root = await makeWorkspace();
    const external = join(root, 'outside');
    try {
      await mkdir(external, { recursive: true });
      await writeFile(join(external, 'secret.txt'), 'x');
      const account = join(root, 'workspaces', 'acc_a');
      await createDirLink(external, join(account, 'link'));
      expect(catchMdesk(() => resolveAccountPath(root, 'acc_a', 'link/secret.txt')).code).toBe(
        'MD_PATH_ESCAPE',
      );
      expect(catchMdesk(() => resolveAccountPath(root, 'acc_a', 'link/new.txt')).code).toBe(
        'MD_PATH_ESCAPE',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('符号链接指向另一账号 → MD_PATH_ESCAPE（跨账号拒绝）', async () => {
    const root = await makeWorkspace();
    try {
      const accountB = join(root, 'workspaces', 'acc_b');
      await writeFile(join(accountB, 'secret.txt'), 'x');
      const accountA = join(root, 'workspaces', 'acc_a');
      await createDirLink(accountB, join(accountA, 'cross'));
      expect(catchMdesk(() => resolveAccountPath(root, 'acc_a', 'cross/secret.txt')).code).toBe(
        'MD_PATH_ESCAPE',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('账号目录本身是外部符号链接 → MD_PATH_ESCAPE', async () => {
    const root = await makeWorkspace();
    const external = join(root, 'external-account');
    try {
      await mkdir(external, { recursive: true });
      await createDirLink(external, join(root, 'workspaces', 'acc_link'));
      expect(catchMdesk(() => resolveAccountPath(root, 'acc_link', 'file.txt')).code).toBe(
        'MD_PATH_ESCAPE',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('sheet 路径与锁路径校验', async () => {
    const root = await makeWorkspace();
    try {
      const sheetDir = join(
        root,
        'workspaces',
        'acc_a',
        'sheets',
        '20260101_120000_abcd',
      );
      await mkdir(sheetDir, { recursive: true });
      expect(sheetRelativePath('20260101_120000_abcd', 'sheet.json')).toBe(
        'sheets/20260101_120000_abcd/sheet.json',
      );
      expect(resolveSheetPath(root, 'acc_a', '20260101_120000_abcd', 'sheet.json')).toBe(
        join(sheetDir, 'sheet.json'),
      );
      expect(sheetLockPath(root, 'acc_a', '20260101_120000_abcd')).toBe(
        join(sheetDir, '.lock'),
      );
      expect(sheetRelativePath('20260101_123', 'sheet.json')).toBe('sheets/20260101_123/sheet.json');
      expect(catchMdesk(() => sheetRelativePath('bad-id', 'sheet.json')).code).toBe(
        'MD_SCHEMA_INVALID',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});