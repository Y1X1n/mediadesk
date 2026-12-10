import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { nowIso } from '../infra/errors.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { NeedsHumanActionError } from '../browser/cdp-driver.js';
import type { AnalyticsService } from '../analytics/service.js';
import { parseCompactNumber, parseRelativeDate } from '../benchmark/parse.js';
import type { LoginDoctorService } from './login-doctor.js';
import {
  MAITIAN_PLATFORMS,
  PLATFORM_BY_ID,
  type FollowerCollectResult,
  type MaitianPlatform,
  type MaitianWork,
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

interface SnapshotRow {
  id: string;
  platform: string;
  platform_item_id: string;
  captured_on: string;
  days_since_publish: number;
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  created_at: string;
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
          state.enabled &&
          state.loginStatus === 'logged_in' &&
          (platforms === undefined || platforms.includes(state.platform)),
      );
    if (states.length === 0) {
      throw new Error('没有已登录的平台；请先执行「全部体检」，再采集粉丝。');
    }
    const results: FollowerCollectResult[] = [];
    for (const state of states) {
      const definition = PLATFORM_BY_ID[state.platform];
      const cdp = this.getCdp();
      try {
        const raw = await cdp.withTab(
          definition.followerUrl,
          async (tab) => {
            const rawValues = await tab.evaluate<{
              nickname: string;
              text: string;
              url: string;
            }>(`(() => {
              const cfg = ${JSON.stringify(definition.followerSelectors)};
              const textOf = (el) => (el && (el.innerText || el.textContent)) ? (el.innerText || el.textContent).trim() : '';
              let text = '';
              for (const selector of cfg) {
                const el = document.querySelector(selector);
                if (el) { const value = textOf(el); if (value.length > text.length) text = value; }
              }
              if (text.length === 0) text = document.body ? (document.body.innerText || '') : '';
              const nickSelectors = ${JSON.stringify(definition.nicknameSelectors)};
              let nickname = '';
              for (const selector of nickSelectors) {
                const el = document.querySelector(selector);
                if (el) { const value = textOf(el); if (value) { nickname = value.slice(0, 80); break; } }
              }
              return { nickname, text: text.slice(0, 8000), url: location.href };
            })()`);
            return rawValues;
          },
          { rateLimitKey: `maitian:${state.platform}`, waitMs: 1000, timeoutMs: 35_000 },
        );
        const followers = parseFollowerCount(raw.text);
        if (followers === null) {
          results.push({
            platform: state.platform,
            label: state.label,
            followers: null,
            nickname: raw.nickname || state.accountNickname,
            error: '未读取到粉丝数（页面结构可能变化）',
            collectedAt: nowIso(),
          });
          continue;
        }
        const nickname =
          raw.nickname.trim().length > 0 ? raw.nickname.trim() : state.accountNickname;
        this.saveFollowers(state.platform, followers, nickname);
        await this.syncAnalytics(state.platform, nickname ?? state.label, followers);
        results.push({
          platform: state.platform,
          label: state.label,
          followers,
          nickname,
          error: null,
          collectedAt: nowIso(),
        });
      } catch (error) {
        if (error instanceof NeedsHumanActionError) {
          this.doctor.markStatus(state.platform, 'logged_out', null, error.reason);
        }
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
          state.enabled &&
          state.loginStatus === 'logged_in' &&
          (platforms === undefined || platforms.includes(state.platform)),
      );
    if (states.length === 0) {
      throw new Error('没有已登录的平台；请先执行「全部体检」，再采集作品。');
    }
    const results: WorkCollectResultItem[] = [];
    for (const state of states) {
      const definition = PLATFORM_BY_ID[state.platform];
      const cdp = this.getCdp();
      try {
        const rows = await cdp.withTab(
          definition.worksUrl,
          async (tab) => {
            return tab.evaluate<WorkRaw[]>(`(() => {
              const cfg = ${JSON.stringify(definition.worksRowSelectors)};
              const textOf = (el) => (el && (el.innerText || el.textContent)) ? (el.innerText || el.textContent).trim() : '';
              const seen = new Set();
              const rows = [];
              for (const selector of cfg) {
                for (const node of Array.from(document.querySelectorAll(selector))) {
                  const anchor = node.querySelector('a[href]') || (node.href ? node : null);
                  const href = anchor && anchor.href ? anchor.href : '';
                  let title = anchor ? textOf(anchor) : '';
                  if (!title) title = textOf(node).split('\\n').map((line) => line.trim()).filter(Boolean)[0] || '';
                  if (!title) continue;
                  const key = href || title;
                  if (seen.has(key)) continue;
                  seen.add(key);
                  const img = node.querySelector('img');
                  rows.push({
                    title: title.slice(0, 200),
                    url: href,
                    metricsText: textOf(node).slice(0, 800),
                    publishedText: (textOf(node).match(/(\\d+\\s*(?:分钟|小时|天|周)前|昨天|前天|\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}月\\d{1,2}日)/) || [])[1] || '',
                    coverUrl: img ? (img.currentSrc || img.src || '') : '',
                  });
                  if (rows.length >= 30) break;
                }
                if (rows.length >= 30) break;
              }
              return rows;
            })()`);
          },
          { rateLimitKey: `maitian:${state.platform}`, waitMs: 1000, timeoutMs: 40_000 },
        );
        if (rows.length === 0) {
          results.push({
            platform: state.platform,
            label: state.label,
            collected: 0,
            inserted: 0,
            error: '未读取到作品列表（页面结构可能变化或账号暂无作品）',
          });
          continue;
        }
        const parsed = parseWorkRows(state.platform, rows);
        let inserted = 0;
        for (const work of parsed) {
          if (this.upsertWork(work)) {
            inserted += 1;
          }
          this.saveSnapshot(work);
        }
        results.push({
          platform: state.platform,
          label: state.label,
          collected: parsed.length,
          inserted,
          error: null,
        });
      } catch (error) {
        if (error instanceof NeedsHumanActionError) {
          this.doctor.markStatus(state.platform, 'logged_out', null, error.reason);
        }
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
    const today = new Date().toISOString().slice(0, 10);
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO maitian_follower_history (id, platform, stat_date, followers, collected_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(platform, stat_date) DO UPDATE SET followers = excluded.followers,
           collected_at = excluded.collected_at`,
      )
      .run(randomUUID(), platform, today, followers, now);
    this.db
      .prepare(
        `UPDATE maitian_platform_states SET account_nickname = COALESCE(?, account_nickname),
          updated_at = ? WHERE platform = ?`,
      )
      .run(nickname, now, platform);
  }

  private async syncAnalytics(
    platform: MaitianPlatform,
    handleName: string,
    followers: number,
  ): Promise<void> {
    const analyticsPlatform = platform === 'xhs' ? 'xiaohongshu' : platform;
    const existing = this.analytics
      .listChannelAccounts()
      .find((account) => account.platform === analyticsPlatform);
    const account = this.analytics.upsertChannelAccount({
      ...(existing === undefined ? {} : { id: existing.id }),
      platform: analyticsPlatform,
      handleName,
      authMode: 'portal_manual',
      followers,
    });
    this.analytics.recordSnapshot({ channelAccountId: account.id, followers });
  }

  private upsertWork(work: ParsedWork): boolean {
    const now = nowIso();
    const existing = this.db
      .prepare('SELECT id FROM maitian_account_works WHERE platform = ? AND platform_item_id = ?')
      .get<{ id: string }>(work.platform, work.platformItemId);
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
        work.platform,
        work.platformItemId,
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

  private saveSnapshot(work: ParsedWork): void {
    if (work.daysSincePublish === null || work.daysSincePublish > 30) {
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
        work.platform,
        work.platformItemId,
        capturedOn,
        work.daysSincePublish,
        work.views,
        work.likes,
        work.collects,
        work.comments,
        work.shares,
        now,
      );
  }
}

export type { SnapshotRow };
export { MAITIAN_PLATFORMS };
