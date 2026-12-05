import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  CreditsLedger,
  CREDITS_INSUFFICIENT,
  CREDITS_INVALID,
  CREDITS_RESERVE_NOT_FOUND,
} from '../src/index.js';

async function tempLedger(options: { now?: () => Date; reserveTimeoutMs?: number } = {}) {
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-credits-'));
  const ledger = new CreditsLedger({
    appDir,
    now: options.now,
    reserveTimeoutMs: options.reserveTimeoutMs,
  });
  return { appDir, ledger };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('积分账本：grant/reserve/refund/consume', () => {
  it('完整生命周期余额正确，成功只扣一次', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      const grant = await ledger.grant({ units: 10, transactionId: 'ct_grant_1', note: 'manual' });
      expect(grant.transaction.balance_after).toBe(10);
      const reserved = await ledger.reserve({ taskId: 't_1a2b3c4d', taskType: 'deconstruct', units: 3 });
      expect(reserved.creditsCharged).toBe(3);
      expect(reserved.balanceAfter).toBe(7);
      const consumed = await ledger.consume({ taskId: 't_1a2b3c4d', taskType: 'deconstruct' });
      expect(consumed.transaction.type).toBe('consume');
      expect(consumed.transaction.balance_after).toBe(7);
      expect(await ledger.getBalance()).toBe(7);
      const duplicate = await ledger.consume({ taskId: 't_1a2b3c4d', taskType: 'deconstruct' });
      expect(duplicate.duplicate).toBe(true);
      expect(await ledger.getBalance()).toBe(7);
      const refundAfterConsume = await catchMdesk(ledger.refund({ taskId: 't_1a2b3c4d' }));
      expect(refundAfterConsume.code).toBe(CREDITS_INVALID);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('失败全额退回；重复 refund/reserve 幂等', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      await ledger.grant({ units: 10, transactionId: 'ct_grant_2', note: 'manual' });
      const first = await ledger.reserve({ taskId: 't_refund_1', taskType: 'rewrite', units: 4 });
      expect(first.balanceAfter).toBe(6);
      const refund = await ledger.refund({ taskId: 't_refund_1' });
      expect(refund.transaction.units).toBe(4);
      expect(await ledger.getBalance()).toBe(10);
      const repeatedReserve = await ledger.reserve({ taskId: 't_refund_1', taskType: 'rewrite', units: 4 });
      expect(repeatedReserve.duplicate).toBe(true);
      expect(repeatedReserve.creditsCharged).toBe(0);
      const repeatedRefund = await ledger.refund({ taskId: 't_refund_1' });
      expect(repeatedRefund.duplicate).toBe(true);
      expect(await ledger.getBalance()).toBe(10);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('余额不足拒绝且不变负；units 非法拒绝', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      await ledger.grant({ units: 1, transactionId: 'ct_grant_3', note: 'manual' });
      const error = await catchMdesk(
        ledger.reserve({ taskId: 't_low', taskType: 'render', units: 2 }),
      );
      expect(error.code).toBe(CREDITS_INSUFFICIENT);
      expect(error.exitCode).toBe(3);
      expect(await ledger.getBalance()).toBe(1);
      const invalid = await catchMdesk(
        ledger.grant({ units: 0, transactionId: 'ct_bad', note: 'bad' }),
      );
      expect(invalid.code).toBe(CREDITS_INVALID);
      expect(invalid.exitCode).toBe(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('并发预扣不超扣、不丢账', async () => {
    const { appDir, ledger } = await tempLedger({ now: () => new Date('2026-01-02T00:00:00.000Z') });
    try {
      await ledger.grant({ units: 50, transactionId: 'ct_grant_concurrent', note: 'manual' });
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, index) =>
          ledger.reserve({
            taskId: `t_concurrent_${index}`,
            taskType: 'publish',
            units: 10,
          }),
        ),
      );
      const fulfilled = results.filter((result) => result.status === 'fulfilled');
      const rejected = results.filter((result) => result.status === 'rejected');
      expect(fulfilled).toHaveLength(5);
      expect(rejected).toHaveLength(5);
      expect(await ledger.getBalance()).toBe(0);
      const transactions = await ledger.listTransactions({ type: 'reserve' });
      expect(transactions).toHaveLength(5);
      expect(Math.min(...transactions.map((transaction) => transaction.balance_after))).toBe(0);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('预留超时回收为 refund，重复回收幂等', async () => {
    let clock = new Date('2026-01-02T00:00:00.000Z');
    const { appDir, ledger } = await tempLedger({
      now: () => clock,
      reserveTimeoutMs: 1000,
    });
    try {
      await ledger.grant({ units: 10, transactionId: 'ct_grant_timeout', note: 'manual' });
      await ledger.reserve({ taskId: 't_timeout', taskType: 'asr', units: 4 });
      expect(await ledger.getBalance()).toBe(6);
      clock = new Date('2026-01-02T00:00:02.000Z');
      const recovered = await ledger.recoverExpiredReservations();
      expect(recovered).toHaveLength(1);
      expect(recovered[0]?.note).toBe('reserve_timeout');
      expect(await ledger.getBalance()).toBe(10);
      const again = await ledger.recoverExpiredReservations();
      expect(again).toHaveLength(0);
      expect(await ledger.getBalance()).toBe(10);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('试用只授予一次；手工授予与账户隔离', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      const trial = await ledger.claimTrial('acc_a');
      expect(trial.transaction.units).toBe(100);
      const second = await ledger.claimTrial('acc_a');
      expect(second.duplicate).toBe(true);
      expect(await ledger.getBalance('acc_a')).toBe(100);
      expect(await ledger.getBalance('acc_b')).toBe(0);
      await ledger.grant({ units: 5, platformAccountId: 'acc_b', note: 'manual' });
      expect(await ledger.getBalance('acc_b')).toBe(5);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('明细/摘要/CSV/JSON 导出与本地声明', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      await ledger.grant({ units: 10, transactionId: 'ct_export_1', note: 'manual' });
      await ledger.reserve({ taskId: 't_export', taskType: 'wechat', units: 2 });
      const summary = await ledger.getSummary();
      expect(summary).toMatchObject({
        balance: 8,
        disclaimer: '本地用量账本，非付费凭证',
        license: { enabled: false },
        payment: { enabled: false },
      });
      const json = await ledger.exportTransactions('json');
      expect(JSON.parse(json)).toHaveLength(2);
      const csv = await ledger.exportTransactions('csv');
      expect(csv.split('\n')[0]).toContain('transaction_id');
      expect(csv).toContain('reserve');
      const filtered = await ledger.listTransactions({ type: 'reserve', taskId: 't_export' });
      expect(filtered).toHaveLength(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});


describe('积分账本：退订绑定、非法账本与幂等', () => {
  it('未预扣退款拒绝，不凭空造币', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      await ledger.grant({ units: 10, transactionId: 'ct_refund_none', note: 'manual' });
      const error = await catchMdesk(
        ledger.refund({ taskId: 't_no_reserve', units: 5, platformAccountId: 'acc_a' }),
      );
      expect(error.code).toBe(CREDITS_RESERVE_NOT_FOUND);
      expect(error.exitCode).toBe(1);
      expect(await ledger.getBalance()).toBe(10);
      expect(await ledger.listTransactions({ type: 'refund' })).toHaveLength(0);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('跨账号退款拒绝；退款使用 reserve 的 units/账号且不可重复', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      await ledger.grant({
        units: 10,
        platformAccountId: 'acc_a',
        transactionId: 'ct_refund_account',
        note: 'manual',
      });
      await ledger.reserve({
        taskId: 't_refund_account',
        taskType: 'rewrite',
        units: 3,
        platformAccountId: 'acc_a',
      });
      const cross = await catchMdesk(
        ledger.refund({ taskId: 't_refund_account', platformAccountId: 'acc_b' }),
      );
      expect(cross.code).toBe(CREDITS_INVALID);
      expect(cross.exitCode).toBe(1);
      expect(await ledger.getBalance('acc_a')).toBe(7);
      expect(await ledger.getBalance('acc_b')).toBe(0);

      const refund = await ledger.refund({
        taskId: 't_refund_account',
        platformAccountId: 'acc_a',
        units: 999,
      });
      expect(refund.transaction.units).toBe(3);
      expect(refund.transaction.platform_account_id).toBe('acc_a');
      expect(await ledger.getBalance('acc_a')).toBe(10);

      const repeated = await ledger.refund({
        taskId: 't_refund_account',
        platformAccountId: 'acc_a',
        transactionId: 'ct_refund_second',
      });
      expect(repeated.duplicate).toBe(true);
      expect(repeated.transaction.transaction_id).toBe(refund.transaction.transaction_id);
      expect(await ledger.getBalance('acc_a')).toBe(10);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('balances:null / transactions:[null] / balances 数组统一 MD_CREDITS_INVALID', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-credits-invalid-'));
    const ledgerPath = join(appDir, 'credits', 'ledger.json');
    try {
      await mkdir(join(appDir, 'credits'), { recursive: true });
      const fixtures: unknown[] = [
        { schema_version: 1, balances: null, transactions: [] },
        { schema_version: 1, balances: {}, transactions: [null] },
        { schema_version: 1, balances: [], transactions: [] },
      ];
      for (const fixture of fixtures) {
        await writeFile(ledgerPath, JSON.stringify(fixture), 'utf8');
        const error = await catchMdesk(new CreditsLedger({ appDir }).getBalance());
        expect(error.code).toBe(CREDITS_INVALID);
        expect(error.exitCode).toBe(1);
      }
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('重复 transaction_id 幂等，不重复扣/授权', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      const first = await ledger.grant({ units: 3, transactionId: 'ct_dup_grant', note: 'manual' });
      const second = await ledger.grant({ units: 99, transactionId: 'ct_dup_grant', note: 'manual' });
      expect(first.duplicate).toBe(false);
      expect(second.duplicate).toBe(true);
      expect(second.transaction.transaction_id).toBe('ct_dup_grant');
      expect(second.transaction.units).toBe(3);
      expect(await ledger.getBalance()).toBe(3);
      expect(await ledger.listTransactions({ type: 'grant' })).toHaveLength(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('consume 先落账再写缓存：缓存写失败时账本仍记录扣费', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      await ledger.grant({ units: 10, transactionId: 'ct_consume_order', note: 'manual' });
      await ledger.reserve({ taskId: 't_consume_order', taskType: 'wechat', units: 2 });
      const badCachePath = join(appDir, 'cache-as-directory');
      await mkdir(badCachePath, { recursive: true });
      const cacheBroken = new CreditsLedger({ appDir, cachePath: badCachePath });
      const error = await cacheBroken
        .consume({
          taskId: 't_consume_order',
          taskType: 'wechat',
          contentHash: 'f'.repeat(64),
          paramsVersion: 'v1',
          resultRef: 'cache/wechat/article.json',
        })
        .catch((caught: unknown) => caught);
      expect(error).toBeDefined();
      const consumed = await ledger.listTransactions({ taskId: 't_consume_order', type: 'consume' });
      expect(consumed).toHaveLength(1);
      expect(consumed[0]?.units).toBe(2);
      expect(await ledger.getBalance()).toBe(8);
      expect(await readFile(join(appDir, 'credits', 'ledger.json'), 'utf8')).toContain('t_consume_order');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
