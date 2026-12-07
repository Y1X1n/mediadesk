import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount, parseSheet } from '@mediadesk/core';
import {
  DeconstructData,
  FileDeconstructCache,
  LedgerDeconstructCredits,
} from '../src/main/deconstruct.js';
import { CreditsLedger } from '@mediadesk/credits';
import {
  EstimatedNodeBadge,
  TimingModeBadge,
} from '../src/renderer/src/components/timing.js';

const SHEET = '20260102_120000_abcd';
const NOW = () => new Date('2026-01-03T03:04:05.000Z');

async function seed(root: string, accountId = 'acc_decui'): Promise<string> {
  await initAccount({
    root,
    id: accountId,
    mode: 1,
    name: '拆解账号',
    role: '店主',
    audience: '本地顾客',
  });
  const sheetDir = join(root, 'workspaces', accountId, 'sheets', SHEET);
  await import('node:fs/promises').then(({ mkdir }) => mkdir(sheetDir, { recursive: true }));
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: SHEET,
        account_id: accountId,
        status: '3_prepped',
        created_at: '2026-01-02T12:00:00.000Z',
        updated_at: '2026-01-02T12:00:00.000Z',
        status_history: [{ from: null, to: '3_prepped', at: '2026-01-02T12:00:00.000Z' }],
        step1_brief: { core_story: '素材' },
        step4_asr: { asr_segments_file: 'asr.json' },
      }),
    ),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'asr.json'),
    JSON.stringify({
      schema_version: 2,
      sheet_id: SHEET,
      account_id: accountId,
      duration_ms: 8000,
      segments: [
        { start_ms: 0, end_ms: 2500, text: '三小时卖出三十份，我却差点关门。' },
        { start_ms: 2500, end_ms: 5000, text: '老客带新客排队，后厨人手不够。' },
        { start_ms: 5000, end_ms: 8000, text: '把备料拆成三段，先做能立刻出餐的。' },
      ],
    }),
    'utf8',
  );
  return sheetDir;
}

describe('桌面拆解数据层：3 版/评分/缓存免扣/选题', () => {
  it('run：生成 3 版 + 评分 + 报告；二次命中缓存免扣', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-app-'));
    try {
      await seed(root);
      const data = new DeconstructData({ root, appDir, now: NOW });
      const first = await data.run('acc_decui', SHEET);
      expect(first.variants).toHaveLength(3);
      expect(first.variants.map((variant) => variant.style)).toEqual(['oral', 'insight', 'story']);
      expect(first.score?.total).toBe(
        first.score?.items.reduce((sum, item) => sum + item.score, 0),
      );
      expect(first.cacheHit).toBe(false);
      expect(first.cacheExpiresAt).not.toBeNull();

      const ledgerRaw = JSON.parse(
        await readFile(join(appDir, 'credits', 'ledger.json'), 'utf8'),
      ) as { transactions: Array<{ type: string; task_id?: string }> };
      const firstConsumes = ledgerRaw.transactions.filter((entry) => entry.type === 'consume');
      expect(firstConsumes).toHaveLength(1);
      // 扣费单位来自成本表 deconstruct:2，而非固定 1。
      expect(firstConsumes[0]?.units).toBe(2);

      const second = await data.run('acc_decui', SHEET);
      expect(second.cacheHit).toBe(true);
      const ledgerAfter = JSON.parse(
        await readFile(join(appDir, 'credits', 'ledger.json'), 'utf8'),
      ) as { transactions: Array<{ type: string }> };
      expect(ledgerAfter.transactions.filter((entry) => entry.type === 'consume')).toHaveLength(1);
      expect(ledgerAfter.transactions.filter((entry) => entry.type === 'reserve')).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('readReport：无报告报错；已有报告可读', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-app-'));
    try {
      await seed(root);
      const data = new DeconstructData({ root, appDir, now: NOW });
      await expect(data.readReport('acc_decui', SHEET)).rejects.toMatchObject({
        code: 'MD_DECONSTRUCT_REPORT_INVALID',
      });
      await data.run('acc_decui', SHEET);
      const report = await data.readReport('acc_decui', SHEET);
      expect(report.hook.text).toContain('三小时卖出三十份');
      expect(report.variants).toHaveLength(3);
      // 默认 asr 无 timing_mode → 精确时间轴（回归）。
      expect(report.timingMode).toBe('exact');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('估算时间轴：报告 DTO timingMode=estimated、镜头建议带 estimated（渲染徽标）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-app-'));
    try {
      const sheetDir = await seed(root);
      await writeFile(
        join(sheetDir, 'asr.json'),
        JSON.stringify({
          schema_version: 3,
          sheet_id: SHEET,
          account_id: 'acc_decui',
          duration_ms: 8000,
          timing_mode: 'estimated',
          timing_source: 'deepseek-asr/char-weight-v1',
          segments: [
            { start_ms: 0, end_ms: 2500, text: '三小时卖出三十份，我却差点关门。', timing: 'estimated' },
            { start_ms: 2500, end_ms: 5000, text: '老客带新客排队，后厨人手不够。', timing: 'estimated' },
            { start_ms: 5000, end_ms: 8000, text: '把备料拆成三段，先做能立刻出餐的。', timing: 'estimated' },
          ],
        }),
        'utf8',
      );
      const data = new DeconstructData({ root, appDir, now: NOW });
      const report = await data.run('acc_decui', SHEET);
      expect(report.timingMode).toBe('estimated');
      expect(report.structure.every((node) => node.estimated === true)).toBe(true);

      // 徽标组件：estimated 渲染，exact/null 不渲染。
      const badge = renderToStaticMarkup(createElement(TimingModeBadge, { mode: 'estimated' }));
      expect(badge).toContain('data-testid="timing-mode-badge"');
      expect(badge).toContain('估算时间，非精确');
      expect(renderToStaticMarkup(createElement(TimingModeBadge, { mode: 'exact' }))).toBe('');
      expect(renderToStaticMarkup(createElement(TimingModeBadge, { mode: null }))).toBe('');
      expect(renderToStaticMarkup(createElement(EstimatedNodeBadge))).toContain(
        'data-testid="deconstruct-node-estimated"',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('createSheetFromReport：从报告创建 1_brief 制片单', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-dec-ui-app-'));
    try {
      await seed(root);
      const data = new DeconstructData({ root, appDir, now: NOW });
      await data.run('acc_decui', SHEET);
      const created = await data.createSheetFromReport({
        accountId: 'acc_decui',
        sheetId: SHEET,
        goal: 'traffic',
      });
      expect(created.accountId).toBe('acc_decui');
      expect(created.sheetId).not.toBe(SHEET);
      const sheet = parseSheet(
        JSON.parse(
          await readFile(
            join(root, 'workspaces', 'acc_decui', 'sheets', created.sheetId, 'sheet.json'),
            'utf8',
          ),
        ) as unknown,
      );
      expect(sheet.status).toBe('1_brief');
      expect(sheet.step1_brief.core_story).toContain('三小时卖出三十份');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('FileDeconstructCache：损坏 JSON 删除、无过期字段保留；积分适配 cacheHit/无映射不结算', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-dec-cache2-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-dec-ledger-'));
    try {
      const cache = new FileDeconstructCache(dir, NOW);
      const corrupt = 'b'.repeat(64);
      await writeFile(join(dir, `${corrupt}.json`), '{broken', 'utf8');
      expect(await cache.get(corrupt)).toBeUndefined();

      const noExpiry = 'c'.repeat(64);
      await cache.set(noExpiry, { value: 2 });
      expect(await cache.get(noExpiry)).toMatchObject({ value: 2 });

      const ledger = new CreditsLedger({ appDir, now: NOW });
      await ledger.claimTrial('acc_decui');
      const credits = new LedgerDeconstructCredits(ledger, 'acc_decui');
      // 无映射的 reservation 不结算/不退款（units>0 但 id 未知）。
      await credits.commit({ id: 'unknown', units: 1 });
      await credits.rollback({ id: 'unknown', units: 1 });
      const summary = await ledger.getSummary('acc_decui');
      expect(summary.balance).toBe(100);
      // units=0（缓存命中）不结算。
      await credits.commit({ id: 'cache_x', units: 0 });
      expect((await ledger.getSummary('acc_decui')).balance).toBe(100);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('FileDeconstructCache：非法键拒绝；过期条目删除', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-dec-cache-'));
    try {
      let current = new Date('2026-01-03T00:00:00.000Z');
      const cache = new FileDeconstructCache(dir, () => current);
      const key = 'a'.repeat(64);
      await cache.set(key, {
        cache_expires_at: '2026-01-10T00:00:00.000Z',
        value: 1,
      });
      expect(await cache.get(key)).toMatchObject({ value: 1 });
      await expect(cache.get('../escape')).rejects.toMatchObject({
        code: 'MD_DECONSTRUCT_CACHE_INVALID',
      });
      current = new Date('2026-01-11T00:00:00.000Z');
      expect(await cache.get(key)).toBeUndefined();
      expect(await cache.get(key)).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
