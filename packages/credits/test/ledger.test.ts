import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import { CreditsLedger, CREDITS_INSUFFICIENT, CREDITS_INVALID } from '../src/index.js';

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
