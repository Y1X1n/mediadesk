import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCacheKey,
  CreditsLedger,
  creditCostFor,
  DEFAULT_CREDIT_COSTS,
  loadCreditCostTable,
  parseCreditCostTable,
} from '../src/index.js';

const BASE = new Date('2026-01-02T00:00:00.000Z');

async function tempLedger() {
  let clock = new Date(BASE);
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-credits-cache-'));
  return {
    appDir,
    ledger: new CreditsLedger({ appDir, now: () => clock }),
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('7 天缓存与成本表', () => {
  it('缓存键稳定，缓存条目字段与 7 天过期正确', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      const keyA = buildCacheKey('deconstruct', 'b'.repeat(64), 'v1');
      expect(keyA).toBe(buildCacheKey('deconstruct', 'b'.repeat(64), 'v1'));
      expect(keyA).not.toBe(buildCacheKey('deconstruct', 'c'.repeat(64), 'v1'));
      expect(keyA).not.toBe(buildCacheKey('rewrite', 'b'.repeat(64), 'v1'));
      const entry = await ledger.putCacheEntry({
        taskType: 'deconstruct',
        contentHash: 'b'.repeat(64),
        paramsVersion: 'v1',
        resultRef: 'cache/deconstruct/report.json',
      });
      expect(entry.cache_key).toBe(keyA);
      expect(entry.credits_charged).toBe(0);
      expect(Date.parse(entry.expires_at) - Date.parse(entry.created_at)).toBe(7 * 24 * 60 * 60 * 1000);
      const found = await ledger.getCacheEntry({
        taskType: 'deconstruct',
        contentHash: 'b'.repeat(64),
        paramsVersion: 'v1',
      });
      expect(found?.cache_key).toBe(keyA);
      expect(await ledger.purgeExpiredCache()).toBe(0);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('缓存命中 credits_charged=0 且不预扣；过期后重新计费', async () => {
    const { appDir, ledger, advance } = await tempLedger();
    try {
      await ledger.grant({ units: 10, transactionId: 'ct_cache_grant', note: 'manual' });
      await ledger.putCacheEntry({
        taskType: 'rewrite',
        contentHash: 'd'.repeat(64),
        paramsVersion: 'v2',
        resultRef: 'cache/rewrite/report.json',
      });
      const hit = await ledger.reserve({
        taskId: 't_cache_hit',
        taskType: 'rewrite',
        contentHash: 'd'.repeat(64),
        paramsVersion: 'v2',
      });
      expect(hit.cacheHit).toBe(true);
      expect(hit.creditsCharged).toBe(0);
      expect(hit.balanceAfter).toBe(10);
      expect(await ledger.getBalance()).toBe(10);

      advance(7 * 24 * 60 * 60 * 1000 + 1);
      const miss = await ledger.reserve({
        taskId: 't_cache_miss',
        taskType: 'rewrite',
        contentHash: 'd'.repeat(64),
        paramsVersion: 'v2',
      });
      expect(miss.cacheHit).toBe(false);
      expect(miss.creditsCharged).toBe(2);
      expect(await ledger.getBalance()).toBe(8);
      expect(
        await ledger.getCacheEntry({
          taskType: 'rewrite',
          contentHash: 'd'.repeat(64),
          paramsVersion: 'v2',
        }),
      ).toBeUndefined();
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('consume 带成功产物时写缓存；成本表可配置', async () => {
    const { appDir, ledger } = await tempLedger();
    try {
      await ledger.grant({ units: 10, transactionId: 'ct_cache_consume', note: 'manual' });
      await ledger.reserve({ taskId: 't_cache_consume', taskType: 'wechat', units: 2 });
      await ledger.consume({
        taskId: 't_cache_consume',
        taskType: 'wechat',
        contentHash: 'e'.repeat(64),
        paramsVersion: 'v1',
        resultRef: 'cache/wechat/article.json',
      });
      const entry = await ledger.getCacheEntry({
        taskType: 'wechat',
        contentHash: 'e'.repeat(64),
        paramsVersion: 'v1',
      });
      expect(entry?.result_ref).toBe('cache/wechat/article.json');
      expect(entry?.credits_charged).toBe(0);
      expect(creditCostFor(DEFAULT_CREDIT_COSTS, 'render')).toBe(5);
      const custom = parseCreditCostTable({
        schema_version: 1,
        unit_label: '自定单位',
        trial_units: 7,
        tasks: { render: 3 },
      });
      expect(creditCostFor(custom, 'render')).toBe(3);
      expect(custom.unit_label).toBe('自定单位');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('成本表文件缺失/非法配置明确失败', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-credits-cost-'));
    try {
      await writeFile(join(dir, 'costs.json'), '{bad', 'utf8');
      const missing = await loadCreditCostTable(join(dir, 'costs.json')).catch((error: unknown) => error);
      expect(missing).toMatchObject({ code: 'MD_CREDITS_CONFIG' });
      await expect(loadCreditCostTable(join(dir, 'not-exists.json'))).rejects.toMatchObject({
        code: 'MD_CREDITS_CONFIG',
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
