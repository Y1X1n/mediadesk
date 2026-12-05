import type { CacheEntry, CreditTransaction, CreditTransactionType } from '@mediadesk/core';

export interface CreditCostTable {
  schema_version: 1;
  unit_label: string;
  trial_units: number;
  tasks: Record<string, number>;
}

export interface CreditsLedgerOptions {
  appDir?: string;
  ledgerPath?: string;
  cachePath?: string;
  costTable?: CreditCostTable;
  now?: () => Date;
  lockWaitMs?: number;
  /** 预留超时（默认 30 分钟）；超时后可由 recoverExpiredReservations 回收。 */
  reserveTimeoutMs?: number;
}

export interface CreditGrantInput {
  units: number;
  platformAccountId?: string;
  taskId?: string;
  transactionId?: string;
  note?: string;
}

export interface CreditReserveInput {
  taskId: string;
  taskType: string;
  units?: number;
  platformAccountId?: string;
  contentHash?: string;
  paramsVersion?: string;
  note?: string;
  transactionId?: string;
}

export interface CreditReserveResult {
  cacheHit: boolean;
  duplicate?: boolean;
  units: number;
  creditsCharged: number;
  balanceAfter: number;
  transaction?: CreditTransaction;
  cacheKey?: string;
  cacheExpiresAt?: string;
}

export interface CreditRefundInput {
  taskId: string;
  units?: number;
  platformAccountId?: string;
  transactionId?: string;
  note?: string;
}

export interface CreditConsumeInput {
  taskId: string;
  units?: number;
  platformAccountId?: string;
  transactionId?: string;
  note?: string;
  /** 成功产物信息；提供时写入 7 天 cache_entry。 */
  taskType?: string;
  contentHash?: string;
  paramsVersion?: string;
  resultRef?: string;
}

export interface CreditTransactionFilter {
  platformAccountId?: string;
  taskId?: string;
  type?: CreditTransactionType;
  from?: string;
  to?: string;
}

export interface CreditBalanceSummary {
  platformAccountId: string | null;
  balance: number;
  transactionCount: number;
}

export interface CreditSummaryDto {
  platformAccountId: string | null;
  balance: number;
  transactionCount: number;
  disclaimer: string;
  license: { enabled: false };
  payment: { enabled: false };
}

export type CreditExportFormat = 'csv' | 'json';

/** 预扣确认 DTO；UI 应显示余额与本次用量，不显示真实货币。 */
export type CreditReserveConfirmation = CreditReserveResult;

export interface CacheEntryInput {
  taskType: string;
  contentHash: string;
  paramsVersion: string;
  resultRef: string;
}

export interface CacheLookupInput {
  taskType: string;
  contentHash: string;
  paramsVersion: string;
}

export interface CreditOperationResult {
  transaction: CreditTransaction;
  duplicate: boolean;
}

export type CreditTransactionRecord = CreditTransaction;
export type CreditCacheEntry = CacheEntry;
