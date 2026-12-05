import { randomBytes } from 'node:crypto';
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
  /** 本次持锁随机身份；固定时钟下也用于区分不同持有者。 */
  nonce?: string;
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
  /** Windows 瞬时占用（EPERM/EBUSY/EACCES）的退避上限，默认 5 秒。 */
  retryTimeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
}

const DEFAULT_STALE_MS = 10 * 60 * 1000;
const RECOVERY_GUARD_STALE_MS = 10 * 60 * 1000;
const DEFAULT_BUSY_RETRY_MS = 5_000;
const RETRY_INITIAL_MS = 5;
const RETRY_MAX_MS = 50;
const TRANSIENT_LOCK_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

function isTransientLockError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === 'string' && TRANSIENT_LOCK_CODES.has(code);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function busyError(path: string, message: string): MdeskError {
  return new MdeskError('MD_LOCK_BUSY', message, {
    remediation: '等待其他进程释放锁后重试',
    details: { lock: basename(path) },
  });
}

async function unlinkWithRetry(path: string, timeoutMs = DEFAULT_BUSY_RETRY_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let retryMs = RETRY_INITIAL_MS;
  for (;;) {
    try {
      await unlink(path);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      if (!isTransientLockError(error) || Date.now() >= deadline) {
        throw toLockError(path, error);
      }
      await delay(retryMs);
      retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
    }
  }
}

/** 只把 open('wx') 的瞬时错误视为占用；写入失败会清理自己刚创建的文件，避免孤儿锁。 */
async function createLockFile(
  path: string,
  info: LockInfo,
): Promise<'created' | 'exists' | 'transient'> {
  let handle;
  try {
    handle = await open(path, 'wx', 0o600);
  } catch (error) {
    if (isTransientLockError(error)) {
      return 'transient';
    }
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return 'exists';
    }
    throw toLockError(path, error);
  }
  let writeError: unknown;
  try {
    await handle.writeFile(`${JSON.stringify(info)}` + String.fromCharCode(10), 'utf8');
  } catch (error) {
    writeError = error;
  }
  try {
    await handle.close();
  } catch (error) {
    writeError ??= error;
  }
  if (writeError !== undefined) {
    await unlinkWithRetry(path, 500).catch(() => undefined);
    if (isTransientLockError(writeError)) {
      return 'transient';
    }
    throw toLockError(path, writeError);
  }
  return 'created';
}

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
      typeof parsed.command !== 'string' ||
      (parsed.nonce !== undefined && typeof parsed.nonce !== 'string')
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
        // Windows 在高并发/短命进程下可能对仍存活进程返回 ESRCH；
        // 只有锁文件实际超过 stale 窗口才允许回收，避免误删活跃持有者。
        try {
          const metadata = await stat(path);
          return Date.now() - metadata.mtimeMs > staleAfterMs;
        } catch {
          return true;
        }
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

function newLockInfo(command: string, now: () => Date): LockInfo {
  return {
    pid: process.pid,
    hostname: hostname(),
    created_at: now().toISOString(),
    command,
    nonce: randomBytes(16).toString('hex'),
  };
}

/** 旧格式锁没有 nonce；新锁释放必须匹配随机 nonce，避免固定时钟/同 PID 误删。 */
function isSameLockOwner(existing: LockInfo, info: LockInfo): boolean {
  if (info.nonce !== undefined) {
    return existing.nonce === info.nonce;
  }
  return (
    existing.pid === info.pid &&
    existing.hostname === info.hostname &&
    existing.created_at === info.created_at
  );
}

/** 用独立 guard 串行化陈旧锁回收，防止两个回收者重复 unlink 掉新持有者。 */
async function acquireRecoveryGuard(
  path: string,
  deadline: number,
): Promise<LockHandle | undefined> {
  const guardPath = `${path}.recover`;
  const info = newLockInfo('lock recovery', () => new Date());
  let retryMs = RETRY_INITIAL_MS;
  for (;;) {
    const result = await createLockFile(guardPath, info);
    if (result === 'created') {
      return {
        path: guardPath,
        info,
        recovered: false,
        release: async () => {
          await releaseLock(guardPath, info);
        },
      };
    }
    if (result === 'transient') {
      if (Date.now() >= deadline) {
        return undefined;
      }
      await delay(retryMs);
      retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
      continue;
    }
    try {
      const metadata = await stat(guardPath);
      if (Date.now() - metadata.mtimeMs > RECOVERY_GUARD_STALE_MS) {
        await unlinkWithRetry(guardPath, 500);
      }
    } catch {
      // 已被其他进程回收。
    }
    return undefined;
  }
}

/**
 * 获取排他锁；`open(..., "wx")` 创建，进程存活不回收，陈旧锁回收并 warning。
 */
export async function acquireLock(options: AcquireLockOptions): Promise<LockHandle> {
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_MS;
  const now = options.now ?? (() => new Date());
  const deadline = Date.now() + (options.retryTimeoutMs ?? DEFAULT_BUSY_RETRY_MS);
  let retryMs = RETRY_INITIAL_MS;
  let recovered = false;
  const info = newLockInfo(options.command, now);

  for (;;) {
    const result = await createLockFile(options.path, info);
    if (result === 'created') {
      return {
        path: options.path,
        info,
        recovered,
        release: async () => {
          await releaseLock(options.path, info);
        },
      };
    }
    if (result === 'transient') {
      if (Date.now() >= deadline) {
        throw busyError(options.path, '锁瞬时占用超时');
      }
      await delay(retryMs);
      retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
      continue;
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
    if (Date.now() >= deadline) {
      throw busyError(options.path, '锁回收等待超时');
    }
    const guard = await acquireRecoveryGuard(options.path, deadline);
    if (guard === undefined) {
      await delay(retryMs);
      retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
      continue;
    }
    try {
      // 持 guard 后重读，只有仍是陈旧锁才删除；若已被替换为新锁则交给下一轮 busy 判断。
      const latest = await readLockInfo(options.path);
      if (!(await isLockStale(options.path, latest, staleAfterMs, now))) {
        continue;
      }
      recovered = true;
      await unlinkWithRetry(options.path, Math.max(1, deadline - Date.now()));
    } finally {
      await guard.release().catch(() => undefined);
    }
  }
}

async function releaseLock(path: string, info: LockInfo): Promise<void> {
  const existing = await readLockInfo(path);
  if (existing !== undefined && isSameLockOwner(existing, info)) {
    await unlinkWithRetry(path).catch(() => undefined);
  }
}

export function acquireAccountLock(options: {
  root: string;
  accountId: string;
  command: string;
  staleAfterMs?: number | undefined;
  retryTimeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
}): Promise<LockHandle> {
  return acquireLock({
    path: accountLockPath(options.root, options.accountId),
    command: options.command,
    staleAfterMs: options.staleAfterMs,
    retryTimeoutMs: options.retryTimeoutMs,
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