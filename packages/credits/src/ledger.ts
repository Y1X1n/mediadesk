import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  acquireLock,
  atomicWriteJson,
  isMdeskError,
  isAccountId,
  parseCacheEntry,
  parseCreditTransaction,
  resolveAppStateDir,
  type CacheEntry,
  type CreditTransaction,
  type CreditTransactionType,
  type LockHandle,
} from '@mediadesk/core';
import {
  creditsError,
  CREDITS_CACHE_INVALID,
  CREDITS_INSUFFICIENT,
  CREDITS_INVALID,
  CREDITS_LOCK_BUSY,
  CREDITS_RESERVE_NOT_FOUND,
} from './errors.js';
import { creditCostFor, DEFAULT_CREDIT_COSTS } from './cost-table.js';
import { CREDITS_DISCLAIMER } from './license.js';
import type {
  CacheEntryInput,
  CacheLookupInput,
  CreditConsumeInput,
  CreditCostTable,
  CreditExportFormat,
  CreditGrantInput,
  CreditOperationResult,
  CreditRefundInput,
  CreditReserveInput,
  CreditReserveResult,
  CreditSummaryDto,
  CreditTransactionFilter,
  CreditsLedgerOptions,
} from './types.js';

interface CreditsLedgerState {
  schema_version: 1;
  balances: Record<string, number>;
  transactions: CreditTransaction[];
}

interface CreditsCacheState {
  schema_version: 1;
  entries: CacheEntry[];
}

const DEFAULT_ACCOUNT_KEY = '__default__';
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_RESERVE_TIMEOUT_MS = 30 * 60 * 1000;

function nowIso(now: Date): string {
  return now.toISOString();
}

function accountKey(accountId: string | undefined): string {
  if (accountId === undefined) {
    return DEFAULT_ACCOUNT_KEY;
  }
  if (!isAccountId(accountId)) {
    throw creditsError(CREDITS_INVALID, 'platform_account_id 非法', {
      details: { field: 'platform_account_id' },
    });
  }
  return accountId;
}

function assertUnits(units: number): number {
  if (!Number.isInteger(units) || units <= 0) {
    throw creditsError(CREDITS_INVALID, 'units 必须是正整数', {
      details: { field: 'units' },
    });
  }
  return units;
}

export function buildCacheKey(taskType: string, contentHash: string, paramsVersion: string): string {
  return createHash('sha256').update(`${taskType}${contentHash}${paramsVersion}`).digest('hex');
}

function ledgerPath(options: CreditsLedgerOptions): string {
  return options.ledgerPath ?? join(options.appDir ?? resolveAppStateDir(), 'credits', 'ledger.json');
}

function cachePath(options: CreditsLedgerOptions): string {
  return options.cachePath ?? join(dirname(ledgerPath(options)), 'cache.json');
}

function lockPath(options: CreditsLedgerOptions): string {
  return join(dirname(ledgerPath(options)), '.lock');
}

function emptyLedger(): CreditsLedgerState {
  return { schema_version: 1, balances: {}, transactions: [] };
}

function emptyCache(): CreditsCacheState {
  return { schema_version: 1, entries: [] };
}

function assertLedger(raw: unknown): CreditsLedgerState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw creditsError(CREDITS_INVALID, '积分账本格式非法');
  }
  const value = raw as Record<string, unknown>;
  const rawBalances = value['balances'];
  if (
    value['schema_version'] !== 1 ||
    typeof rawBalances !== 'object' ||
    rawBalances === null ||
    Array.isArray(rawBalances) ||
    !Array.isArray(value['transactions'])
  ) {
    throw creditsError(CREDITS_INVALID, '积分账本字段非法');
  }
  const balances: Record<string, number> = {};
  for (const [key, amount] of Object.entries(rawBalances)) {
    if (!Number.isInteger(amount) || (amount as number) < 0) {
      throw creditsError(CREDITS_INVALID, '积分余额非法', { details: { account: key } });
    }
    balances[key] = amount as number;
  }
  const transactions = (value['transactions'] as unknown[]).map((transaction) => {
    try {
      return parseCreditTransaction(transaction);
    } catch (error) {
      const transactionId =
        typeof transaction === 'object' && transaction !== null && !Array.isArray(transaction)
          ? (transaction as Record<string, unknown>)['transaction_id']
          : undefined;
      throw creditsError(CREDITS_INVALID, '积分事务非法', {
        cause: error,
        details: transactionId === undefined ? {} : { transaction_id: transactionId },
      });
    }
  });
  return { schema_version: 1, balances, transactions };
}

function assertCache(raw: unknown): CreditsCacheState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw creditsError(CREDITS_CACHE_INVALID, '积分缓存格式非法');
  }
  const value = raw as Record<string, unknown>;
  if (value['schema_version'] !== 1 || !Array.isArray(value['entries'])) {
    throw creditsError(CREDITS_CACHE_INVALID, '积分缓存字段非法');
  }
  const entries = value['entries'].map((entry) => {
    try {
      return parseCacheEntry(entry);
    } catch (error) {
      throw creditsError(CREDITS_CACHE_INVALID, '积分缓存条目非法', { cause: error });
    }
  });
  return { schema_version: 1, entries };
}

export class CreditsLedger {
  private readonly options: CreditsLedgerOptions;
  private readonly costTable: CreditCostTable;

  constructor(options: CreditsLedgerOptions = {}) {
    this.options = options;
    this.costTable = options.costTable ?? DEFAULT_CREDIT_COSTS;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async readLedger(): Promise<CreditsLedgerState> {
    let text: string;
    try {
      text = await readFile(ledgerPath(this.options), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return emptyLedger();
      }
      throw error;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text) as unknown;
    } catch (error) {
      throw creditsError(CREDITS_INVALID, '积分账本不是合法 JSON', { cause: error });
    }
    return assertLedger(raw);
  }

  private async readCache(): Promise<CreditsCacheState> {
    let text: string;
    try {
      text = await readFile(cachePath(this.options), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return emptyCache();
      }
      throw error;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text) as unknown;
    } catch (error) {
      throw creditsError(CREDITS_CACHE_INVALID, '积分缓存不是合法 JSON', { cause: error });
    }
    return assertCache(raw);
  }

  private async writeLedger(state: CreditsLedgerState): Promise<void> {
    const path = ledgerPath(this.options);
    await mkdir(dirname(path), { recursive: true });
    await atomicWriteJson(path, state);
  }

  private async writeCache(state: CreditsCacheState): Promise<void> {
    const path = cachePath(this.options);
    await mkdir(dirname(path), { recursive: true });
    await atomicWriteJson(path, state);
  }

  private async acquire(): Promise<LockHandle> {
    const path = lockPath(this.options);
    await mkdir(dirname(path), { recursive: true });
    const deadline = Date.now() + (this.options.lockWaitMs ?? 5000);
    for (;;) {
      try {
        return await acquireLock({
          path,
          command: 'credits ledger',
          ...(this.options.now === undefined ? {} : { now: this.options.now }),
        });
      } catch (error) {
        if (
          !isMdeskError(error) ||
          error.code !== 'MD_LOCK_BUSY' ||
          Date.now() >= deadline
        ) {
          if (isMdeskError(error) && error.code === 'MD_LOCK_BUSY') {
            throw creditsError(CREDITS_LOCK_BUSY, '积分账本锁被占用', {
              remediation: '等待其他积分操作完成后重试',
            });
          }
          throw error;
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
      }
    }
  }

  private balanceOf(state: CreditsLedgerState, accountId: string | undefined): number {
    return state.balances[accountKey(accountId)] ?? 0;
  }

  private findTransaction(
    state: CreditsLedgerState,
    criteria: { transactionId?: string; taskId?: string; type?: CreditTransactionType },
  ): CreditTransaction | undefined {
    if (criteria.transactionId !== undefined) {
      const byId = state.transactions.find(
        (transaction) => transaction.transaction_id === criteria.transactionId,
      );
      if (byId !== undefined) {
        return byId;
      }
    }
    if (criteria.taskId !== undefined && criteria.type !== undefined) {
      return state.transactions.find(
        (transaction) =>
          transaction.task_id === criteria.taskId && transaction.type === criteria.type,
      );
    }
    return undefined;
  }

  private makeTransaction(
    type: CreditTransactionType,
    units: number,
    balanceAfter: number,
    input: {
      transactionId?: string;
      taskId?: string;
      platformAccountId?: string;
      note?: string;
      cacheKey?: string;
    },
  ): CreditTransaction {
    return parseCreditTransaction({
      transaction_id: input.transactionId ?? `ct_${randomBytes(8).toString('hex')}`,
      ...(input.platformAccountId === undefined
        ? {}
        : { platform_account_id: input.platformAccountId }),
      ...(input.taskId === undefined ? {} : { task_id: input.taskId }),
      type,
      units,
      balance_after: balanceAfter,
      ...(input.cacheKey === undefined ? {} : { cache_key: input.cacheKey }),
      note: input.note ?? type,
      created_at: nowIso(this.now()),
    });
  }

  async grant(input: CreditGrantInput): Promise<CreditOperationResult> {
    const units = assertUnits(input.units);
    const key = accountKey(input.platformAccountId);
    return this.withLedgerLock(async (state) => {
      const existing = this.findTransaction(state, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId, type: 'grant' }),
      });
      if (existing !== undefined) {
        return { transaction: existing, duplicate: true };
      }
      const balanceAfter = this.balanceOf(state, input.platformAccountId) + units;
      const transaction = this.makeTransaction('grant', units, balanceAfter, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        ...(input.platformAccountId === undefined
          ? {}
          : { platformAccountId: input.platformAccountId }),
        note: input.note ?? 'manual_grant',
      });
      state.balances[key] = balanceAfter;
      state.transactions.push(transaction);
      await this.writeLedger(state);
      return { transaction, duplicate: false };
    });
  }

  async claimTrial(platformAccountId?: string): Promise<CreditOperationResult> {
    const key = accountKey(platformAccountId);
    return this.grant({
      units: this.costTable.trial_units,
      transactionId: `trial_${key}`,
      note: 'trial',
      ...(platformAccountId === undefined ? {} : { platformAccountId }),
    });
  }

  /** 兼容命名：试用授予。 */
  async grantTrial(platformAccountId?: string): Promise<CreditOperationResult> {
    return this.claimTrial(platformAccountId);
  }

  async reserve(input: CreditReserveInput): Promise<CreditReserveResult> {
    return this.withLedgerLock(async (state) => {
      const cache = await this.readCache();
      const now = this.now();
      const cacheKey =
        input.contentHash === undefined || input.paramsVersion === undefined
          ? undefined
          : buildCacheKey(input.taskType, input.contentHash, input.paramsVersion);
      if (cacheKey !== undefined) {
        const entry = cache.entries.find((candidate) => candidate.cache_key === cacheKey);
        if (entry !== undefined && Date.parse(entry.expires_at) > now.getTime()) {
          return {
            cacheHit: true,
            units: 0,
            creditsCharged: 0,
            balanceAfter: this.balanceOf(state, input.platformAccountId),
            cacheKey,
            cacheExpiresAt: entry.expires_at,
          };
        }
        if (entry !== undefined) {
          cache.entries = cache.entries.filter((candidate) => candidate.cache_key !== cacheKey);
          await this.writeCache(cache);
        }
      }
      const existing = this.findTransaction(state, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        taskId: input.taskId,
        type: 'reserve',
      });
      if (existing !== undefined) {
        return {
          cacheHit: false,
          duplicate: true,
          units: 0,
          creditsCharged: 0,
          balanceAfter: this.balanceOf(state, input.platformAccountId),
          transaction: existing,
        };
      }
      const units = assertUnits(input.units ?? creditCostFor(this.costTable, input.taskType));
      const current = this.balanceOf(state, input.platformAccountId);
      if (current < units) {
        throw creditsError(CREDITS_INSUFFICIENT, '积分余额不足，无法预扣', {
          remediation: '先领取试用或手工授予积分',
          details: {
            required_units: units,
            balance: current,
            task_id: input.taskId,
          },
        });
      }
      const balanceAfter = current - units;
      const transaction = this.makeTransaction('reserve', units, balanceAfter, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        taskId: input.taskId,
        ...(input.platformAccountId === undefined
          ? {}
          : { platformAccountId: input.platformAccountId }),
        note: input.note ?? 'reserve',
        ...(cacheKey === undefined ? {} : { cacheKey }),
      });
      state.balances[accountKey(input.platformAccountId)] = balanceAfter;
      state.transactions.push(transaction);
      await this.writeLedger(state);
      return {
        cacheHit: false,
        units,
        creditsCharged: units,
        balanceAfter,
        transaction,
        ...(cacheKey === undefined ? {} : { cacheKey }),
      };
    });
  }

  async refund(input: CreditRefundInput): Promise<CreditOperationResult> {
    return this.withLedgerLock(async (state) => {
      // 退款只认同 task_id 的 reserve：金额与归属账号均取自预扣事务，禁止凭空造币或跨账号退。
      const reserve = this.findTransaction(state, { taskId: input.taskId, type: 'reserve' });
      if (reserve === undefined) {
        throw creditsError(CREDITS_RESERVE_NOT_FOUND, '找不到可退回的预扣事务', {
          details: { task_id: input.taskId },
        });
      }
      if (
        input.platformAccountId !== undefined &&
        input.platformAccountId !== reserve.platform_account_id
      ) {
        throw creditsError(CREDITS_INVALID, '退款账号与预扣账号不一致', {
          details: {
            task_id: input.taskId,
            reserve_account: reserve.platform_account_id ?? null,
            requested_account: input.platformAccountId,
          },
        });
      }
      const existing = this.findTransaction(state, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        taskId: input.taskId,
        type: 'refund',
      });
      if (existing !== undefined) {
        return { transaction: existing, duplicate: true };
      }
      const consume = this.findTransaction(state, { taskId: input.taskId, type: 'consume' });
      if (consume !== undefined) {
        throw creditsError(CREDITS_INVALID, '已结算的任务不能退回', {
          details: { task_id: input.taskId },
        });
      }
      const units = reserve.units;
      const accountId = reserve.platform_account_id;
      const balanceAfter = this.balanceOf(state, accountId) + units;
      const transaction = this.makeTransaction('refund', units, balanceAfter, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        taskId: input.taskId,
        ...(accountId === undefined ? {} : { platformAccountId: accountId }),
        note: input.note ?? 'refund',
      });
      state.balances[accountKey(accountId)] = balanceAfter;
      state.transactions.push(transaction);
      await this.writeLedger(state);
      return { transaction, duplicate: false };
    });
  }

  async consume(input: CreditConsumeInput): Promise<CreditOperationResult> {
    return this.withLedgerLock(async (state) => {
      const existing = this.findTransaction(state, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        taskId: input.taskId,
        type: 'consume',
      });
      if (existing !== undefined) {
        return { transaction: existing, duplicate: true };
      }
      const reserve = this.findTransaction(state, { taskId: input.taskId, type: 'reserve' });
      const refund = this.findTransaction(state, { taskId: input.taskId, type: 'refund' });
      if (reserve === undefined && input.units === undefined) {
        throw creditsError(CREDITS_RESERVE_NOT_FOUND, '找不到可结算的预扣事务', {
          details: { task_id: input.taskId },
        });
      }
      if (refund !== undefined) {
        throw creditsError(CREDITS_INVALID, '已退回的预扣不能再次结算', {
          details: { task_id: input.taskId },
        });
      }
      const units = reserve?.units ?? assertUnits(input.units as number);
      const accountId = input.platformAccountId ?? reserve?.platform_account_id;
      const current = this.balanceOf(state, accountId);
      const balanceAfter = reserve === undefined ? current - units : current;
      if (balanceAfter < 0) {
        throw creditsError(CREDITS_INSUFFICIENT, '积分余额不足，无法结算', {
          details: { required_units: units, balance: current, task_id: input.taskId },
        });
      }
      const transaction = this.makeTransaction('consume', units, balanceAfter, {
        ...(input.transactionId === undefined ? {} : { transactionId: input.transactionId }),
        taskId: input.taskId,
        ...(accountId === undefined ? {} : { platformAccountId: accountId }),
        note: input.note ?? 'consume',
      });
      state.balances[accountKey(accountId)] = balanceAfter;
      state.transactions.push(transaction);
      // 账本是扣费事实来源：先落账，再写缓存，避免缓存已命中但账本未扣费的窗口。
      await this.writeLedger(state);
      if (
        input.taskType !== undefined &&
        input.contentHash !== undefined &&
        input.paramsVersion !== undefined &&
        input.resultRef !== undefined
      ) {
        await this.writeCacheEntryState({
          taskType: input.taskType,
          contentHash: input.contentHash,
          paramsVersion: input.paramsVersion,
          resultRef: input.resultRef,
        });
      }
      return { transaction, duplicate: false };
    });
  }

  async recoverExpiredReservations(at?: Date): Promise<CreditTransaction[]> {
    return this.withLedgerLock(async (state) => {
      const now = at ?? this.now();
      const timeout = this.options.reserveTimeoutMs ?? DEFAULT_RESERVE_TIMEOUT_MS;
      const recovered: CreditTransaction[] = [];
      for (const reserve of state.transactions.filter((transaction) => transaction.type === 'reserve')) {
        if (reserve.task_id === undefined) {
          continue;
        }
        const settled = state.transactions.some(
          (transaction) =>
            transaction.task_id === reserve.task_id &&
            (transaction.type === 'consume' || transaction.type === 'refund'),
        );
        if (settled) {
          continue;
        }
        if (now.getTime() - Date.parse(reserve.created_at) <= timeout) {
          continue;
        }
        const transactionId = `refund_timeout_${reserve.transaction_id}`;
        if (state.transactions.some((transaction) => transaction.transaction_id === transactionId)) {
          continue;
        }
        const balanceAfter = this.balanceOf(state, reserve.platform_account_id) + reserve.units;
        const refund = this.makeTransaction('refund', reserve.units, balanceAfter, {
          transactionId,
          taskId: reserve.task_id,
          ...(reserve.platform_account_id === undefined
            ? {}
            : { platformAccountId: reserve.platform_account_id }),
          note: 'reserve_timeout',
        });
        state.balances[accountKey(reserve.platform_account_id)] = balanceAfter;
        state.transactions.push(refund);
        recovered.push(refund);
      }
      if (recovered.length > 0) {
        await this.writeLedger(state);
      }
      return recovered;
    });
  }

  async getBalance(platformAccountId?: string): Promise<number> {
    return this.balanceOf(await this.readLedger(), platformAccountId);
  }

  async listTransactions(filter: CreditTransactionFilter = {}): Promise<CreditTransaction[]> {
    const state = await this.readLedger();
    return state.transactions.filter((transaction) => {
      if (filter.platformAccountId !== undefined && transaction.platform_account_id !== filter.platformAccountId) {
        return false;
      }
      if (filter.taskId !== undefined && transaction.task_id !== filter.taskId) {
        return false;
      }
      if (filter.type !== undefined && transaction.type !== filter.type) {
        return false;
      }
      if (filter.from !== undefined && transaction.created_at < filter.from) {
        return false;
      }
      if (filter.to !== undefined && transaction.created_at > filter.to) {
        return false;
      }
      return true;
    });
  }

  async getSummary(platformAccountId?: string): Promise<CreditSummaryDto> {
    const state = await this.readLedger();
    const transactions = await this.listTransactions({ ...(platformAccountId === undefined ? {} : { platformAccountId }) });
    return {
      platformAccountId: platformAccountId ?? null,
      balance: this.balanceOf(state, platformAccountId),
      transactionCount: transactions.length,
      disclaimer: CREDITS_DISCLAIMER,
      license: { enabled: false },
      payment: { enabled: false },
    };
  }

  async exportTransactions(
    format: CreditExportFormat,
    filter: CreditTransactionFilter = {},
  ): Promise<string> {
    const transactions = await this.listTransactions(filter);
    if (format === 'json') {
      return `${JSON.stringify(transactions, null, 2)}\n`;
    }
    const header = [
      'transaction_id',
      'platform_account_id',
      'task_id',
      'type',
      'units',
      'balance_after',
      'cache_key',
      'note',
      'created_at',
    ];
    const rows = transactions.map((transaction) =>
      [
        transaction.transaction_id,
        transaction.platform_account_id ?? '',
        transaction.task_id ?? '',
        transaction.type,
        String(transaction.units),
        String(transaction.balance_after),
        transaction.cache_key ?? '',
        transaction.note,
        transaction.created_at,
      ]
        .map((value) => `"${value.replaceAll('"', '""')}"`)
        .join(','),
    );
    return `${[header.join(','), ...rows].join('\n')}\n`;
  }

  async putCacheEntry(input: CacheEntryInput): Promise<CacheEntry> {
    return this.withLedgerLock(async () => {
      const entry = await this.writeCacheEntryState(input);
      return entry;
    });
  }

  private async writeCacheEntryState(input: CacheEntryInput): Promise<CacheEntry> {
    const cache = await this.readCache();
    const now = this.now();
    const cacheKey = buildCacheKey(input.taskType, input.contentHash, input.paramsVersion);
    const entry = parseCacheEntry({
      cache_key: cacheKey,
      task_type: input.taskType,
      content_hash: input.contentHash,
      result_ref: input.resultRef,
      created_at: nowIso(now),
      expires_at: nowIso(new Date(now.getTime() + CACHE_TTL_MS)),
      credits_charged: 0,
    });
    cache.entries = cache.entries.filter((candidate) => candidate.cache_key !== cacheKey);
    cache.entries.push(entry);
    await this.writeCache(cache);
    return entry;
  }

  async getCacheEntry(input: CacheLookupInput): Promise<CacheEntry | undefined> {
    return this.withLedgerLock(async () => {
      const cache = await this.readCache();
      const key = buildCacheKey(input.taskType, input.contentHash, input.paramsVersion);
      const entry = cache.entries.find((candidate) => candidate.cache_key === key);
      if (entry === undefined) {
        return undefined;
      }
      if (Date.parse(entry.expires_at) <= this.now().getTime()) {
        cache.entries = cache.entries.filter((candidate) => candidate.cache_key !== key);
        await this.writeCache(cache);
        return undefined;
      }
      return entry;
    });
  }

  async purgeExpiredCache(): Promise<number> {
    return this.withLedgerLock(async () => {
      const cache = await this.readCache();
      const now = this.now().getTime();
      const before = cache.entries.length;
      cache.entries = cache.entries.filter((entry) => Date.parse(entry.expires_at) > now);
      await this.writeCache(cache);
      return before - cache.entries.length;
    });
  }

  private async withLedgerLock<T>(
    callback: (state: CreditsLedgerState) => Promise<T>,
  ): Promise<T> {
    const lock = await this.acquire();
    try {
      const state = await this.readLedger();
      const result = await callback(state);
      return result;
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}

/** 兼容命名：本地积分/用量账本。 */
export { CreditsLedger as CreditsStore };

/** 兼容命名：积分账本。 */
export { CreditsLedger as CreditLedger };
