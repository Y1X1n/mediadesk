import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  OCR_CNY_PER_1000_PAGES,
  TOOL_UNIT_PRICE,
  TTS_CNY_PER_10K_CHARS,
  TTS_DISCOUNT_CNY_PER_10K_CHARS,
  commitToolBudget,
  estimateToolCost,
  grantConsent,
  hasConsent,
  assertConsent,
  revokeConsent,
  legacyAsrLedgerPath,
  readToolBudget,
  reserveToolBudget,
  rollbackToolBudget,
  toolsBudgetLedgerPath,
  type ToolBudgetLimits,
  type ToolBudgetOptions,
} from '../src/index.js';

const LIMITS: ToolBudgetLimits = {
  asr_minutes: 10,
  tts_chars: 1000,
  ocr_pages: 5,
  search_calls: 3,
  fetch_calls: 3,
};

const NOW = () => new Date('2026-12-06T10:00:00.000Z');

async function makeOptions(overrides: Partial<ToolBudgetOptions> = {}): Promise<ToolBudgetOptions & { appDir: string }> {
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-tools-budget-'));
  return { appDir, now: NOW, limits: LIMITS, ...overrides };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('工具预算账本', () => {
  it('预留 → 结算写用量与成本；重复结算幂等不重复扣费', async () => {
    const options = await makeOptions();
    try {
      const reservation = await reserveToolBudget(options, 'asr_minutes', 2, 'deepseek-asr');
      let ledger = await commitToolBudget(options, reservation, { amount: 2, label: 'deepseek-asr' });
      expect(ledger.used.asr_minutes).toBe(2);
      expect(ledger.reservations).toHaveLength(0);
      expect(ledger.usage).toHaveLength(1);
      expect(ledger.cny_by_tool['asr_minutes']).toBeCloseTo(estimateToolCost('asr_minutes', 2), 6);

      ledger = await commitToolBudget(options, reservation, { amount: 2, label: 'deepseek-asr' });
      expect(ledger.used.asr_minutes).toBe(2);
      expect(ledger.usage).toHaveLength(1);
    } finally {
      await rm(options.appDir, { recursive: true, force: true });
    }
  });

  it('超限拒绝 MD_DS_TOOLS_BUDGET 并附剩余/重置时间；退回后可再预留', async () => {
    const options = await makeOptions();
    try {
      const first = await reserveToolBudget(options, 'search_calls', 3, 'search');
      const over = await catchMdesk(reserveToolBudget(options, 'search_calls', 1, 'search'));
      expect(over.code).toBe('MD_DS_TOOLS_BUDGET');
      expect(over.exitCode).toBe(3);
      expect(over.details).toMatchObject({ kind: 'search_calls', limit: 3, remaining: 0 });
      expect(JSON.stringify(over.details)).toContain('resets_at');

      await rollbackToolBudget(options, first);
      const again = await reserveToolBudget(options, 'search_calls', 1, 'search');
      expect(again.kind).toBe('search_calls');
      await rollbackToolBudget(options, again);
    } finally {
      await rm(options.appDir, { recursive: true, force: true });
    }
  });

  it('过期预留自动回收；readToolBudget 不返回过期预留', async () => {
    const options = await makeOptions();
    try {
      const ledgerPath = toolsBudgetLedgerPath(options);
      await mkdir(join(options.appDir, 'budget'), { recursive: true });
      await writeFile(
        ledgerPath,
        JSON.stringify({
          schema_version: 1,
          date: '2026-12-06',
          limits: LIMITS,
          used: { asr_minutes: 0, tts_chars: 0, ocr_pages: 0, search_calls: 0, fetch_calls: 0 },
          cny_by_tool: {},
          reservations: [
            {
              reservation_id: 'tools_stale',
              kind: 'asr_minutes',
              amount: 9,
              created_at: '2026-12-06T09:00:00.000Z',
            },
          ],
          usage: [],
        }),
        'utf8',
      );
      const ledger = await readToolBudget(options);
      expect(ledger.reservations).toHaveLength(0);
      const fresh = await reserveToolBudget(options, 'asr_minutes', 9, 'deepseek-asr');
      expect(fresh.amount).toBe(9);
    } finally {
      await rm(options.appDir, { recursive: true, force: true });
    }
  });

  it('旧 ASR 账本只读并入（仅首次），不修改旧文件', async () => {
    const options = await makeOptions();
    try {
      await mkdir(join(options.appDir, 'budget'), { recursive: true });
      const legacy = legacyAsrLedgerPath(options);
      await writeFile(
        legacy,
        JSON.stringify({ schema_version: 1, date: '2026-12-06', daily_limit_minutes: 120, used_minutes: 4 }),
        'utf8',
      );
      const before = await readFile(legacy, 'utf8');
      const ledger = await readToolBudget(options);
      expect(ledger.used.asr_minutes).toBe(4);
      await reserveToolBudget(options, 'asr_minutes', 1, 'deepseek-asr');
      const written = JSON.parse(await readFile(toolsBudgetLedgerPath(options), 'utf8')) as { used: { asr_minutes: number } };
      expect(written.used.asr_minutes).toBe(4);
      expect(await readFile(legacy, 'utf8')).toBe(before);
    } finally {
      await rm(options.appDir, { recursive: true, force: true });
    }
  });

  it('账本非法 JSON → MD_DS_TOOLS_BUDGET；单价常量按官方计费', async () => {
    const options = await makeOptions();
    try {
      await mkdir(join(options.appDir, 'budget'), { recursive: true });
      await writeFile(toolsBudgetLedgerPath(options), '{broken', 'utf8');
      expect((await catchMdesk(readToolBudget(options))).code).toBe('MD_DS_TOOLS_BUDGET');
      expect(TTS_CNY_PER_10K_CHARS).toBe(3);
      expect(TTS_DISCOUNT_CNY_PER_10K_CHARS).toBe(1.5);
      expect(OCR_CNY_PER_1000_PAGES).toBe(1.5);
      expect(TOOL_UNIT_PRICE.tts_cny_per_char).toBeCloseTo(3 / 10_000, 10);
      expect(TOOL_UNIT_PRICE.ocr_cny_per_page).toBeCloseTo(1.5 / 1_000, 10);
      expect(estimateToolCost('tts_chars', 10_000)).toBeCloseTo(3, 6);
      expect(estimateToolCost('ocr_pages', 1000)).toBeCloseTo(1.5, 6);
      expect(estimateToolCost('fetch_calls', 1000)).toBeCloseTo(5, 6);
      expect(estimateToolCost('asr_minutes', 60)).toBeCloseTo(0.78, 6);
    } finally {
      await rm(options.appDir, { recursive: true, force: true });
    }
  });
});

describe('上传同意', () => {
  it('未同意拒绝；授权后按 scope/vendor 命中；其他 scope 仍拒绝', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-tools-consent-'));
    const options = { appDir, now: NOW };
    try {
      expect(await hasConsent(options, 'asr_upload')).toBe(false);
      const error = await catchMdesk(assertConsent(options, 'asr_upload'));
      expect(error.code).toBe('MD_DS_TOOLS_AUTH');
      expect(error.details).toMatchObject({ scope: 'asr_upload', consent_required: true });

      await grantConsent(options, 'asr_upload');
      expect(await hasConsent(options, 'asr_upload')).toBe(true);
      await assertConsent(options, 'asr_upload');
      expect(await hasConsent(options, 'tts_text')).toBe(false);
      expect((await catchMdesk(assertConsent(options, 'tts_text'))).code).toBe('MD_DS_TOOLS_AUTH');

      // 其他 vendor 的同意不可复用。
      expect(await hasConsent({ ...options, vendor: 'other' }, 'asr_upload')).toBe(false);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('同意按 scope 分键存储（互不覆盖）', () => {
  it('先同意 asr 再同意 tts，asr 同意仍然有效', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-consent-'));
    const options = { consentPath: join(dir, 'consent.json') };
    try {
      await grantConsent(options, 'asr_upload');
      expect(await hasConsent(options, 'asr_upload')).toBe(true);

      await grantConsent(options, 'tts_text');
      expect(await hasConsent(options, 'tts_text')).toBe(true);
      // 关键回归：第二次授权不得撤销第一次。
      expect(await hasConsent(options, 'asr_upload')).toBe(true);

      await expect(assertConsent(options, 'asr_upload')).resolves.toBeUndefined();
      await expect(assertConsent(options, 'tts_text')).resolves.toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('撤销单个 scope 不影响其他 scope', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-consent-'));
    const options = { consentPath: join(dir, 'consent.json') };
    try {
      await grantConsent(options, 'asr_upload');
      await grantConsent(options, 'tts_text');
      await revokeConsent(options, 'asr_upload');
      expect(await hasConsent(options, 'asr_upload')).toBe(false);
      expect(await hasConsent(options, 'tts_text')).toBe(true);
      await expect(assertConsent(options, 'asr_upload')).rejects.toMatchObject({
        code: 'MD_DS_TOOLS_AUTH',
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('vendor 不匹配时同意无效', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ds-consent-'));
    const options = { consentPath: join(dir, 'consent.json'), vendor: 'other-vendor' };
    try {
      await grantConsent(options, 'asr_upload');
      expect(await hasConsent(options, 'asr_upload')).toBe(true);
      expect(await hasConsent({ ...options, vendor: 'deepseek' }, 'asr_upload')).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
