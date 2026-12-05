import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MdeskError, isMdeskError } from '../../errors.js';
import { atomicWriteJson } from '../../fs/atomic-write.js';
import { acquireLock, type LockHandle } from '../../fs/lock.js';
import { resolveAppStateDir } from '../../paths.js';

export const BUDGET_EXCEEDED = 'MD_BUDGET_EXCEEDED';

export type BudgetStatus = 'below' | 'at_limit' | 'exceeded';

export interface BudgetUsageInput {
  task: string;
  channel: string;
  modelId: string;
  costCny: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface BudgetUsageEntry {
  at: string;
  task: string;
  channel: string;
  model_id: string;
  cost_cny: number;
  input_tokens?: number;
  output_tokens?: number;
}

export interface BudgetLedger {
  schema_version: 1;
  date: string;
  limit_cny: number;
  spent_cny: number;
  usage: BudgetUsageEntry[];
}

export interface BudgetOptions {
  /** 应用状态根；默认 ~/.mediadesk（测试可注入）。 */
  appDir?: string;
  /** 日期来源；默认当前时间。 */
  now?: () => Date;
  /** 等待预算锁的超时毫秒，默认 30000；超时 MD_LOCK_BUSY。 */
  lockWaitMs?: number;
}

export interface BudgetCheck extends BudgetOptions {
  limitCny: number;
}

export interface BudgetCheckResult {
  status: BudgetStatus;
  spentCny: number;
  limitCny: number;
  ledgerPath: string;
}

export interface RecordBudgetUsageOptions extends BudgetCheck {
  usage: BudgetUsageInput;
}

export interface RecordBudgetUsageResult extends BudgetCheckResult {
  entry: BudgetUsageEntry;
  ledgerPath: string;
}

function localDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function roundCny(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function classifyBudget(spentCny: number, limitCny: number): BudgetStatus {
  if (spentCny < limitCny) {
    return 'below';
  }
  if (spentCny === limitCny) {
    return 'at_limit';
  }
  return 'exceeded';
}

export function budgetLedgerPath(options: BudgetOptions = {}): string {
  const now = options.now?.() ?? new Date();
  const appDir = options.appDir ?? resolveAppStateDir();
  return join(appDir, 'budget', `${localDate(now)}.json`);
}

export function budgetLockPath(options: BudgetOptions = {}): string {
  const appDir = options.appDir ?? resolveAppStateDir();
  return join(appDir, 'budget', '.lock');
}

async function acquireBudgetLock(options: BudgetOptions): Promise<LockHandle> {
  const path = budgetLockPath(options);
  await mkdir(dirname(path), { recursive: true });
  const deadline = Date.now() + (options.lockWaitMs ?? 30_000);
  for (;;) {
    try {
      return await acquireLock({
        path,
        command: 'budget record',
        ...(options.now === undefined ? {} : { now: options.now }),
      });
    } catch (error) {
      if (
        !isMdeskError(error) ||
        error.code !== 'MD_LOCK_BUSY' ||
        Date.now() >= deadline
      ) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
    }
  }
}

function parseLedger(raw: unknown, date: string, limitCny: number): BudgetLedger {
  if (typeof raw !== 'object' || raw === null) {
    throw new MdeskError('MD_SCHEMA_INVALID', '预算账本格式非法', {
      remediation: '检查 ~/.mediadesk/budget 下的账本文件',
      details: { date },
    });
  }
  const value = raw as Record<string, unknown>;
  const spentCny = typeof value['spent_cny'] === 'number' ? value['spent_cny'] : 0;
  const usage = Array.isArray(value['usage'])
    ? value['usage'].filter(
        (entry): entry is BudgetUsageEntry =>
          typeof entry === 'object' && entry !== null && !Array.isArray(entry),
      )
    : [];
  return {
    schema_version: 1,
    date,
    limit_cny: limitCny,
    spent_cny: spentCny,
    usage,
  };
}

export async function readBudgetLedger(
  options: BudgetCheck,
): Promise<BudgetLedger> {
  const now = options.now?.() ?? new Date();
  const date = localDate(now);
  const ledgerPath = budgetLedgerPath(options);
  let text: string;
  try {
    text = await readFile(ledgerPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        schema_version: 1,
        date,
        limit_cny: options.limitCny,
        spent_cny: 0,
        usage: [],
      };
    }
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw new MdeskError('MD_SCHEMA_INVALID', '预算账本不是合法 JSON', {
      cause: error,
      remediation: '检查 budget 账本文件',
      details: { date },
    });
  }
  return parseLedger(raw, date, options.limitCny);
}

/** 请求前检查；等于或超过日限额均拒绝，避免发起新的付费请求。 */
export async function assertBudgetAvailable(
  options: BudgetCheck,
): Promise<BudgetCheckResult> {
  const ledger = await readBudgetLedger(options);
  const status = classifyBudget(ledger.spent_cny, options.limitCny);
  if (status !== 'below') {
    throw new MdeskError(BUDGET_EXCEEDED, '超出当日 API 预算限制', {
      remediation: '调整 providers.json budget_guard 或等待次日预算重置',
      details: {
        status,
        spent_cny: ledger.spent_cny,
        limit_cny: options.limitCny,
        date: ledger.date,
      },
    });
  }
  return {
    status,
    spentCny: ledger.spent_cny,
    limitCny: options.limitCny,
    ledgerPath: budgetLedgerPath(options),
  };
}

/**
 * 记录一条脱敏 usage：先做预算检查，再单次原子写账本；
 * 超限时既不创建也不修改账本。
 */
export async function recordBudgetUsage(
  options: RecordBudgetUsageOptions,
): Promise<RecordBudgetUsageResult> {
  const lock = await acquireBudgetLock(options);
  try {
    const check = await assertBudgetAvailable(options);
    const ledger = await readBudgetLedger(options);
    const nextSpent = roundCny(ledger.spent_cny + options.usage.costCny);
    if (nextSpent > options.limitCny) {
      throw new MdeskError(BUDGET_EXCEEDED, '本次请求将超出当日 API 预算', {
        remediation: '降低单次请求成本或调整 budget_guard',
        details: {
          status: 'exceeded',
          spent_cny: ledger.spent_cny,
          cost_cny: options.usage.costCny,
          limit_cny: options.limitCny,
          date: ledger.date,
        },
      });
    }
    const now = options.now?.() ?? new Date();
    const entry: BudgetUsageEntry = {
      at: now.toISOString(),
      task: options.usage.task,
      channel: options.usage.channel,
      model_id: options.usage.modelId,
      cost_cny: roundCny(options.usage.costCny),
      ...(options.usage.inputTokens === undefined
        ? {}
        : { input_tokens: options.usage.inputTokens }),
      ...(options.usage.outputTokens === undefined
        ? {}
        : { output_tokens: options.usage.outputTokens }),
    };
    const next: BudgetLedger = {
      ...ledger,
      limit_cny: options.limitCny,
      spent_cny: nextSpent,
      usage: [...ledger.usage, entry],
    };
    await atomicWriteJson(check.ledgerPath, next);
    return {
      ...check,
      spentCny: nextSpent,
      entry,
      ledgerPath: check.ledgerPath,
    };
  } finally {
    await lock.release().catch(() => undefined);
  }
}
