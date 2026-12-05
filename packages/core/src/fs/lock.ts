import { open, readFile, unlink, stat } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename } from 'node:path';
import { MdeskError } from '../errors.js';
import { accountLockPath, sheetLockPath } from './path-guard.js';

export interface LockInfo {
  pid: number;
  hostname: string;
  created_at: string;
  command: string;
}

export interface LockHandle {
  path: string;
  info: LockInfo;
  /** 是否回收了陈旧锁。 */
  recovered: boolean;
  release(): Promise<void>;
}

export interface AcquireLockOptions {
  path: string;
  command: string;
  /** 无法判断存活时的陈旧阈值，默认 10 分钟。 */
  staleAfterMs?: number | undefined;
  now?: (() => Date) | undefined;
}

const DEFAULT_STALE_MS = 10 * 60 * 1000;

function toLockError(path: string, error: unknown): MdeskError {
  return new MdeskError('MD_IO_ATOMIC', '锁文件操作失败', {
    cause: error,
    remediation: '检查目标目录权限后重试',
    details: { lock: basename(path) },
  });
}

async function readLockInfo(path: string): Promise<LockInfo | undefined> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<LockInfo>;
    if (
      typeof parsed.pid !== 'number' ||
      typeof parsed.hostname !== 'string' ||
      typeof parsed.created_at !== 'string' ||
      typeof parsed.command !== 'string'
    ) {
      return undefined;
    }
    return parsed as LockInfo;
  } catch {
    return undefined;
  }
}

async function isLockStale(
  path: string,
  info: LockInfo | undefined,
  staleAfterMs: number,
  now: () => Date,
): Promise<boolean> {
  if (info === undefined) {
    try {
      const metadata = await stat(path);
      return now().getTime() - metadata.mtimeMs > staleAfterMs;
    } catch {
      return true;
    }
  }
  if (info.hostname === hostname()) {
    try {
      process.kill(info.pid, 0);
      return false;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ESRCH') {
        return true;
      }
      if (code === 'EPERM') {
        return false;
      }
    }
  }
  const created = Date.parse(info.created_at);
  if (Number.isNaN(created)) {
    return true;
  }
  return now().getTime() - created > staleAfterMs;
}

/**
 * 获取排他锁；`open(..., "wx")` 创建，进程存活不回收，陈旧锁回收并 warning。
 */
export async function acquireLock(options: AcquireLockOptions): Promise<LockHandle> {
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_MS;
  const now = options.now ?? (() => new Date());
  let recovered = false;
  const info: LockInfo = {
    pid: process.pid,
    hostname: hostname(),
    created_at: now().toISOString(),
    command: options.command,
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const handle = await open(options.path, 'wx', 0o600);
      try {
        await handle.writeFile(`${JSON.stringify(info)}\n`, 'utf8');
      } finally {
        await handle.close();
      }
      return {
        path: options.path,
        info,
        recovered,
        release: async () => {
          await releaseLock(options.path, info);
        },
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') {
        throw toLockError(options.path, error);
      }
      const existing = await readLockInfo(options.path);
      if (!(await isLockStale(options.path, existing, staleAfterMs, now))) {
        throw new MdeskError('MD_LOCK_BUSY', '锁被占用', {
          remediation: '等待其他进程释放锁后重试',
          details: {
            lock: basename(options.path),
            heldBy: existing?.command,
            pid: existing?.pid,
            hostname: existing?.hostname,
            created_at: existing?.created_at,
          },
        });
      }
      recovered = true;
      try {
        await unlink(options.path);
      } catch {
        // 已被其他进程回收。
      }
    }
  }
  throw new MdeskError('MD_LOCK_BUSY', '锁重复占用', {
    remediation: '等待其他进程释放锁后重试',
    details: { lock: basename(options.path) },
  });
}

async function releaseLock(path: string, info: LockInfo): Promise<void> {
  const existing = await readLockInfo(path);
  if (
    existing !== undefined &&
    existing.pid === info.pid &&
    existing.hostname === info.hostname &&
    existing.created_at === info.created_at
  ) {
    try {
      await unlink(path);
    } catch {
      // 已释放。
    }
  }
}

export function acquireAccountLock(options: {
  root: string;
  accountId: string;
  command: string;
  staleAfterMs?: number | undefined;
  now?: (() => Date) | undefined;
}): Promise<LockHandle> {
  return acquireLock({
    path: accountLockPath(options.root, options.accountId),
    command: options.command,
    staleAfterMs: options.staleAfterMs,
    now: options.now,
  });
}

export function acquireSheetLock(options: {
  root: string;
  accountId: string;
  sheetId: string;
  command: string;
  staleAfterMs?: number | undefined;
  now?: (() => Date) | undefined;
}): Promise<LockHandle> {
  return acquireLock({
    path: sheetLockPath(options.root, options.accountId, options.sheetId),
    command: options.command,
    staleAfterMs: options.staleAfterMs,
    now: options.now,
  });
}