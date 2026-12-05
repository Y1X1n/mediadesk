import { randomBytes } from 'node:crypto';
import { link, open, readFile, rename, unlink, stat } from 'node:fs/promises';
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

type LockAssessment = 'live' | 'stale' | 'unknown';

async function lockFileAgeMs(path: string): Promise<number | undefined> {
  try {
    const metadata = await stat(path);
    return Date.now() - metadata.mtimeMs;
  } catch {
    return undefined;
  }
}

/**
 * 只做保守判定：读不到/stat 失败/存活/不确定一律视为不可回收。
 * 陈旧回收必须在“同一主机进程已退出(ESRCH) 且锁文件 mtime 超过阈值”或
 * “跨主机 created_at 超过阈值”时才成立，避免把活锁误删。
 */
async function assessLock(
  path: string,
  info: LockInfo | undefined,
  staleAfterMs: number,
  now: () => Date,
): Promise<LockAssessment> {
  const age = await lockFileAgeMs(path);
  if (age === undefined) {
    // 文件不存在或暂时不可读（Windows EPERM/EBUSY）：不判陈旧，交由调用方重试。
    return 'unknown';
  }
  if (info === undefined) {
    return age > staleAfterMs ? 'stale' : 'live';
  }
  if (info.hostname === hostname()) {
    try {
      process.kill(info.pid, 0);
      return 'live';
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EPERM') {
        return 'live';
      }
      if (code !== 'ESRCH') {
        return 'unknown';
      }
      // Windows 高并发/PID 复用可能对活进程返回 ESRCH：必须同时超过 stale 窗口。
      return age > staleAfterMs ? 'stale' : 'unknown';
    }
  }
  const created = Date.parse(info.created_at);
  if (Number.isNaN(created)) {
    return 'unknown';
  }
  return now().getTime() - created > staleAfterMs ? 'stale' : 'live';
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

/** 回收 guard：只用于串行化，不承担互斥；fresh guard 直接拒绝，stale guard 清理后重试。 */
async function ensureRecoveryGuard(path: string): Promise<'ready' | 'busy'> {
  const guardPath = `${path}.recover`;
  const guardInfo = newLockInfo('lock recovery', () => new Date());
  const created = await createLockFile(guardPath, guardInfo);
  if (created === 'created') {
    return 'ready';
  }
  if (created === 'transient') {
    return 'busy';
  }
  const age = await lockFileAgeMs(guardPath);
  if (age === undefined) {
    return 'busy';
  }
  if (age > RECOVERY_GUARD_STALE_MS) {
    await unlinkWithRetry(guardPath, 500).catch(() => undefined);
    return 'ready';
  }
  return 'busy';
}

function releaseRecoveryGuard(path: string): Promise<void> {
  return unlinkWithRetry(`${path}.recover`, 500).catch(() => undefined);
}

/** 原子抢占陈旧锁：rename 到唯一回收名；rename 失败说明他人已处理。 */
async function reclaimStaleLock(
  path: string,
  expected: LockInfo | undefined,
  staleAfterMs: number,
  now: () => Date,
): Promise<'reclaimed' | 'lost' | 'skip'> {
  const tomb = `${path}.stale-${process.pid}-${randomBytes(8).toString('hex')}`;
  try {
    await rename(path, tomb);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || isTransientLockError(error)) {
      return 'lost';
    }
    throw toLockError(path, error);
  }
  // 只有持 tomb 的进程能继续；校验内容仍是刚才判定的陈旧锁，否则原子放回。
  const moved = await readLockInfo(tomb);
  const sameOwner =
    (expected === undefined && moved === undefined) ||
    (expected !== undefined &&
      moved !== undefined &&
      moved.pid === expected.pid &&
      moved.hostname === expected.hostname &&
      moved.created_at === expected.created_at &&
      moved.nonce === expected.nonce);
  const stillStale = sameOwner
    ? (await assessLock(tomb, moved, staleAfterMs, now)) === 'stale'
    : false;
  if (!stillStale) {
    // 被并发替换成新锁：原样放回，让新持有者继续持有；放不回则保留 tomb 不删，
    // 避免误删未知持有者的锁文件。
    try {
      await link(tomb, path);
      await unlinkWithRetry(tomb, 500).catch(() => undefined);
    } catch {
      // 目标已被新持有者创建：保留 tomb（唯一名，不影响互斥），绝不覆盖现有锁。
    }
    return 'skip';
  }
  await unlinkWithRetry(tomb, 500).catch(() => undefined);
  return 'reclaimed';
}

/**
 * 获取排他锁：`open('wx')` 是唯一互斥点；陈旧回收用 rename 原子抢占 tomb，
 * 先移动再校验，保证同一时刻只有一个回收者、绝不覆盖活锁。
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
    const assessment = await assessLock(options.path, existing, staleAfterMs, now);
    if (assessment === 'live') {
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
    if (assessment === 'unknown') {
      if (Date.now() >= deadline) {
        throw busyError(options.path, '锁状态无法判定');
      }
      await delay(retryMs);
      retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
      continue;
    }
    // stale：先拿回收 guard（fresh guard 表示他人正在回收），再 rename 原子抢占。
    const guard = await ensureRecoveryGuard(options.path);
    if (guard === 'busy') {
      if (Date.now() >= deadline) {
        throw busyError(options.path, '锁回收等待超时');
      }
      await delay(retryMs);
      retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
      continue;
    }
    try {
      // 持 guard 后重读：若已被其他回收者替换为新锁，放弃本次回收。
      const latest = await readLockInfo(options.path);
      if ((await assessLock(options.path, latest, staleAfterMs, now)) !== 'stale') {
        continue;
      }
      const reclaimed = await reclaimStaleLock(options.path, latest, staleAfterMs, now);
      if (reclaimed === 'reclaimed') {
        recovered = true;
      }
    } finally {
      await releaseRecoveryGuard(options.path);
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