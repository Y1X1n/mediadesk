import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount, parseSheet } from '@mediadesk/core';
import { RewriteData, FileRewriteCache } from '../src/main/rewrite.js';

const SHEET = '20260104_120000_abcd';
const NOW = () => new Date('2026-01-05T03:04:05.000Z');

async function seed(root: string, status: '1_brief' | '2_scripted' = '1_brief'): Promise<string> {
  await initAccount({
    root,
    id: 'acc_rw',
    mode: 1,
    name: '改写账号',
    role: '店主',
    audience: '本地顾客',
  });
  const sheetDir = join(root, 'workspaces', 'acc_rw', 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  const confirmedAt = status === '1_brief' ? '2026-01-04T12:00:00.000Z' : '2026-01-04T12:00:00.000Z';
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: SHEET,
        account_id: 'acc_rw',
        status,
        created_at: '2026-01-04T12:00:00.000Z',
        updated_at: '2026-01-04T12:00:00.000Z',
        status_history: [{ from: null, to: status, at: '2026-01-04T12:00:00.000Z' }],
        step1_brief: {
          core_story: '三小时卖出三十份，我却差点关门。老客带新客排队，后厨人手不够。',
          goal_type: 'traffic',
          confirmed_at: confirmedAt,
        },
      }),
    ),
    'utf8',
  );
  return sheetDir;
}

describe('桌面改写数据层：报告/3 版/评分/过检/缓存/定稿', () => {
  it('run：六点/3 版/过检/评分/标题/话题；二次命中缓存免扣', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-app-'));
    try {
      await seed(root);
      const data = new RewriteData({ root, appDir, now: NOW });
      const first = await data.run({ accountId: 'acc_rw', sheetId: SHEET });
      expect(first.variants).toHaveLength(3);
      expect(first.variants.map((variant) => variant.style)).toEqual(['oral', 'insight', 'story']);
      expect(first.sixPoint.hook.length).toBeGreaterThan(0);
      expect(first.review.disclaimer.length).toBeGreaterThan(0);
      expect(first.score.total).toBe(
        first.score.items.reduce((sum, item) => sum + item.score, 0),
      );
      expect(first.titles.length).toBeGreaterThan(0);
      expect(first.topics.length).toBeGreaterThan(0);
      expect(first.cacheHit).toBe(false);
      expect(first.credits.balance).toBeLessThan(100);

      const ledger = JSON.parse(
        await readFile(join(appDir, 'credits', 'ledger.json'), 'utf8'),
      ) as { transactions: Array<{ type: string }> };
      expect(ledger.transactions.filter((entry) => entry.type === 'consume')).toHaveLength(1);

      const second = await data.run({ accountId: 'acc_rw', sheetId: SHEET });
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

  it('finalize：写 script_final.md 并推进 2_scripted；未确认 Step 1 不推进', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-app-'));
    try {
      const sheetDir = await seed(root);
      const data = new RewriteData({ root, appDir, now: NOW });
      await data.run({ accountId: 'acc_rw', sheetId: SHEET });
      const result = await data.finalize({
        accountId: 'acc_rw',
        sheetId: SHEET,
        style: 'insight',
        titleIndex: 1,
      });
      expect(result.status).toBe('2_scripted');
      expect(result.title.length).toBeGreaterThan(0);
      const final = await readFile(join(sheetDir, 'script_final.md'), 'utf8');
      expect(final).toContain('## 钩子');
      expect(final).toContain('## 正文');
      const sheet = parseSheet(JSON.parse(await readFile(join(sheetDir, 'sheet.json'), 'utf8')) as unknown);
      expect(sheet.status).toBe('2_scripted');
      expect(sheet.step2_script?.selected_final).toBe('script_final.md');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('已 2_scripted 再定稿不同版本：默认拒绝且旧稿不变；force 覆盖', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-app-'));
    try {
      const sheetDir = await seed(root);
      const data = new RewriteData({ root, appDir, now: NOW });
      await data.run({ accountId: 'acc_rw', sheetId: SHEET });
      await data.finalize({ accountId: 'acc_rw', sheetId: SHEET, style: 'oral' });
      const finalPath = join(sheetDir, 'script_final.md');
      const original = await readFile(finalPath, 'utf8');

      await expect(
        data.finalize({ accountId: 'acc_rw', sheetId: SHEET, style: 'story' }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_FINALIZE_LOCKED', exitCode: 4 });
      expect(await readFile(finalPath, 'utf8')).toBe(original);

      const forced = await data.finalize({
        accountId: 'acc_rw',
        sheetId: SHEET,
        style: 'story',
        force: true,
      });
      expect(forced.status).toBe('2_scripted');
      expect(await readFile(finalPath, 'utf8')).not.toBe(original);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('未确认 Step 1：定稿写 script_final 但不推进状态', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-app-'));
    try {
      const sheetDir = await seed(root);
      const sheetPath = join(sheetDir, 'sheet.json');
      const raw = JSON.parse(await readFile(sheetPath, 'utf8')) as Record<string, unknown>;
      (raw['step1_brief'] as Record<string, unknown>)['confirmed_at'] = null;
      await writeFile(sheetPath, JSON.stringify(raw), 'utf8');

      const data = new RewriteData({ root, appDir, now: NOW });
      await data.run({ accountId: 'acc_rw', sheetId: SHEET });
      const result = await data.finalize({ accountId: 'acc_rw', sheetId: SHEET, style: 'oral' });
      expect(result.status).toBe('1_brief');
      expect((await readFile(join(sheetDir, 'script_final.md'), 'utf8')).length).toBeGreaterThan(0);
      const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      expect(sheet.status).toBe('1_brief');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('失败保留旧稿：不存在的报告 → finalize 报错且不改 script_final', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-app-'));
    try {
      const sheetDir = await seed(root);
      await writeFile(join(sheetDir, 'script_final.md'), '旧稿', 'utf8');
      const data = new RewriteData({ root, appDir, now: NOW });
      await expect(
        data.finalize({ accountId: 'acc_rw', sheetId: SHEET, style: 'oral' }),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_REPORT_INVALID' });
      expect(await readFile(join(sheetDir, 'script_final.md'), 'utf8')).toBe('旧稿');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('readReport：缺失/非法报告稳定错误码；已有报告可读', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-app-'));
    try {
      const sheetDir = await seed(root);
      const data = new RewriteData({ root, appDir, now: NOW });
      await expect(data.readReport('acc_rw', SHEET)).rejects.toMatchObject({
        code: 'MD_REWRITE_REPORT_INVALID',
      });
      await writeFile(join(sheetDir, 'rewrite_report.json'), '{broken', 'utf8');
      await expect(data.readReport('acc_rw', SHEET)).rejects.toMatchObject({
        code: 'MD_REWRITE_REPORT_INVALID',
      });
      await rm(join(sheetDir, 'rewrite_report.json'), { force: true });
      await data.run({ accountId: 'acc_rw', sheetId: SHEET });
      const report = await data.readReport('acc_rw', SHEET);
      expect(report.sheetId).toBe(SHEET);
      expect(report.variants).toHaveLength(3);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('FileRewriteCache：非法键拒绝、损坏 JSON 删除、过期删除', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-rw-cache-'));
    try {
      let current = new Date('2026-01-05T00:00:00.000Z');
      const cache = new FileRewriteCache(dir, () => current);
      const key = 'a'.repeat(64);
      await cache.set(key, { created_at: '2026-01-05T00:00:00.000Z', value: 1 });
      expect(await cache.get(key)).toMatchObject({ value: 1 });
      await expect(cache.get('../escape')).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });

      const corrupt = 'b'.repeat(64);
      await writeFile(join(dir, `${corrupt}.json`), '{broken', 'utf8');
      expect(await cache.get(corrupt)).toBeUndefined();

      current = new Date('2026-01-20T00:00:00.000Z');
      expect(await cache.get(key)).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('sourceFromDeconstruct：缺报告报错；有报告返回逐字稿', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-rw-ui-app-'));
    try {
      const sheetDir = await seed(root);
      const data = new RewriteData({ root, appDir, now: NOW });
      await expect(
        data.sourceFromDeconstruct('acc_rw', SHEET),
      ).rejects.toMatchObject({ code: 'MD_REWRITE_INVALID' });
      await writeFile(
        join(sheetDir, 'deconstruct_report.json'),
        JSON.stringify({ transcript: { text: '拆解逐字稿原文' } }),
        'utf8',
      );
      const source = await data.sourceFromDeconstruct('acc_rw', SHEET);
      expect(source.text).toBe('拆解逐字稿原文');
      expect(source.comments).toEqual([]);
      expect(await data.persona('acc_rw')).toMatchObject({ role: '店主' });
      expect(await data.persona('acc_missing')).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
