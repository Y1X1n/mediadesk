import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  MdeskError,
  acquireLock,
  atomicWriteJson,
  resolveAppStateDir,
  type LockHandle,
} from '@mediadesk/core';
import { ASR_BUDGET, asrError } from './errors.js';

export interface AsrBudgetOptions {
  appDir?: string;
  /** 测试/批处理可覆盖账本路径；默认 appDir/budget/asr-YYYY-MM-DD.json。 */
  ledgerPath?: string;
  now?: () => Date;
  dailyLimitMinutes: number;
  lockWaitMs?: number;
}

export interface AsrBudgetUsageEntry {
  at: string;
  task: 'asr';
  provider: string;
  model: string;
  minutes: number;
  audio_duration_ms: number;
  bytes: number;
  checksum: string;
}

export interface AsrBudgetLedger {
  schema_version: 1;
  date: string;
  daily_limit_minutes: number;
  used_minutes: number;
  usage: AsrBudgetUsageEntry[];
}

export interface AsrBudgetUsageInput {
  provider: string;
  model: string;
  minutes: number;
  durationMs: number;
  bytes: number;
  checksum: string;
}

function localDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function roundMinutes(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function asrBudgetLedgerPath(options: AsrBudgetOptions): string {
  if (options.ledgerPath !== undefined) {
    return options.ledgerPath;
  }
  const now = options.now?.() ?? new Date();
  const appDir = options.appDir ?? resolveAppStateDir();
  return join(appDir, 'budget', `asr-${localDate(now)}.json`);
}

export function estimatedAsrMinutes(durationMs: number): number {
  return Math.max(1, Math.ceil(durationMs / 60_000));
}

function parseLedger(raw: unknown, date: string, limitMinutes: number): AsrBudgetLedger {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'ASR 预算账本格式非法', {
      remediation: '检查 ~/.mediadesk/budget 下的 ASR 账本文件',
      details: { date },
    });
  }
  const value = raw as Record<string, unknown>;
  const used = typeof value['used_minutes'] === 'number' ? value['used_minutes'] : 0;
  const usage = Array.isArray(value['usage']) ? (value['usage'] as AsrBudgetUsageEntry[]) : [];
  return {
    schema_version: 1,
    date,
    daily_limit_minutes: limitMinutes,
    used_minutes: used,
    usage,
  };
}

async function readLedger(options: AsrBudgetOptions): Promise<AsrBudgetLedger> {
  const now = options.now?.() ?? new Date();
  const date = localDate(now);
  const path = asrBudgetLedgerPath(options);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        schema_version: 1,
        date,
        daily_limit_minutes: options.dailyLimitMinutes,
        used_minutes: 0,
        usage: [],
      };
    }
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'ASR 预算账本不是合法 JSON', {
      cause: error,
      remediation: '检查 ASR 预算账本文件',
      details: { date },
    });
  }
  return parseLedger(raw, date, options.dailyLimitMinutes);
}

/** 请求前按分钟检查；超限拒绝，不静默降级。 */
export async function assertAsrBudgetAvailable(
  options: AsrBudgetOptions,
  estimatedMinutes: number,
): Promise<{ usedMinutes: number; limitMinutes: number; ledgerPath: string }> {
  const ledger = await readLedger(options);
  const next = roundMinutes(ledger.used_minutes + estimatedMinutes);
  if (next > options.dailyLimitMinutes) {
    throw asrError(ASR_BUDGET, '超出当日 ASR 分钟预算', {
      remediation: '调整 providers.json budget_guard.daily_asr_minutes 或等待次日重置',
      details: {
        used_minutes: ledger.used_minutes,
        estimated_minutes: estimatedMinutes,
        daily_limit_minutes: options.dailyLimitMinutes,
        date: ledger.date,
      },
    });
  }
  return {
    usedMinutes: ledger.used_minutes,
    limitMinutes: options.dailyLimitMinutes,
    ledgerPath: asrBudgetLedgerPath(options),
  };
}

/**
 * 写入 ASR 分钟账本：预算锁内重读检查 + 原子写，避免并发超额。
 * 账本只记录元数据，不记录音频、正文或密钥。
 */
export async function recordAsrUsage(
  options: AsrBudgetOptions,
  usage: AsrBudgetUsageInput,
): Promise<AsrBudgetLedger> {
  const lockPath = join(
    options.appDir ?? resolveAppStateDir(),
    'budget',
    '.asr.lock',
  );
  await mkdir(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + (options.lockWaitMs ?? 5000);
  let lock: LockHandle | undefined;
  for (;;) {
    try {
      lock = await acquireLock({
        path: lockPath,
        command: 'asr record',
        ...(options.now === undefined ? {} : { now: options.now }),
      });
      break;
    } catch (error) {
      if (
        !(error instanceof MdeskError) ||
        error.code !== 'MD_LOCK_BUSY' ||
        Date.now() >= deadline
      ) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
    }
  }
  try {
    const ledger = await readLedger(options);
    const minutes = roundMinutes(usage.minutes);
    const nextUsed = roundMinutes(ledger.used_minutes + minutes);
    if (nextUsed > options.dailyLimitMinutes) {
      throw asrError(ASR_BUDGET, '本次 ASR 将超出当日分钟预算', {
        remediation: '降低音频时长或调整 budget_guard.daily_asr_minutes',
        details: {
          used_minutes: ledger.used_minutes,
          minutes,
          daily_limit_minutes: options.dailyLimitMinutes,
          date: ledger.date,
        },
      });
    }
    const now = options.now?.() ?? new Date();
    const next: AsrBudgetLedger = {
      ...ledger,
      daily_limit_minutes: options.dailyLimitMinutes,
      used_minutes: nextUsed,
      usage: [
        ...ledger.usage,
        {
          at: now.toISOString(),
          task: 'asr',
          provider: usage.provider,
          model: usage.model,
          minutes,
          audio_duration_ms: usage.durationMs,
          bytes: usage.bytes,
          checksum: usage.checksum,
        },
      ],
    };
    await atomicWriteJson(asrBudgetLedgerPath(options), next);
    return next;
  } finally {
    await lock.release().catch(() => undefined);
  }
}
