import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireAccountLock, acquireSheetLock, type LockHandle } from '../src/fs/lock.js';
import { accountLockPath, sheetLockPath } from '../src/fs/path-guard.js';

async function makeWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-lock-'));
  await mkdir(join(root, 'workspaces', 'acc_a', 'sheets', '20260101_120000_abcd'), { recursive: true });
  return root;
}

async function writeLock(path: string, info: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(info)}\n`, 'utf8');
}

describe('文件锁', () => {
  it('账号锁：创建、重复占用、释放后重试', async () => {
    const root = await makeWorkspace();
    try {
      const handle = await acquireAccountLock({ root, accountId: 'acc_a', command: 'test' });
      expect(handle.path).toBe(accountLockPath(root, 'acc_a'));
      expect(handle.recovered).toBe(false);
      const lock = JSON.parse(await readFile(handle.path, 'utf8')) as { pid: number; hostname: string; command: string };
      expect(lock.pid).toBe(process.pid);
      expect(lock.hostname).toBe(hostname());
      expect(lock.command).toBe('test');

      await expect(acquireAccountLock({ root, accountId: 'acc_a', command: 'test' })).rejects.toMatchObject({
        code: 'MD_LOCK_BUSY',
        exitCode: 4,
      });

      await handle.release();
      const again = await acquireAccountLock({ root, accountId: 'acc_a', command: 'test' });
      await again.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('制片单锁：路径正确', async () => {
    const root = await makeWorkspace();
    try {
      const handle = await acquireSheetLock({
        root,
        accountId: 'acc_a',
        sheetId: '20260101_120000_abcd',
        command: 'sheet',
      });
      expect(handle.path).toBe(sheetLockPath(root, 'acc_a', '20260101_120000_abcd'));
      await handle.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('存活进程的锁不回收', async () => {
    const root = await makeWorkspace();
    const path = accountLockPath(root, 'acc_a');
    try {
      await writeLock(path, {
        pid: process.pid,
        hostname: hostname(),
        created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        command: 'test',
      });
      await expect(acquireAccountLock({ root, accountId: 'acc_a', command: 'test' })).rejects.toMatchObject({
        code: 'MD_LOCK_BUSY',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('死进程的陈旧锁被回收', async () => {
    const root = await makeWorkspace();
    const path = accountLockPath(root, 'acc_a');
    try {
      await writeLock(path, {
        pid: 999999,
        hostname: hostname(),
        created_at: new Date().toISOString(),
        command: 'dead',
      });
      const handle = await acquireAccountLock({ root, accountId: 'acc_a', command: 'test' });
      expect(handle.recovered).toBe(true);
      await handle.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('外部主机新鲜锁占用，陈旧锁回收', async () => {
    const root = await makeWorkspace();
    const path = accountLockPath(root, 'acc_a');
    try {
      await writeLock(path, {
        pid: 12345,
        hostname: 'other-host',
        created_at: new Date().toISOString(),
        command: 'other',
      });
      await expect(
        acquireAccountLock({ root, accountId: 'acc_a', command: 'test', staleAfterMs: 10_000 }),
      ).rejects.toMatchObject({ code: 'MD_LOCK_BUSY' });

      await writeLock(path, {
        pid: 12345,
        hostname: 'other-host',
        created_at: new Date(Date.now() - 20_000).toISOString(),
        command: 'other',
      });
      const handle = await acquireAccountLock({ root, accountId: 'acc_a', command: 'test', staleAfterMs: 10_000 });
      expect(handle.recovered).toBe(true);
      await handle.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('并发获取只有一个成功', async () => {
    const root = await makeWorkspace();
    try {
      const results = await Promise.allSettled([
        acquireAccountLock({ root, accountId: 'acc_a', command: 'a' }),
        acquireAccountLock({ root, accountId: 'acc_a', command: 'b' }),
      ]);
      const fulfilled = results.filter(
        (result): result is PromiseFulfilledResult<LockHandle> => result.status === 'fulfilled',
      );
      const rejected = results.filter((result) => result.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      await fulfilled[0]!.value.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('损坏的锁文件：新鲜时占用，超时后回收', async () => {
    const root = await makeWorkspace();
    const path = accountLockPath(root, 'acc_a');
    try {
      await writeFile(path, 'not-json', 'utf8');
      await expect(acquireAccountLock({ root, accountId: 'acc_a', command: 'test' })).rejects.toMatchObject({
        code: 'MD_LOCK_BUSY',
      });
      const old = new Date(Date.now() - 60_000);
      await utimes(path, old, old);
      const corruptStale = await acquireAccountLock({
        root,
        accountId: 'acc_a',
        command: 'test',
        staleAfterMs: 1_000,
      });
      expect(corruptStale.recovered).toBe(true);
      await corruptStale.release();

      await writeLock(path, { pid: 999999, hostname: hostname(), created_at: new Date(0).toISOString(), command: 'x' });
      const handle = await acquireAccountLock({ root, accountId: 'acc_a', command: 'test' });
      expect(handle.recovered).toBe(true);
      await handle.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});