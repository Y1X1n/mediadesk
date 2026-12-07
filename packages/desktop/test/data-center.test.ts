import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount } from '@mediadesk/core';
import { saveSnapshot } from '@mediadesk/metrics';
import { DataCenterData } from '../src/main/data-center.js';
import type { ConnectorData } from '../src/main/connectors.js';

const ACCOUNT = 'acc_dc';
const PA = 'pa_11112222';
const NOW = () => new Date('2026-12-07T03:00:00.000Z');

/** 极简 ConnectorData stub：只返回 list()。 */
function connectorsStub(accounts: Array<{ id: string; platform: string; displayName: string; status: string }>): ConnectorData {
  return {
    async list() {
      return accounts.map((entry) => ({
        platformAccountId: entry.id,
        platform: entry.platform,
        displayName: entry.displayName,
        authKind: 'manual_import',
        credentialRef: null,
        externalId: null,
        status: entry.status,
        capabilities: {
          publish: 'none',
          metrics: true,
          requires_qualification: false,
          requires_oauth: false,
          export_only: true,
        },
        accountId: ACCOUNT,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      }));
    },
  } as unknown as ConnectorData;
}

describe('桌面数据中心数据层（F39）', () => {
  it('汇总：缺失指标 N/A（null）、渠道占比、同步状态；无快照为空趋势', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-dc-'));
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1, name: '数据中心', role: '店主', audience: '顾客' });
      const data = new DataCenterData(
        root,
        connectorsStub([
          { id: PA, platform: 'douyin', displayName: '抖音号', status: 'manual' },
          { id: 'pa_33334444', platform: 'youtube', displayName: 'YouTube', status: 'unverified' },
        ]),
        NOW,
      );

      // 空库：趋势 7 天全 null；同步 connected=1（manual 计入），missing=1。
      const empty = await data.summary({ accountId: ACCOUNT, windowDays: 7 });
      expect(empty.trend).toHaveLength(7);
      expect(empty.trend.every((point) => point.followers === null)).toBe(true);
      expect(empty.totals.followers).toBeNull();
      expect(empty.sync).toEqual({ connected: 1, missing: 1, lastSyncedAt: null });

      // 写入一个平台快照（缺失 reads）。
      await saveSnapshot(root, {
        accountId: ACCOUNT,
        platform: 'douyin',
        platformAccountId: PA,
        date: '2026-12-07',
        followers: 1000,
        reads: null,
        plays: 500,
        dailyNew: 10,
        source: 'user_import',
        now: NOW,
      });
      const summary = await data.summary({ accountId: ACCOUNT, windowDays: 14 });
      expect(summary.windowDays).toBe(14);
      expect(summary.totals.followers).toBe(1000);
      expect(summary.totals.reads).toBeNull();
      const douyin = summary.platforms.find((entry) => entry.platformAccountId === PA);
      expect(douyin?.followers).toBe(1000);
      expect(douyin?.reads).toBeNull();
      expect(douyin?.followersShare).toBe(1);
      expect(douyin?.syncStatus).toBe('synced');
      // 未同步的平台保持 N/A。
      const youtube = summary.platforms.find((entry) => entry.platformAccountId === 'pa_33334444');
      expect(youtube?.followers).toBeNull();
      expect(youtube?.followersShare).toBeNull();
      expect(youtube?.syncStatus).toBe('not_connected');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('导入：成功/重复/行级失败；跨账号隔离', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-dc-'));
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1, name: '数据中心', role: '店主', audience: '顾客' });
      await initAccount({ root, id: 'acc_other', mode: 1, name: '其他', role: '店主', audience: '顾客' });
      const data = new DataCenterData(root, connectorsStub([]), NOW);
      const csv = [
        'platform,platform_account_id,date,followers,reads,plays,daily_new',
        `douyin,${PA},2026-12-07,1000,N/A,500,10`,
        `douyin,${PA},2026-12-07,1000,N/A,500,10`,
        `douyin,${PA},2026-13-01,1,1,1,1`,
      ].join('\n');
      const result = await data.importMetrics({ accountId: ACCOUNT, content: csv });
      expect(result.added).toBe(1);
      expect(result.duplicate).toBe(1);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]?.line).toBe(4);

      // 跨账号隔离：其他账号看不到本账号快照。
      const other = await new DataCenterData(root, connectorsStub([]), NOW).summary({
        accountId: 'acc_other',
        windowDays: 7,
      });
      expect(other.totals.followers).toBeNull();
      expect(other.trend.every((point) => point.followers === null)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
