import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { openDatabase, runMigrations, type Db } from '../src/storage/db.js';
import { Workspace } from '../src/storage/workspace.js';
import { AnalyticsService } from '../src/analytics/service.js';
import type { ModelRegistry } from '../src/pi/models.js';
import { MaitianCollectors } from '../src/maitian/collectors.js';
import type { LoginDoctorService } from '../src/maitian/login-doctor.js';
import { parseMaitianNum } from '../src/maitian/parse-num.js';
import { backfillTotals } from '../src/maitian/platforms/types.js';
import { PLATFORM_ADAPTERS } from '../src/maitian/platforms/index.js';
import { MAITIAN_PLATFORMS, type MaitianPlatform } from '../src/maitian/types.js';
import type { ChromiumCdpDriver } from '../src/browser/cdp-driver.js';

let root: string;
let db: Db;
let collectors: MaitianCollectors;

const EXPECTED_LOGIN_URLS: Record<MaitianPlatform, string> = {
  bilibili: 'https://member.bilibili.com/platform/home',
  douyin: 'https://creator.douyin.com/',
  xhs: 'https://creator.xiaohongshu.com/login',
  channels: 'https://channels.weixin.qq.com/',
  wechat: 'https://mp.weixin.qq.com/',
  youtube: 'https://studio.youtube.com/',
  x: 'https://x.com/home',
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-maitian-platforms-'));
  const workspace = new Workspace(root);
  await workspace.ensureLayout();
  db = openDatabase(join(root, 'mediadesk.db'));
  runMigrations(db);
  const analytics = new AnalyticsService({
    db,
    models: {} as ModelRegistry,
    getWechatAccessToken: async () => null,
  });
  collectors = new MaitianCollectors(
    db,
    () => ({}) as ChromiumCdpDriver,
    {} as LoginDoctorService,
    analytics,
  );
});

afterAll(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('麦田 7 平台真实采集契约', () => {
  test('7 个平台适配器全部注册且登录 URL 1:1 对齐麦田', () => {
    expect(MAITIAN_PLATFORMS).toHaveLength(7);
    for (const definition of MAITIAN_PLATFORMS) {
      const adapter = PLATFORM_ADAPTERS[definition.platform];
      expect(adapter, definition.platform).toBeDefined();
      expect(adapter.id).toBe(definition.platform);
      expect(adapter.loginUrl).toBe(EXPECTED_LOGIN_URLS[definition.platform]);
      expect(typeof adapter.check).toBe('function');
      expect(typeof adapter.collectFollowers).toBe('function');
      expect(typeof adapter.collectWorks).toBe('function');
    }
  });

  test('parseMaitianNum 精确复刻麦田数字解析（万/萬/亿/K/M/千分位）', () => {
    expect(parseMaitianNum('1.2万')).toBe(12000);
    expect(parseMaitianNum('578.3 萬')).toBe(5783000);
    expect(parseMaitianNum('6,017')).toBe(6017);
    expect(parseMaitianNum('5.3K')).toBe(5300);
    expect(parseMaitianNum('1.2M')).toBe(1200000);
    expect(parseMaitianNum('3.5亿')).toBe(350000000);
    expect(parseMaitianNum(null)).toBeNull();
    expect(parseMaitianNum('暂无数据')).toBeNull();
  });

  test('历史粉丝按 total - todayNet 倒推每日总数（B站 90 天算法）', () => {
    const history = backfillTotals(
      [
        { day: '2026-12-08', net: 10 },
        { day: '2026-12-09', net: 20 },
        { day: '2026-12-10', net: 30 },
      ],
      1030,
      30,
    );
    expect(history.map((item) => item.total)).toEqual([950, 970, 1000]);
    expect(history.map((item) => item.day)).toEqual([
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ]);
  });

  test('历史粉丝回填写穿 maitian_follower_history + channel_daily_snapshots，且不覆盖更高优先级实测值', async () => {
    const internal = collectors as unknown as {
      saveFollowerHistory(
        platform: MaitianPlatform,
        history: Array<{ day: string; total?: number | null }>,
        todayTotal: number,
      ): void;
      writeThroughChannel(
        platform: MaitianPlatform,
        check: {
          loggedIn: boolean;
          status: 'logged_in';
          nickname: string | null;
          avatarUrl: string | null;
          platformUid: string | null;
          profileUrl: string | null;
          reason: string | null;
        },
        followers: number | null,
        works: Array<{ views: number | null; likes: number | null }>,
        historyDays: number,
      ): Promise<string | null>;
    };
    internal.saveFollowerHistory(
      'bilibili',
      [
        { day: '2026-12-01', total: 1000 },
        { day: '2026-12-02', total: 1050 },
        { day: '2026-12-03', total: 1090 },
      ],
      1120,
    );
    const accountId = await internal.writeThroughChannel(
      'bilibili',
      {
        loggedIn: true,
        status: 'logged_in',
        nickname: '测试UP',
        avatarUrl: null,
        platformUid: '12345',
        profileUrl: 'https://space.bilibili.com/12345',
        reason: null,
      },
      1120,
      [{ views: 5000, likes: 200 }],
      90,
    );
    expect(accountId).not.toBeNull();
    const rows = db
      .prepare(
        'SELECT stat_date, followers FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date ASC',
      )
      .all<{ stat_date: string; followers: number }>(accountId);
    const byDate = new Map(rows.map((row) => [row.stat_date, row.followers]));
    expect(byDate.get('2026-12-01')).toBe(1000);
    expect(byDate.get('2026-12-02')).toBe(1050);
    expect(byDate.get('2026-12-03')).toBe(1090);

    // 已存在更高优先级实测值的日期，不得被 backfill 覆盖。
    db.prepare(
      `INSERT INTO channel_daily_snapshots
        (id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at)
       VALUES ('manual-1', ?, '2026-12-01', 8888, NULL, NULL, NULL, '2026-12-01T00:00:00.000Z')
       ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET followers = 8888`,
    ).run(accountId);
    await internal.writeThroughChannel(
      'bilibili',
      {
        loggedIn: true,
        status: 'logged_in',
        nickname: '测试UP',
        avatarUrl: null,
        platformUid: '12345',
        profileUrl: null,
        reason: null,
      },
      1120,
      [],
      90,
    );
    const after = db
      .prepare(
        "SELECT followers FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = '2026-12-01'",
      )
      .get<{ followers: number }>(accountId);
    expect(after?.followers).toBe(8888);
  });
});
