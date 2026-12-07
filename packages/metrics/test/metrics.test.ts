import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount } from '@mediadesk/core';
import {
  aggregateTrend,
  dateWindow,
  importMetrics,
  saveSnapshot,
  sourcePriority,
  summarize,
} from '../src/index.js';

const ACCOUNT = 'acc_metrics';
const PA = 'pa_11112222';
const NOW = () => new Date('2026-12-07T03:00:00.000Z');

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-metrics-'));
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '指标账号', role: '店主', audience: '顾客' });
  return root;
}

function platformAccount(
  id = PA,
  platform: 'douyin' | 'youtube' = 'douyin',
  status: 'manual' | 'connected' | 'unverified' | 'expired' = 'manual',
) {
  return {
    schema_version: 1 as const,
    platform_account_id: id,
    platform,
    display_name: `${platform}-${id}`,
    auth_kind: 'manual_import' as const,
    capabilities: {
      publish: 'none' as const,
      metrics: true,
      requires_qualification: false,
      requires_oauth: false,
      export_only: true,
    },
    status,
    account_id: ACCOUNT,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };
}

describe('指标快照与来源优先级', () => {
  it('缺失指标为 null；同日同源重复为 duplicate；高优先级覆盖低优先级', async () => {
    const root = await setup();
    try {
      const manual = await saveSnapshot(root, {
        accountId: ACCOUNT,
        platform: 'douyin',
        platformAccountId: PA,
        date: '2026-12-06',
        followers: 1000,
        reads: null,
        plays: 500,
        source: 'manual',
        now: NOW,
      });
      expect(manual.snapshot.reads).toBeNull();
      expect(manual.snapshot.quality).toBe('partial');

      // 同源重复 → duplicate。
      const dup = await saveSnapshot(root, {
        accountId: ACCOUNT,
        platform: 'douyin',
        platformAccountId: PA,
        date: '2026-12-06',
        followers: 1000,
        reads: null,
        plays: 500,
        source: 'manual',
        now: NOW,
      });
      expect(dup.duplicate).toBe(true);

      // 高优先级（official_api）覆盖。
      const official = await saveSnapshot(root, {
        accountId: ACCOUNT,
        platform: 'douyin',
        platformAccountId: PA,
        date: '2026-12-06',
        followers: 1200,
        reads: 3000,
        plays: 800,
        dailyNew: 20,
        source: 'official_api',
        now: NOW,
      });
      expect(official.keptExisting).toBe(false);
      expect(official.snapshot.followers).toBe(1200);
      expect(official.snapshot.quality).toBe('complete');

      // 低优先级（manual）不覆盖 official。
      const low = await saveSnapshot(root, {
        accountId: ACCOUNT,
        platform: 'douyin',
        platformAccountId: PA,
        date: '2026-12-06',
        followers: 999,
        source: 'manual',
        now: NOW,
      });
      expect(low.keptExisting).toBe(true);
      expect(low.snapshot.followers).toBe(1200);

      expect(sourcePriority('official_api')).toBeGreaterThan(sourcePriority('user_import'));
      expect(sourcePriority('user_import')).toBeGreaterThan(sourcePriority('manual'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法日期拒绝', async () => {
    const root = await setup();
    try {
      await expect(
        saveSnapshot(root, {
          accountId: ACCOUNT,
          platform: 'douyin',
          platformAccountId: PA,
          date: '2026-13-40',
          followers: 1,
          source: 'manual',
          now: NOW,
        }),
      ).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('7/14 天趋势聚合', () => {
  it('窗口长度正确；缺失日为 null（不插值）；有值按日求和', () => {
    const dates = dateWindow(NOW(), 7);
    expect(dates).toHaveLength(7);
    expect(dates.at(-1)).toBe('2026-12-07');

    const trend = aggregateTrend(
      [
        {
          schema_version: 1,
          snapshot_id: 'ms_11112222',
          account_id: ACCOUNT,
          platform: 'douyin',
          platform_account_id: PA,
          date: '2026-12-07',
          followers: 1200,
          reads: 3000,
          plays: null,
          daily_new: 20,
          source: 'official_api',
          quality: 'partial',
          raw_hash: 'a'.repeat(64),
          observed_at: '2026-12-07T00:00:00.000Z',
          created_at: '2026-12-07T00:00:00.000Z',
          updated_at: '2026-12-07T00:00:00.000Z',
        },
      ],
      dates,
    );
    const today = trend.find((point) => point.date === '2026-12-07');
    expect(today).toEqual({ date: '2026-12-07', followers: 1200, reads: 3000, plays: null, daily_new: 20 });
    const emptyDay = trend.find((point) => point.date === '2026-12-01');
    expect(emptyDay).toEqual({ date: '2026-12-01', followers: null, reads: null, plays: null, daily_new: null });
  });
});

describe('CSV/JSON 导入', () => {
  it('导入新增/重复；缺失值 N/A 保持 null；非法日期/平台/负数行级失败', async () => {
    const root = await setup();
    try {
      const csv = [
        'platform,platform_account_id,date,followers,reads,plays,daily_new',
        `douyin,${PA},2026-12-06,1000,N/A,500,10`,
        `douyin,${PA},2026-12-06,1000,N/A,500,10`,
        `douyin,${PA},2026-13-01,1,1,1,1`,
        `bogus,${PA},2026-12-06,1,1,1,1`,
        `douyin,${PA},2026-12-05,-1,1,1,1`,
      ].join('\n');
      const result = await importMetrics({ root, accountId: ACCOUNT, content: csv, now: NOW });
      expect(result.added).toBe(1);
      expect(result.duplicate).toBe(1);
      expect(result.failed.map((entry) => entry.line)).toEqual([4, 5, 6]);
      expect(result.failed[0]?.reason).toContain('date');
      expect(result.failed[1]?.reason).toContain('platform');
      expect(result.failed[2]?.reason).toContain('followers');
      expect(result.total).toBe(5);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('JSON 导入 + 汇总：总粉丝/渠道占比/同步状态；作品缺失为 null', async () => {
    const root = await setup();
    try {
      const json = JSON.stringify([
        { platform: 'douyin', platform_account_id: PA, date: '2026-12-07', followers: 1000, reads: 2000, plays: 500, daily_new: 10 },
        { platform: 'youtube', platform_account_id: 'pa_33334444', date: '2026-12-07', followers: 3000, reads: 4000, plays: null, daily_new: 30 },
      ]);
      const result = await importMetrics({ root, accountId: ACCOUNT, content: json, now: NOW });
      expect(result.added).toBe(2);

      const summary = await summarize(root, {
        accountId: ACCOUNT,
        platforms: [platformAccount(PA, 'douyin'), platformAccount('pa_33334444', 'youtube')] as never,
        windowDays: 7,
        now: NOW,
      });
      expect(summary.totals.followers).toBe(4000);
      expect(summary.platforms.find((entry) => entry.platform_account_id === PA)?.followers_share).toBe(0.25);
      expect(summary.platforms.find((entry) => entry.platform_account_id === 'pa_33334444')?.followers_share).toBe(0.75);
      expect(summary.trend).toHaveLength(7);
      expect(summary.works).toEqual([]);
      expect(summary.sync.connected).toBe(2);
      // 两个平台均有快照 → synced。
      expect(summary.platforms.find((entry) => entry.platform_account_id === PA)?.sync_status).toBe('synced');
      expect(summary.platforms.find((entry) => entry.platform_account_id === 'pa_33334444')?.sync_status).toBe(
        'synced',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('作品表现排序：阅读降序，缺失最后，再按播放/点赞；同步状态过期/未连接/已同步转换', async () => {
    const root = await setup();
    try {
      const worksDir = join(root, 'workspaces', ACCOUNT, 'metrics', 'works');
      await mkdir(worksDir, { recursive: true });
      const work = (id: string, reads: number | null, plays: number | null, likes: number | null) => ({
        schema_version: 1,
        account_id: ACCOUNT,
        platform: 'douyin',
        work_id: id,
        title: id,
        url: null,
        published_at: null,
        reads,
        likes,
        plays,
        source: 'user_import',
        observed_at: '2026-12-07T00:00:00.000Z',
      });
      await writeFile(join(worksDir, 'a.json'), JSON.stringify(work('a', 100, 900, 5)));
      await writeFile(join(worksDir, 'b.json'), JSON.stringify(work('b', 500, 10, 2)));
      await writeFile(join(worksDir, 'c.json'), JSON.stringify(work('c', null, 999, 1)));
      await writeFile(join(worksDir, 'd.json'), JSON.stringify(work('d', null, 1, 9)));

      await saveSnapshot(root, {
        accountId: ACCOUNT,
        platform: 'douyin',
        platformAccountId: PA,
        date: '2026-12-07',
        followers: 100,
        source: 'user_import',
        now: NOW,
      });
      const summary = await summarize(root, {
        accountId: ACCOUNT,
        platforms: [
          platformAccount(PA, 'douyin', 'expired'),
          platformAccount('pa_33334444', 'youtube', 'unverified'),
        ] as never,
        windowDays: 7,
        now: NOW,
      });
      expect(summary.works.map((entry) => entry.work_id)).toEqual(['b', 'a', 'c', 'd']);
      expect(summary.platforms.find((entry) => entry.platform_account_id === PA)?.sync_status).toBe('expired');
      expect(summary.platforms.find((entry) => entry.platform_account_id === 'pa_33334444')?.sync_status).toBe(
        'not_connected',
      );

      // 凭据恢复 connected → 已同步。
      const recovered = await summarize(root, {
        accountId: ACCOUNT,
        platforms: [platformAccount(PA, 'douyin', 'connected')] as never,
        windowDays: 7,
        now: NOW,
      });
      expect(recovered.platforms[0]?.sync_status).toBe('synced');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
