import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  acquireLock,
  atomicWriteJson,
  resolveAppStateDir,
  type LockHandle,
} from '@mediadesk/core';
import { DS_TOOLS_BUDGET, dsToolsError } from './errors.js';

export type ToolBudgetKind = 'asr_minutes' | 'tts_chars' | 'ocr_pages' | 'search_calls' | 'fetch_calls';

export interface ToolBudgetLimits {
  asr_minutes: number;
  tts_chars: number;
  ocr_pages: number;
  search_calls: number;
  fetch_calls: number;
}

export interface ToolBudgetReservation {
  reservation_id: string;
  kind: ToolBudgetKind;
  amount: number;
  created_at: string;
  /** 脱敏调用标签（工具名/模型），用于结算用量记录。 */
  label: string;
}

export interface ToolBudgetUsageEntry {
  at: string;
  kind: ToolBudgetKind;
  amount: number;
  /** 脱敏标签（如 tool 名/模型），不含正文。 */
  label: string;
}

export interface ToolBudgetLedger {
  schema_version: 1;
  date: string;
  limits: ToolBudgetLimits;
  used: Record<ToolBudgetKind, number>;
  cny_by_tool: Record<string, number>;
  reservations: ToolBudgetReservation[];
  usage: ToolBudgetUsageEntry[];
}

export interface ToolBudgetOptions {
  appDir?: string;
  ledgerPath?: string;
  now?: () => Date;
  limits: ToolBudgetLimits;
  lockWaitMs?: number;
  /** 预留超时回收阈值，默认 15 分钟。 */
  reservationTtlMs?: number;
}

export const DEFAULT_RESERVATION_TTL_MS = 15 * 60 * 1000;

/** 官方刊例价（2026-12-07 核验）：TTS 3 元/万字符，限时 5 折 1.5 元。 */
export const TTS_CNY_PER_10K_CHARS = 3;
export const TTS_DISCOUNT_CNY_PER_10K_CHARS = 1.5;
/** 官方刊例价：OCR 1.5 元/千页。 */
export const OCR_CNY_PER_1000_PAGES = 1.5;
/** 官方刊例价：Search/Fetch 各 5 元/千次成功（2026-12-07 核验）。 */
export const SEARCH_CNY_PER_1000_CALLS = 5;
export const FETCH_CNY_PER_1000_CALLS = 5;

export const TOOL_UNIT_PRICE = {
  /** 元/分钟。 */
  asr_cny_per_minute: 0.78 / 60,
  /** 元/字符（按官方 TTS 3 元/万字符折算，账本按刊例价）。 */
  tts_cny_per_char: TTS_CNY_PER_10K_CHARS / 10_000,
  /** 元/页（官方 OCR 1.5 元/千页）。 */
  ocr_cny_per_page: OCR_CNY_PER_1000_PAGES / 1_000,
  /** 元/次成功请求（Search/Fetch 各 5 元/千次成功）。 */
  search_cny_per_call: SEARCH_CNY_PER_1000_CALLS / 1_000,
  fetch_cny_per_call: FETCH_CNY_PER_1000_CALLS / 1_000,
} as const;

const KINDS: ToolBudgetKind[] = ['asr_minutes', 'tts_chars', 'ocr_pages', 'search_calls', 'fetch_calls'];

function localDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function emptyUsed(): Record<ToolBudgetKind, number> {
  return { asr_minutes: 0, tts_chars: 0, ocr_pages: 0, search_calls: 0, fetch_calls: 0 };
}

export function toolsBudgetLedgerPath(options: ToolBudgetOptions): string {
  if (options.ledgerPath !== undefined) {
    return options.ledgerPath;
  }
  const now = options.now?.() ?? new Date();
  const appDir = options.appDir ?? resolveAppStateDir();
  return join(appDir, 'budget', `tools-${localDate(now)}.json`);
}

/** 旧 ASR 账本路径（只读并入用）。 */
export function legacyAsrLedgerPath(options: ToolBudgetOptions): string {
  const now = options.now?.() ?? new Date();
  const appDir = options.appDir ?? resolveAppStateDir();
  return join(appDir, 'budget', `asr-${localDate(now)}.json`);
}

function parseLedger(raw: unknown, date: string, limits: ToolBudgetLimits): ToolBudgetLedger {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw dsToolsError(DS_TOOLS_BUDGET, '工具预算账本格式非法', {
      remediation: '检查 ~/.mediadesk/budget/tools-*.json',
      details: { date },
    });
  }
  const value = raw as Record<string, unknown>;
  const usedRaw = typeof value['used'] === 'object' && value['used'] !== null ? (value['used'] as Record<string, unknown>) : {};
  const used = emptyUsed();
  for (const kind of KINDS) {
    const amount = usedRaw[kind];
    used[kind] = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  }
  return {
    schema_version: 1,
    date,
    limits,
    used,
    cny_by_tool:
      typeof value['cny_by_tool'] === 'object' && value['cny_by_tool'] !== null
        ? (value['cny_by_tool'] as Record<string, number>)
        : {},
    reservations: Array.isArray(value['reservations']) ? (value['reservations'] as ToolBudgetReservation[]) : [],
    usage: Array.isArray(value['usage']) ? (value['usage'] as ToolBudgetUsageEntry[]) : [],
  };
}

interface LegacyAsrLedger {
  used_minutes?: unknown;
}

/** 旧 ASR 账本只读并入：仅在 v3 账本尚未出现时回填当日分钟数。 */
async function legacyAsrMinutes(options: ToolBudgetOptions): Promise<number> {
  try {
    const raw = JSON.parse(await readFile(legacyAsrLedgerPath(options), 'utf8')) as LegacyAsrLedger;
    return typeof raw.used_minutes === 'number' && Number.isFinite(raw.used_minutes) ? raw.used_minutes : 0;
  } catch {
    return 0;
  }
}

async function readLedger(options: ToolBudgetOptions): Promise<{ ledger: ToolBudgetLedger; existed: boolean }> {
  const date = localDate(options.now?.() ?? new Date());
  const path = toolsBudgetLedgerPath(options);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
    const used = emptyUsed();
    used.asr_minutes = round(await legacyAsrMinutes(options));
    return {
      ledger: {
        schema_version: 1,
        date,
        limits: options.limits,
        used,
        cny_by_tool: {},
        reservations: [],
        usage: [],
      },
      existed: false,
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw dsToolsError(DS_TOOLS_BUDGET, '工具预算账本不是合法 JSON', {
      cause: error,
      remediation: '检查工具预算账本文件',
      details: { date },
    });
  }
  return { ledger: parseLedger(raw, date, options.limits), existed: true };
}

function activeReservations(ledger: ToolBudgetLedger, now: Date, ttlMs: number): ToolBudgetReservation[] {
  const cutoff = now.getTime() - ttlMs;
  return ledger.reservations.filter((entry) => {
    const created = Date.parse(entry.created_at);
    return Number.isFinite(created) && created >= cutoff;
  });
}

function sumReserved(reservations: ToolBudgetReservation[], kind: ToolBudgetKind): number {
  return round(reservations.filter((entry) => entry.kind === kind).reduce((sum, entry) => sum + entry.amount, 0));
}

async function withBudgetLock<T>(options: ToolBudgetOptions, work: () => Promise<T>): Promise<T> {
  const lockPath = join(dirname(toolsBudgetLedgerPath(options)), '.tools.lock');
  await mkdir(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + (options.lockWaitMs ?? 5000);
  let lock: LockHandle | undefined;
  for (;;) {
    try {
      lock = await acquireLock({
        path: lockPath,
        command: 'deepseek tools budget',
        ...(options.now === undefined ? {} : { now: options.now }),
      });
      break;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        (error as { code?: unknown }).code !== 'MD_LOCK_BUSY' ||
        Date.now() >= deadline
      ) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
    }
  }
  try {
    return await work();
  } finally {
    await lock.release().catch(() => undefined);
  }
}

export function toolBudgetAmount(kind: ToolBudgetKind, value: { minutes?: number; chars?: number; pages?: number; calls?: number }): number {
  switch (kind) {
    case 'asr_minutes':
      return value.minutes ?? 0;
    case 'tts_chars':
      return value.chars ?? 0;
    case 'ocr_pages':
      return value.pages ?? 0;
    case 'search_calls':
    case 'fetch_calls':
      return value.calls ?? 0;
    default:
      return 0;
  }
}

/** 预估本次调用成本（人民币），用于账本 cny_by_tool。 */
export function estimateToolCost(kind: ToolBudgetKind, amount: number): number {
  switch (kind) {
    case 'asr_minutes':
      return amount * TOOL_UNIT_PRICE.asr_cny_per_minute;
    case 'tts_chars':
      return amount * TOOL_UNIT_PRICE.tts_cny_per_char;
    case 'ocr_pages':
      return amount * TOOL_UNIT_PRICE.ocr_cny_per_page;
    case 'search_calls':
      return amount * TOOL_UNIT_PRICE.search_cny_per_call;
    case 'fetch_calls':
      return amount * TOOL_UNIT_PRICE.fetch_cny_per_call;
    default:
      return 0;
  }
}

function limitOf(limits: ToolBudgetLimits, kind: ToolBudgetKind): number {
  return limits[kind];
}

/**
 * 请求前预留：账本锁内检查 used+activeReservations+amount 是否超限；
 * 超限抛 MD_DS_TOOLS_BUDGET（附剩余额度与重置时间），不静默降级。
 */
export async function reserveToolBudget(
  options: ToolBudgetOptions,
  kind: ToolBudgetKind,
  amount: number,
  label: string,
): Promise<ToolBudgetReservation> {
  const rounded = round(amount);
  if (!Number.isFinite(rounded) || rounded < 0) {
    throw dsToolsError(DS_TOOLS_BUDGET, '工具预算预留数量非法', { details: { kind, amount } });
  }
  return withBudgetLock(options, async () => {
    const { ledger } = await readLedger(options);
    const now = options.now?.() ?? new Date();
    const ttl = options.reservationTtlMs ?? DEFAULT_RESERVATION_TTL_MS;
    const active = activeReservations(ledger, now, ttl);
    const limit = limitOf(options.limits, kind);
    const total = round(ledger.used[kind] + sumReserved(active, kind) + rounded);
    if (total > limit) {
      throw dsToolsError(DS_TOOLS_BUDGET, '超出当日工具预算', {
        remediation: '调整 providers.json budget_guard 对应分项，或等待次日 0 点重置',
        details: {
          kind,
          used: ledger.used[kind],
          reserved: sumReserved(active, kind),
          requested: rounded,
          limit,
          remaining: Math.max(0, round(limit - ledger.used[kind] - sumReserved(active, kind))),
          date: ledger.date,
          resets_at: `${ledger.date}T24:00:00`,
        },
      });
    }
    const reservation: ToolBudgetReservation = {
      reservation_id: `tools_${randomBytes(8).toString('hex')}`,
      kind,
      amount: rounded,
      created_at: now.toISOString(),
      label,
    };
    await atomicWriteJson(toolsBudgetLedgerPath(options), {
      ...ledger,
      limits: options.limits,
      reservations: [...active, reservation],
      usage: ledger.usage,
    });
    return reservation;
  });
}

export interface ToolBudgetCommitInput {
  amount: number;
  /** 缺省沿用预留时的标签。 */
  label?: string;
  /** 可选：本次实际成本，缺省按单价估算。 */
  costCny?: number;
}

/** 结算：预留转为用量；同一 reservation_id 重复结算返回当前账本（幂等）。 */
export async function commitToolBudget(
  options: ToolBudgetOptions,
  reservation: ToolBudgetReservation,
  input: ToolBudgetCommitInput,
): Promise<ToolBudgetLedger> {
  return withBudgetLock(options, async () => {
    const { ledger } = await readLedger(options);
    const found = ledger.reservations.find((entry) => entry.reservation_id === reservation.reservation_id);
    if (found === undefined) {
      // 已结算或已回收：幂等返回，不重复扣费。
      return ledger;
    }
    const amount = round(input.amount);
    const cost = input.costCny ?? estimateToolCost(found.kind, amount);
    const next: ToolBudgetLedger = {
      ...ledger,
      limits: options.limits,
      used: { ...ledger.used, [found.kind]: round(ledger.used[found.kind] + amount) },
      cny_by_tool: {
        ...ledger.cny_by_tool,
        [found.kind]: round((ledger.cny_by_tool[found.kind] ?? 0) + cost),
      },
      reservations: ledger.reservations.filter((entry) => entry.reservation_id !== found.reservation_id),
      usage: [
        ...ledger.usage,
        { at: (options.now?.() ?? new Date()).toISOString(), kind: found.kind, amount, label: input.label ?? found.label },
      ],
    };
    await atomicWriteJson(toolsBudgetLedgerPath(options), next);
    return next;
  });
}

/** 失败退回：移除预留，不产生用量；重复退回幂等。 */
export async function rollbackToolBudget(
  options: ToolBudgetOptions,
  reservation: ToolBudgetReservation,
): Promise<ToolBudgetLedger> {
  return withBudgetLock(options, async () => {
    const { ledger } = await readLedger(options);
    const next: ToolBudgetLedger = {
      ...ledger,
      limits: options.limits,
      reservations: ledger.reservations.filter(
        (entry) => entry.reservation_id !== reservation.reservation_id,
      ),
    };
    await atomicWriteJson(toolsBudgetLedgerPath(options), next);
    return next;
  });
}

/** 读取当前账本（回收过期预留后返回）。 */
export async function readToolBudget(options: ToolBudgetOptions): Promise<ToolBudgetLedger> {
  const { ledger } = await readLedger(options);
  const now = options.now?.() ?? new Date();
  const ttl = options.reservationTtlMs ?? DEFAULT_RESERVATION_TTL_MS;
  return { ...ledger, reservations: activeReservations(ledger, now, ttl) };
}
