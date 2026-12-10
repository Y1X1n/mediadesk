import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { nowIso } from '../infra/errors.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import type { AnalyticsService } from '../analytics/service.js';
import { parseCompactNumber, parseRelativeDate } from '../benchmark/parse.js';
import type { LoginDoctorService } from './login-doctor.js';
import { PLATFORM_ADAPTERS } from './platforms/index.js';
import {
  MAITIAN_PLATFORMS,
  PLATFORM_BY_ID,
  type FollowerCollectResult,
  type MaitianPlatform,
  type MaitianWork,
  type PlatformSyncResult,
  type WorkCollectResultItem,
} from './types.js';

interface WorkRaw {
  title: string;
  url: string;
  metricsText: string;
  publishedText: string;
  coverUrl: string;
}

export interface ParsedWork {
  platform: string;
  platformItemId: string;
  title: string;
  url: string | null;
  publishedAt: string | null;
  daysSincePublish: number | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
}

export function parseFollowerCount(text: string): number | null {
  for (const label of ['粉丝', '关注者', '订阅者', '用户总数', '用户数', '关注人数', 'followers']) {
    const labelFirst = new RegExp(`${label}[:：]?\\s*([\\d.,]+\\s*[万亿wW]?)`, 'i').exec(text);
    if (labelFirst !== null && labelFirst[1] !== undefined) {
      const value = parseCompactNumber(labelFirst[1]);
      if (value !== null) return value;
    }
    const valueFirst = new RegExp(`([\\d.,]+\\s*[万亿wW]?)\\s*${label}`, 'i').exec(text);
    if (valueFirst !== null && valueFirst[1] !== undefined) {
      const value = parseCompactNumber(valueFirst[1]);
      if (value !== null) return value;
    }
  }
  return null;
}

function metricOf(text: string, labels: string[]): number | null {
  for (const label of labels) {
    const labelFirst = new RegExp(`${label}[:：]?\\s*([\\d.,]+\\s*[万亿wW]?)`, 'i').exec(text);
    if (labelFirst !== null && labelFirst[1] !== undefined) {
      return parseCompactNumber(labelFirst[1]);
    }
    const valueFirst = new RegExp(`([\\d.,]+\\s*[万亿wW]?)\\s*${label}`, 'i').exec(text);
    if (valueFirst !== null && valueFirst[1] !== undefined) {
      return parseCompactNumber(valueFirst[1]);
    }
  }
  return null;
}

function itemIdOf(platform: MaitianPlatform, url: string, title: string): string {
  const patterns: Record<string, RegExp> = {
    douyin: /\/video\/(\d+)/,
    bilibili: /\/video\/(BV[0-9A-Za-z]+|av\d+)/,
    xhs: /\/(?:explore|note|notes)\/([^/?#]+)/,
    channels: /\/post\/([^/?#]+)/,
    wechat: /\/s\/([^/?#]+)/,
    youtube: /[?&]v=([^&#]+)/,
    x: /\/status\/(\d+)/,
  };
  const matched = patterns[platform]?.exec(url)?.[1];
  if (matched !== undefined) {
    return matched;
  }
  return `hash-${createHash('sha256').update(`${platform}:${title}`).digest('hex').slice(0, 16)}`;
}

export function parseWorkRows(
  platform: MaitianPlatform,
  rows: WorkRaw[],
  now = Date.now(),
): ParsedWork[] {
  const seen = new Set<string>();
  const results: ParsedWork[] = [];
  for (const row of rows) {
    const title = row.title.trim();
    if (title.length === 0) {
      continue;
    }
    const metricsText = row.metricsText;
    const publishedAt = parseRelativeDate(row.publishedText, now);
    const publishedTime = publishedAt === null ? null : Date.parse(publishedAt);
    const daysSincePublish =
      publishedTime === null || !Number.isFinite(publishedTime)
        ? null
        : Math.max(0, Math.floor((now - publishedTime) / 86_400_000));
    const itemId = itemIdOf(platform, row.url, title);
    if (seen.has(itemId)) {
      continue;
    }
    seen.add(itemId);
    results.push({
      platform,
      platformItemId: itemId,
      title,
      url: row.url.length > 0 ? row.url : null,
      publishedAt,
      daysSincePublish,
      views: metricOf(metricsText, ['播放', '观看', '阅读', 'views']),
      likes: metricOf(metricsText, ['点赞', '赞', 'likes']),
      collects: metricOf(metricsText, ['收藏', 'favorites']),
      comments: metricOf(metricsText, ['评论', 'comments']),
      shares: metricOf(metricsText, ['转发', '分享', 'shares']),
    });
  }
  return results;
}

function analyticsPlatformOf(platform: MaitianPlatform): string {
  return platform === 'xhs' ? 'xiaohongshu' : platform;
}

export class MaitianCollectors {
  constructor(
    private readonly db: Db,
    private readonly getCdp: () => ChromiumCdpDriver,
    private readonly doctor: LoginDoctorService,
    private readonly analytics: AnalyticsService,
  ) {}

  async collectFollowers(platforms?: string[]): Promise<FollowerCollectResult[]> {
    const states = this.doctor
      .listStates()
      .filter(
        (state) =>
          state.enabled && (platforms === undefined || platforms.includes(state.platform)),
      );
    if (states.length === 0) {
      throw new Error('没有启用的平台；请先在「平台登录与发布」页启用平台。');
    }
    const results: FollowerCollectResult[] = [];
    for (const state of states) {
      const check = await this.doctor.checkPlatform(state.platform);
      if (check.status !== 'logged_in') {
        results.push({
          platform: state.platform,
          label: state.label,
          followers: null,
          nickname: state.accountNickname,
          error: check.reason,
          collectedAt: nowIso(),
        });
        continue;
      }
      try {
        const profile = await PLATFORM_ADAPTERS[state.platform].check(this.getCdp());
        const followers = await PLATFORM_ADAPTERS[state.platform].collectFollowers(
          this.getCdp(),
          profile,
        );
        this.saveFollowerHistory(state.platform, followers.history, followers.total);
        this.saveFollowers(state.platform, followers.total, followers.nickname ?? state.accountNickname);
        await this.syncAnalytics(state.platform, followers.nickname ?? state.accountNickname ?? state.label, followers);
        results.push({
          platform: state.platform,
          label: state.label,
          followers: followers.total,
          nickname: followers.nickname ?? state.accountNickname,
          error: null,
          collectedAt: nowIso(),
        });
      } catch (error) {
        results.push({
          platform: state.platform,
          label: state.label,
          followers: null,
          nickname: state.accountNickname,
          error: error instanceof Error ? error.message : String(error),
          collectedAt: nowIso(),
        });
      }
    }
    return results;
  }

  async collectWorks(platforms?: string[]): Promise<WorkCollectResultItem[]> {
    const states = this.doctor
      .listStates()
      .filter(
        (state) =>
          state.enabled && (platforms === undefined || platforms.includes(state.platform)),
      );
    if (states.length === 0) {
      throw new Error('没有启用的平台；请先在「平台登录与发布」页启用平台。');
    }
    const results: WorkCollectResultItem[] = [];
    for (const state of states) {
      const check = await this.doctor.checkPlatform(state.platform);
      if (check.status !== 'logged_in') {
        results.push({
          platform: state.platform,
          label: state.label,
          collected: 0,
          inserted: 0,
          error: check.reason,
        });
        continue;
      }
      try {
        const profile = await PLATFORM_ADAPTERS[state.platform].check(this.getCdp());
        const works = await PLATFORM_ADAPTERS[state.platform].collectWorks(this.getCdp(), profile);
        let inserted = 0;
        for (const work of works) {
          if (this.upsertPlatformWork(state.platform, work)) {
            inserted += 1;
          }
          this.savePlatformSnapshot(state.platform, work);
        }
        results.push({
          platform: state.platform,
          label: state.label,
          collected: works.length,
          inserted,
          error: null,
        });
      } catch (error) {
        results.push({
          platform: state.platform,
          label: state.label,
          collected: 0,
          inserted: 0,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  }

  /** 一站式同步：精准体检 → 粉丝（含历史）+ 作品（互不阻断）→ 写穿 4 张表与渠道总览。 */
  async syncPlatform(platform: MaitianPlatform): Promise<PlatformSyncResult> {
    const definition = PLATFORM_BY_ID[platform];
    const check = await PLATFORM_ADAPTERS[platform].check(this.getCdp());
    this.doctor.markStatus(
      platform,
      check.status,
      check.nickname,
      check.status === 'logged_in' ? null : check.reason,
    );
    if (check.status !== 'logged_in') {
      return {
        platform,
        label: definition.label,
        check: { status: check.status, nickname: check.nickname, reason: check.reason },
        followers: null,
        works: null,
        channelAccountId: null,
        syncedAt: nowIso(),
      };
    }
    let followers: PlatformSyncResult['followers'];
    let followerTotal: number | null = null;
    try {
      const result = await PLATFORM_ADAPTERS[platform].collectFollowers(this.getCdp(), check);
      followerTotal = result.total;
      this.saveFollowerHistory(platform, result.history, result.total);
      this.saveFollowers(platform, result.total, result.nickname ?? check.nickname);
      followers = {
        total: result.total,
        historyDays: result.history.length,
        error: null,
      };
    } catch (error) {
      followers = {
        total: 0,
        historyDays: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    let works: PlatformSyncResult['works'];
    let collectedWorks: Awaited<ReturnType<(typeof PLATFORM_ADAPTERS)[MaitianPlatform]['collectWorks']>> = [];
    try {
      collectedWorks = await PLATFORM_ADAPTERS[platform].collectWorks(this.getCdp(), check);
      let inserted = 0;
      for (const work of collectedWorks) {
        if (this.upsertPlatformWork(platform, work)) {
          inserted += 1;
        }
        this.savePlatformSnapshot(platform, work);
      }
      works = { collected: collectedWorks.length, inserted, error: null };
    } catch (error) {
      works = {
        collected: 0,
        inserted: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    const channelAccountId = await this.writeThroughChannel(
      platform,
      check,
      followerTotal,
      collectedWorks,
      followers?.historyDays ?? 0,
    );
    return {
      platform,
      label: definition.label,
      check: { status: check.status, nickname: check.nickname, reason: check.reason },
      followers,
      works,
      channelAccountId,
      syncedAt: nowIso(),
    };
  }

  async syncAll(): Promise<PlatformSyncResult[]> {
    const states = this.doctor.listStates().filter((state) => state.enabled);
    const results: PlatformSyncResult[] = [];
    for (const state of states) {
      try {
        results.push(await this.syncPlatform(state.platform));
      } catch (error) {
        results.push({
          platform: state.platform,
          label: state.label,
          check: {
            status: 'unknown',
            nickname: null,
            reason: error instanceof Error ? error.message : String(error),
          },
          followers: null,
          works: null,
          channelAccountId: null,
          syncedAt: nowIso(),
        });
      }
    }
    return results;
  }

  listWorks(): MaitianWork[] {
    return this.db
      .prepare('SELECT * FROM maitian_account_works ORDER BY published_at DESC')
      .all<{
        id: string;
        platform: string;
        platform_item_id: string;
        title: string;
        url: string | null;
        published_at: string | null;
        views: number | null;
        likes: number | null;
        collects: number | null;
        comments: number | null;
        shares: number | null;
        collected_at: string;
      }>()
      .map((row) => ({
        id: row.id,
        platform: row.platform,
        platformItemId: row.platform_item_id,
        title: row.title,
        url: row.url,
        publishedAt: row.published_at,
        views: row.views,
        likes: row.likes,
        collects: row.collects,
        comments: row.comments,
        shares: row.shares,
        collectedAt: row.collected_at,
      }));
  }

  listFollowerHistory(limit = 90): Array<{
    platform: string;
    statDate: string;
    followers: number | null;
    collectedAt: string;
  }> {
    return this.db
      .prepare(
        'SELECT platform, stat_date, followers, collected_at FROM maitian_follower_history ORDER BY stat_date DESC LIMIT ?',
      )
      .all<{ platform: string; stat_date: string; followers: number | null; collected_at: string }>(
        limit,
      )
      .map((row) => ({
        platform: row.platform,
        statDate: row.stat_date,
        followers: row.followers,
        collectedAt: row.collected_at,
      }));
  }

  private saveFollowers(
    platform: MaitianPlatform,
    followers: number,
    nickname: string | null,
  ): void {
    this.saveFollowerHistory(platform, [], followers);
    this.db
      .prepare(
        `UPDATE maitian_platform_states SET account_nickname = COALESCE(?, account_nickname),
          updated_at = ? WHERE platform = ?`,
      )
      .run(nickname, nowIso(), platform);
  }

  private saveFollowerHistory(
    platform: MaitianPlatform,
    history: Array<{ day: string; total?: number | null }>,
    todayTotal: number,
  ): void {
    const today = new Date().toISOString().slice(0, 10);
    const now = nowIso();
    const insert = this.db.prepare(
      `INSERT INTO maitian_follower_history (id, platform, stat_date, followers, collected_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(platform, stat_date) DO UPDATE SET followers = excluded.followers,
         collected_at = excluded.collected_at`,
    );
    for (const item of history) {
      if (item.total === undefined || item.total === null) {
        continue;
      }
      insert.run(randomUUID(), platform, item.day, item.total, now);
    }
    insert.run(randomUUID(), platform, today, todayTotal, now);
  }

  private async writeThroughChannel(
    platform: MaitianPlatform,
    check: Awaited<ReturnType<(typeof PLATFORM_ADAPTERS)[MaitianPlatform]['check']>>,
    followers: number | null,
    works: Array<{ views: number | null; likes: number | null }>,
    historyDays: number,
  ): Promise<string | null> {
    const analyticsPlatform = analyticsPlatformOf(platform);
    const label = PLATFORM_BY_ID[platform].label;
    const existing = this.analytics
      .listChannelAccounts()
      .find((account) => account.platform === analyticsPlatform);
    const totalPlays = works.reduce((sum, work) => sum + (work.views ?? 0), 0);
    const totalLikes = works.reduce((sum, work) => sum + (work.likes ?? 0), 0);
    const account = this.analytics.upsertChannelAccount({
      ...(existing === undefined ? {} : { id: existing.id }),
      platform: analyticsPlatform,
      handleName: check.nickname?.trim() || existing?.handleName || label,
      platformUid: check.platformUid ?? existing?.platformUid ?? null,
      profileUrl: check.profileUrl ?? existing?.profileUrl ?? null,
      avatarUrl: check.avatarUrl ?? existing?.avatarUrl ?? null,
      authMode: 'portal_manual',
      followers: followers ?? existing?.followers ?? null,
      totalPlays: totalPlays > 0 ? totalPlays : (existing?.totalPlays ?? null),
      totalLikes: totalLikes > 0 ? totalLikes : (existing?.totalLikes ?? null),
    });
    const now = nowIso();
    this.db
      .prepare('UPDATE channel_accounts SET last_synced_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, account.id);
    if (followers !== null) {
      this.analytics.recordSnapshot({
        channelAccountId: account.id,
        followers,
        newFollowers: null,
        plays: totalPlays > 0 ? totalPlays : null,
      });
    }
    // 全部历史 backfill 日期幂等回填：仅当该日尚无实测值时才写入。
    const history = this.db
      .prepare(
        'SELECT stat_date, followers FROM maitian_follower_history WHERE platform = ? AND followers IS NOT NULL ORDER BY stat_date ASC',
      )
      .all<{ stat_date: string; followers: number }>(platform)
      .slice(-Math.max(historyDays, 0) || -90);
    const insertSnapshot = this.db.prepare(
      `INSERT INTO channel_daily_snapshots (id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at)
       VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?)
       ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET
         followers = COALESCE(channel_daily_snapshots.followers, excluded.followers)`,
    );
    for (const item of history) {
      insertSnapshot.run(randomUUID(), account.id, item.stat_date, item.followers, now);
    }
    return account.id;
  }

  private async syncAnalytics(
    platform: MaitianPlatform,
    handleName: string,
    followers: Awaited<ReturnType<(typeof PLATFORM_ADAPTERS)[MaitianPlatform]['collectFollowers']>>,
  ): Promise<void> {
    const analyticsPlatform = analyticsPlatformOf(platform);
    const existing = this.analytics
      .listChannelAccounts()
      .find((account) => account.platform === analyticsPlatform);
    const account = this.analytics.upsertChannelAccount({
      ...(existing === undefined ? {} : { id: existing.id }),
      platform: analyticsPlatform,
      handleName,
      authMode: 'portal_manual',
      followers: followers.total,
    });
    this.analytics.recordSnapshot({ channelAccountId: account.id, followers: followers.total });
  }

  private upsertPlatformWork(
    platform: MaitianPlatform,
    work: {
      platformWorkId: string;
      title: string;
      url: string | null;
      publishedAt: string | null;
      views: number | null;
      likes: number | null;
      collects: number | null;
      comments: number | null;
      shares: number | null;
    },
  ): boolean {
    const now = nowIso();
    const existing = this.db
      .prepare('SELECT id FROM maitian_account_works WHERE platform = ? AND platform_item_id = ?')
      .get<{ id: string }>(platform, work.platformWorkId);
    if (existing !== undefined) {
      this.db
        .prepare(
          `UPDATE maitian_account_works SET title = ?, url = ?, published_at = ?, views = ?,
            likes = ?, collects = ?, comments = ?, shares = ?, collected_at = ? WHERE id = ?`,
        )
        .run(
          work.title,
          work.url,
          work.publishedAt,
          work.views,
          work.likes,
          work.collects,
          work.comments,
          work.shares,
          now,
          existing.id,
        );
      return false;
    }
    this.db
      .prepare(
        `INSERT INTO maitian_account_works
          (id, platform, platform_item_id, title, url, published_at, views, likes, collects,
           comments, shares, collected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        platform,
        work.platformWorkId,
        work.title,
        work.url,
        work.publishedAt,
        work.views,
        work.likes,
        work.collects,
        work.comments,
        work.shares,
        now,
      );
    return true;
  }

  private savePlatformSnapshot(
    platform: MaitianPlatform,
    work: { platformWorkId: string; publishedAt: string | null; views: number | null; likes: number | null; collects: number | null; comments: number | null; shares: number | null },
  ): void {
    if (work.publishedAt === null) {
      return;
    }
    const published = Date.parse(work.publishedAt);
    if (!Number.isFinite(published)) {
      return;
    }
    const daysSincePublish = Math.max(0, Math.floor((Date.now() - published) / 86_400_000));
    if (daysSincePublish > 30) {
      return;
    }
    const now = nowIso();
    const capturedOn = now.slice(0, 10);
    this.db
      .prepare(
        `INSERT INTO maitian_work_snapshots
          (id, platform, platform_item_id, captured_on, days_since_publish, views, likes,
           collects, comments, shares, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(platform, platform_item_id, days_since_publish) DO UPDATE SET
           captured_on = excluded.captured_on, views = excluded.views, likes = excluded.likes,
           collects = excluded.collects, comments = excluded.comments, shares = excluded.shares,
           created_at = excluded.created_at`,
      )
      .run(
        randomUUID(),
        platform,
        work.platformWorkId,
        capturedOn,
        daysSincePublish,
        work.views,
        work.likes,
        work.collects,
        work.comments,
        work.shares,
        now,
      );
  }
}

export { MAITIAN_PLATFORMS };
