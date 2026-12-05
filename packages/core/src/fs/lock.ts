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
  /** 同主机确认 PID 退出后的回收宽限，默认 2 秒。 */
  deadGraceMs?: number | undefined;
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

export type LockAssessment = 'live' | 'stale' | 'unknown';

export type LockAssessmentReason =
  | 'missing'
  | 'same-host-alive'
  | 'same-host-dead'
  | 'same-host-dead-grace'
  | 'other-host-fresh'
  | 'other-host-stale'
  | 'invalid-info-fresh'
  | 'invalid-info-stale';

export interface EvaluateLockOptions {
  /** 异主机/无法判定时的陈旧阈值，默认 10 分钟。 */
  staleAfterMs?: number | undefined;
  /** 同主机确认 PID 已退出后的短宽限，默认 2s（避免与刚创建/刚退出进程竞态）。 */
  deadGraceMs?: number | undefined;
  now?: (() => Date) | undefined;
}

export interface LockEvaluation {
  state: LockAssessment;
  reason: LockAssessmentReason;
  info: LockInfo | undefined;
  /** 锁文件 mtime 龄（ms）；文件不可读时为 undefined。 */
  ageMs: number | undefined;
}

const DEFAULT_DEAD_GRACE_MS = 2_000;
const PID_PROBE_ATTEMPTS = 3;
const PID_PROBE_INTERVAL_MS = 50;

async function lockFileAgeMs(path: string): Promise<number | undefined> {
  try {
    const metadata = await stat(path);
    return Date.now() - metadata.mtimeMs;
  } catch {
    return undefined;
  }
}

/** 同主机 PID 探活：ESRCH 重试 3 次（50ms），防 Windows 误报；EPERM/EACCES 视为存活。 */
async function probeSameHostPid(pid: number): Promise<'alive' | 'dead' | 'unknown'> {
  for (let attempt = 0; attempt < PID_PROBE_ATTEMPTS; attempt += 1) {
    try {
      process.kill(pid, 0);
      return 'alive';
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EPERM' || code === 'EACCES') {
        return 'alive';
      }
      if (code !== 'ESRCH') {
        return 'unknown';
      }
      if (attempt < PID_PROBE_ATTEMPTS - 1) {
        await delay(PID_PROBE_INTERVAL_MS);
      }
    }
  }
  return 'dead';
}

/**
 * 统一锁判定（acquireLock 与 doctor 共用）：
 * - 同主机 PID 存活 → 绝不回收（无论锁龄）。
 * - 同主机 PID 确认退出 → 超过短宽限（默认 2s）即回收。
 * - 异主机 → 仅 mtime 超过 staleAfterMs（默认 10min）。
 * - 读不到/信息缺失 → 保守：未超窗视为 live，超窗才 stale。
 */
export async function evaluateLock(
  path: string,
  options: EvaluateLockOptions = {},
): Promise<LockEvaluation> {
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_MS;
  const deadGraceMs = options.deadGraceMs ?? DEFAULT_DEAD_GRACE_MS;
  const ageMs = await lockFileAgeMs(path);
  if (ageMs === undefined) {
    return { state: 'unknown', reason: 'missing', info: undefined, ageMs };
  }
  const info = await readLockInfo(path);
  if (info === undefined) {
    return ageMs > staleAfterMs
      ? { state: 'stale', reason: 'invalid-info-stale', info, ageMs }
      : { state: 'live', reason: 'invalid-info-fresh', info, ageMs };
  }
  if (info.hostname === hostname()) {
    const probe = await probeSameHostPid(info.pid);
    if (probe === 'alive') {
      return { state: 'live', reason: 'same-host-alive', info, ageMs };
    }
    if (probe === 'unknown') {
      return { state: 'unknown', reason: 'same-host-alive', info, ageMs };
    }
    return ageMs >= deadGraceMs
      ? { state: 'stale', reason: 'same-host-dead', info, ageMs }
      : { state: 'unknown', reason: 'same-host-dead-grace', info, ageMs };
  }
  const created = Date.parse(info.created_at);
  const baseAge = Number.isNaN(created) ? ageMs : Math.max(ageMs, (options.now?.() ?? new Date()).getTime() - created);
  return baseAge > staleAfterMs
    ? { state: 'stale', reason: 'other-host-stale', info, ageMs }
    : { state: 'live', reason: 'other-host-fresh', info, ageMs };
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
    ? (await evaluateLock(tomb, { staleAfterMs, now })).state === 'stale'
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
    const evaluation = await evaluateLock(options.path, {
      staleAfterMs,
      ...(options.deadGraceMs === undefined ? {} : { deadGraceMs: options.deadGraceMs }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    const existing = evaluation.info;
    if (evaluation.state === 'live') {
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
    if (evaluation.state === 'unknown') {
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
      const latest = await evaluateLock(options.path, {
        staleAfterMs,
        ...(options.deadGraceMs === undefined ? {} : { deadGraceMs: options.deadGraceMs }),
        ...(options.now === undefined ? {} : { now: options.now }),
      });
      if (latest.state !== 'stale') {
        continue;
      }
      const reclaimed = await reclaimStaleLock(options.path, latest.info, staleAfterMs, now);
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
  deadGraceMs?: number | undefined;
  now?: (() => Date) | undefined;
}): Promise<LockHandle> {
  return acquireLock({
    path: accountLockPath(options.root, options.accountId),
    command: options.command,
    ...(options.deadGraceMs === undefined ? {} : { deadGraceMs: options.deadGraceMs }),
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
  retryTimeoutMs?: number | undefined;
  deadGraceMs?: number | undefined;
  now?: (() => Date) | undefined;
}): Promise<LockHandle> {
  return acquireLock({
    path: sheetLockPath(options.root, options.accountId, options.sheetId),
    command: options.command,
    ...(options.deadGraceMs === undefined ? {} : { deadGraceMs: options.deadGraceMs }),
    staleAfterMs: options.staleAfterMs,
    retryTimeoutMs: options.retryTimeoutMs,
    now: options.now,
  });
}