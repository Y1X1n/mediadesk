import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  ASR_BUDGET,
  asrBudgetLedgerPath,
  assertAsrBudgetAvailable,
  commitAsrReservation,
  estimatedAsrMinutes,
  recordAsrUsage,
  reserveAsrBudget,
  rollbackAsrReservation,
} from '../src/index.js';

const NOW = () => new Date('2026-01-02T03:04:05Z');

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('ASR 分钟预算账本', () => {
  it('按分钟向上取整，默认按 appDir/budget/asr-日期.json 落盘', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-ledger-'));
    try {
      expect(estimatedAsrMinutes(1)).toBe(1);
      expect(estimatedAsrMinutes(60_001)).toBe(2);
      expect(asrBudgetLedgerPath({ appDir, now: NOW, dailyLimitMinutes: 120 })).toBe(
        join(appDir, 'budget', 'asr-2026-01-02.json'),
      );
      const options = { appDir, now: NOW, dailyLimitMinutes: 2 };
      const ledger = await recordAsrUsage(options, {
        provider: 'cloud-whisper',
        model: 'whisper-1',
        minutes: 1,
        durationMs: 60_000,
        bytes: 100,
        checksum: 'a'.repeat(64),
      });
      expect(ledger.used_minutes).toBe(1);
      expect(ledger.usage[0]).toMatchObject({ task: 'asr', minutes: 1, bytes: 100 });
      const persisted = JSON.parse(await readFile(asrBudgetLedgerPath(options), 'utf8')) as {
        used_minutes: number;
      };
      expect(persisted.used_minutes).toBe(1);
      await assertAsrBudgetAvailable(options, 1);
      const error = await catchMdesk(assertAsrBudgetAvailable(options, 2));
      expect(error.code).toBe(ASR_BUDGET);
      expect(error.exitCode).toBe(3);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('账本非法 JSON / 非对象 → MD_SCHEMA_INVALID', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-ledger-'));
    try {
      const options = { appDir, now: NOW, dailyLimitMinutes: 10 };
      const path = asrBudgetLedgerPath(options);
      await mkdir(join(appDir, 'budget'), { recursive: true });
      await writeFile(path, '{broken', 'utf8');
      const error = await catchMdesk(assertAsrBudgetAvailable(options, 1));
      expect(error.code).toBe('MD_SCHEMA_INVALID');
      await writeFile(path, '[]', 'utf8');
      const objectError = await catchMdesk(assertAsrBudgetAvailable(options, 1));
      expect(objectError.code).toBe('MD_SCHEMA_INVALID');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('写账本前在锁内再次检查，超限不落盘', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-ledger-'));
    try {
      const options = { appDir, now: NOW, dailyLimitMinutes: 1 };
      const error = await catchMdesk(
        recordAsrUsage(options, {
          provider: 'cloud-whisper',
          model: 'whisper-1',
          minutes: 2,
          durationMs: 120_000,
          bytes: 100,
          checksum: 'a'.repeat(64),
        }),
      );
      expect(error.code).toBe(ASR_BUDGET);
      const missing = await readFile(asrBudgetLedgerPath(options), 'utf8').catch(() => undefined);
      expect(missing).toBeUndefined();
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});


describe('ASR 分钟预算预留/结算/回滚', () => {
  it('预留 → 账本计入 reserved，结算后转为 used 且不重复扣分钟', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-ledger-'));
    try {
      const options = { appDir, now: NOW, dailyLimitMinutes: 1 };
      const reservation = await reserveAsrBudget(options, 1);
      expect(reservation.minutes).toBe(1);
      const reserved = JSON.parse(await readFile(asrBudgetLedgerPath(options), 'utf8')) as {
        used_minutes: number;
        reserved_minutes: number;
        reservations: Array<{ reservation_id: string }>;
      };
      expect(reserved).toMatchObject({ used_minutes: 0, reserved_minutes: 1 });
      expect(reserved.reservations).toHaveLength(1);

      const second = await catchMdesk(reserveAsrBudget(options, 1));
      expect(second.code).toBe(ASR_BUDGET);

      const ledger = await commitAsrReservation(options, reservation, {
        provider: 'cloud-whisper',
        model: 'whisper-1',
        minutes: 1,
        durationMs: 60_000,
        bytes: 100,
        checksum: 'a'.repeat(64),
      });
      expect(ledger).toMatchObject({ used_minutes: 1, reserved_minutes: 0 });
      expect(ledger.reservations).toEqual([]);
      expect(ledger.usage).toHaveLength(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('回滚释放预留，失败后可重新预留', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-ledger-'));
    try {
      const options = { appDir, now: NOW, dailyLimitMinutes: 1 };
      const reservation = await reserveAsrBudget(options, 1);
      const rolled = await rollbackAsrReservation(options, reservation);
      expect(rolled).toMatchObject({ used_minutes: 0, reserved_minutes: 0 });
      expect(rolled.reservations).toEqual([]);
      const again = await reserveAsrBudget(options, 1);
      expect(again.minutes).toBe(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
