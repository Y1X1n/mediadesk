import { z } from 'zod';
import { accountIdSchema, isoUtcSchema, parseContract, relativePathSchema } from './common.js';

export const CREDIT_TRANSACTION_TYPES = ['grant', 'reserve', 'refund', 'consume'] as const;

/** credit_transaction 契约：单位为本地“用量单位”，不是货币。 */
export const creditTransactionSchema = z
  .object({
    transaction_id: z.string().min(1).max(100),
    platform_account_id: accountIdSchema.optional(),
    task_id: z.string().min(1).max(100).optional(),
    type: z.enum(CREDIT_TRANSACTION_TYPES),
    units: z.number().int().positive(),
    balance_after: z.number().int().min(0),
    cache_key: z
      .string()
      .regex(/^[a-f0-9]{64}$/, { message: 'cache_key 必须是 64 位小写 hex' })
      .optional(),
    note: z.string().min(1).max(500),
    created_at: isoUtcSchema,
  })
  .strict();

export const cacheEntrySchema = z
  .object({
    cache_key: z.string().regex(/^[a-f0-9]{64}$/, { message: 'cache_key 必须是 64 位小写 hex' }),
    task_type: z.string().min(1).max(100),
    content_hash: z.string().regex(/^[a-f0-9]{64}$/, { message: 'content_hash 必须是 64 位小写 hex' }),
    result_ref: relativePathSchema,
    created_at: isoUtcSchema,
    expires_at: isoUtcSchema,
    credits_charged: z.literal(0),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (Date.parse(entry.expires_at) <= Date.parse(entry.created_at)) {
      ctx.addIssue({
        code: 'custom',
        message: 'expires_at 必须晚于 created_at',
        path: ['expires_at'],
      });
    }
  });

export type CreditTransaction = z.infer<typeof creditTransactionSchema>;
export type CreditTransactionType = (typeof CREDIT_TRANSACTION_TYPES)[number];
export type CacheEntry = z.infer<typeof cacheEntrySchema>;

export function parseCreditTransaction(value: unknown): CreditTransaction {
  return parseContract(creditTransactionSchema, value, 'credit_transaction');
}

export function parseCacheEntry(value: unknown): CacheEntry {
  return parseContract(cacheEntrySchema, value, 'cache_entry');
}
