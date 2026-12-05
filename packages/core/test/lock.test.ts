import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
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
      const lock = JSON.parse(await readFile(handle.path, 'utf8')) as {
        pid: number;
        hostname: string;
        command: string;
        nonce: string;
      };
      expect(lock.pid).toBe(process.pid);
      expect(lock.hostname).toBe(hostname());
      expect(lock.command).toBe('test');
      expect(lock.nonce).toMatch(/^[a-f0-9]{32}$/);
      expect(handle.info.nonce).toBe(lock.nonce);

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
      const aged = new Date(Date.now() - 60 * 60 * 1000);
      await utimes(path, aged, aged);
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
      const agedAgain = new Date(Date.now() - 60 * 60 * 1000);
      await utimes(path, agedAgain, agedAgain);
      const handle = await acquireAccountLock({ root, accountId: 'acc_a', command: 'test' });
      expect(handle.recovered).toBe(true);
      await handle.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('锁身份与陈旧回收回归', () => {
  const FIXED_NOW = () => new Date('2026-01-02T00:00:00.000Z');

  it('固定时钟 15 次隔离获取的 nonce 均不同，释放后可重新获取', async () => {
    const root = await makeWorkspace();
    try {
      const nonces = new Set<string>();
      for (let index = 0; index < 15; index += 1) {
        const handle = await acquireAccountLock({
          root,
          accountId: 'acc_a',
          command: 'same-command',
          now: FIXED_NOW,
        });
        expect(handle.info.nonce).toMatch(/^[a-f0-9]{32}$/);
        nonces.add(handle.info.nonce as string);
        await handle.release();
      }
      expect(nonces.size).toBe(15);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('固定时钟下旧 recovered handle 不会删除新持有者锁', async () => {
    const root = await makeWorkspace();
    const path = accountLockPath(root, 'acc_a');
    try {
      await writeLock(path, {
        pid: 999999,
        hostname: hostname(),
        created_at: FIXED_NOW().toISOString(),
        command: 'dead',
      });
      const agedFirst = new Date(Date.now() - 60 * 60 * 1000);
      await utimes(path, agedFirst, agedFirst);
      const first = await acquireAccountLock({
        root,
        accountId: 'acc_a',
        command: 'same-command',
        now: FIXED_NOW,
      });
      expect(first.recovered).toBe(true);
      await first.release();

      const second = await acquireAccountLock({
        root,
        accountId: 'acc_a',
        command: 'same-command',
        now: FIXED_NOW,
      });
      expect(second.info.nonce).not.toBe(first.info.nonce);
      await first.release();
      const stillHeld = JSON.parse(await readFile(path, 'utf8')) as { nonce: string };
      expect(stillHeld.nonce).toBe(second.info.nonce);
      await expect(
        acquireAccountLock({
          root,
          accountId: 'acc_a',
          command: 'same-command',
          now: FIXED_NOW,
        }),
      ).rejects.toMatchObject({ code: 'MD_LOCK_BUSY' });
      await second.release();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('陈旧回收 guard 占用时不误删；guard 超时后可回收', async () => {
    const root = await makeWorkspace();
    const path = accountLockPath(root, 'acc_a');
    const guardPath = `${path}.recover`;
    try {
      await writeLock(path, {
        pid: 999999,
        hostname: hostname(),
        created_at: FIXED_NOW().toISOString(),
        command: 'dead',
      });
      const agedGuard = new Date(Date.now() - 60 * 60 * 1000);
      await utimes(path, agedGuard, agedGuard);
      await writeFile(guardPath, 'busy', 'utf8');
      await expect(
        acquireAccountLock({
          root,
          accountId: 'acc_a',
          command: 'waiter',
          staleAfterMs: 1_000,
          retryTimeoutMs: 100,
          now: FIXED_NOW,
        }),
      ).rejects.toMatchObject({ code: 'MD_LOCK_BUSY' });
      const stillStale = JSON.parse(await readFile(path, 'utf8')) as { pid: number };
      expect(stillStale.pid).toBe(999999);

      const old = new Date(Date.now() - 20 * 60 * 1000);
      await utimes(guardPath, old, old);
      const handle = await acquireAccountLock({
        root,
        accountId: 'acc_a',
        command: 'recoverer',
        staleAfterMs: 1_000,
        retryTimeoutMs: 500,
        now: FIXED_NOW,
      });
      expect(handle.recovered).toBe(true);
      await handle.release();
      expect(await readFile(guardPath, 'utf8').catch(() => undefined)).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 15_000);

  it('8 个进程 × 5 轮固定时钟串行临界区，计数不丢', async () => {
    const root = await makeWorkspace();
    const lockUrl = new URL('../dist/fs/lock.js', import.meta.url).href;
    const script = `
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { acquireAccountLock } from ${JSON.stringify(lockUrl)};
const root = process.env.MDESK_LOCK_ROOT;
const counter = root + '/mp-counter.txt';
const active = root + '/mp-active.txt';
const deadline = Date.now() + 50_000;
for (let round = 0; round < 5; round += 1) {
  for (;;) {
    try {
      const handle = await acquireAccountLock({
        root,
        accountId: 'acc_a',
        command: 'mp',
        now: () => new Date('2026-01-02T00:00:00.000Z'),
      });
      for (;;) {
        try {
          await writeFile(active, String(process.pid), { encoding: 'utf8', flag: 'wx' });
          break;
        } catch (error) {
          if (error.code === 'EEXIST') {
            console.error('OVERLAP');
            process.exit(4);
          }
          if (
            error.code === 'EPERM' ||
            error.code === 'EBUSY' ||
            error.code === 'EACCES'
          ) {
            await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
            continue;
          }
          throw error;
        }
      }
      let current = 0;
      try {
        current = Number(await readFile(counter, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
      await writeFile(counter, String(current + 1), 'utf8');
      await unlink(active);
      await handle.release();
      break;
    } catch (error) {
      if (error.code !== 'MD_LOCK_BUSY') {
        console.error(error);
        process.exit(2);
      }
      if (Date.now() > deadline) process.exit(3);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 2));
    }
  }
}
process.exit(0);
`;
    const workers = Array.from(
      { length: 8 },
      () =>
        new Promise<{ code: number | null; stderr: string }>((resolve) => {
          const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
            env: { ...process.env, MDESK_LOCK_ROOT: root },
            windowsHide: true,
          });
          let stderr = '';
          child.stderr.setEncoding('utf8');
          child.stderr.on('data', (chunk: string) => {
            stderr += chunk;
          });
          child.on('close', (code) => resolve({ code, stderr }));
        }),
    );
    try {
      const results = await Promise.all(workers);
      expect(results.map((result) => result.code), results.map((result) => result.stderr).join('\n')).toEqual(
        Array.from({ length: 8 }, () => 0),
      );
      expect(Number(await readFile(join(root, 'mp-counter.txt'), 'utf8'))).toBe(40);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
