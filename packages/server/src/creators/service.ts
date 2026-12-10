import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { assertSafeUrl } from '../infra/ssrf.js';
import { parseCsv, parseMetric } from '../radar/import.js';
import type { LinkResolverService } from '../resolver/service.js';
import { parseIsoDuration } from '../resolver/adapters.js';

export interface Creator {
  id: string;
  platform: string;
  uid: string | null;
  name: string;
  profileUrl: string | null;
  avatarUrl: string | null;
  ipLocation: string | null;
  bio: string;
  tags: string[];
  followers: number | null;
  totalLikes: number | null;
  totalWorks: number | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatorWork {
  id: string;
  creatorId: string;
  platformItemId: string | null;
  title: string;
  url: string | null;
  coverUrl: string | null;
  publishedAt: string | null;
  durationSec: number | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  transcript: string | null;
  createdAt: string;
  updatedAt: string;
}

interface CreatorRow {
  id: string;
  platform: string;
  uid: string | null;
  name: string;
  profile_url: string | null;
  avatar_url: string | null;
  ip_location: string | null;
  bio: string;
  tags_json: string;
  followers: number | null;
  total_likes: number | null;
  total_works: number | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

interface WorkRow {
  id: string;
  creator_id: string;
  platform_item_id: string | null;
  title: string;
  url: string | null;
  cover_url: string | null;
  published_at: string | null;
  duration_sec: number | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
  transcript: string | null;
  created_at: string;
  updated_at: string;
}

export type CreatorMetric = 'views' | 'likes' | 'collects' | 'comments';

export interface CollectedProfileLike {
  platform: string;
  uid: string | null;
  name: string;
  profileUrl: string;
  avatarUrl: string | null;
  bio: string;
  ipLocation: string | null;
  followers: number | null;
  totalLikes: number | null;
  totalWorks: number | null;
}

export interface CollectedWorkLike {
  platformItemId: string | null;
  title: string;
  url: string | null;
  coverUrl: string | null;
  publishedAt: string | null;
  durationSec: number | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  shares: number | null;
  comments: number | null;
}

export interface CreatorOverview {
  metric: CreatorMetric;
  sampleSize: number;
  median: number | null;
  hitThreshold: number | null;
  hitCount: number;
  hits: Array<{ workId: string; title: string; value: number; ratio: number | null }>;
  commentLikeRatio: number | null;
  last30Count: number;
  series: Array<{ date: string; value: number | null }>;
}

function parseTags(text: string): string[] {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function rowToCreator(row: CreatorRow): Creator {
  return {
    id: row.id,
    platform: row.platform,
    uid: row.uid,
    name: row.name,
    profileUrl: row.profile_url,
    avatarUrl: row.avatar_url,
    ipLocation: row.ip_location,
    bio: row.bio,
    tags: parseTags(row.tags_json),
    followers: row.followers,
    totalLikes: row.total_likes,
    totalWorks: row.total_works,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToWork(row: WorkRow): CreatorWork {
  return {
    id: row.id,
    creatorId: row.creator_id,
    platformItemId: row.platform_item_id,
    title: row.title,
    url: row.url,
    coverUrl: row.cover_url,
    publishedAt: row.published_at,
    durationSec: row.duration_sec,
    views: row.views,
    likes: row.likes,
    collects: row.collects,
    shares: row.shares,
    comments: row.comments,
    transcript: row.transcript,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function medianOf(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? null;
  }
  const left = sorted[mid - 1];
  const right = sorted[mid];
  return left === undefined || right === undefined ? null : Math.round((left + right) / 2);
}

export function computeOverview(works: CreatorWork[], metric: CreatorMetric): CreatorOverview {
  const valued = works
    .map((work) => ({ work, value: work[metric] }))
    .filter(
      (entry): entry is { work: CreatorWork; value: number } =>
        entry.value !== null && Number.isFinite(entry.value),
    );
  const values = valued.map((entry) => entry.value);
  const median = medianOf(values);
  const hitThreshold = median !== null && median > 0 ? median * 2 : null;
  const hits =
    hitThreshold === null
      ? []
      : valued
          .filter((entry) => entry.value >= hitThreshold)
          .sort((a, b) => b.value - a.value)
          .map((entry) => ({
            workId: entry.work.id,
            title: entry.work.title,
            value: entry.value,
            ratio: median !== null && median > 0 ? Number((entry.value / median).toFixed(1)) : null,
          }));
  const sumLikes = works.reduce(
    (sum, work) => sum + (work.likes !== null && Number.isFinite(work.likes) ? work.likes : 0),
    0,
  );
  const sumComments = works.reduce(
    (sum, work) =>
      sum + (work.comments !== null && Number.isFinite(work.comments) ? work.comments : 0),
    0,
  );
  const commentLikeRatio =
    sumLikes > 0 ? Number(((sumComments / sumLikes) * 100).toFixed(1)) : null;
  const now = Date.now();
  const last30Count = works.filter((work) => {
    if (work.publishedAt === null) {
      return false;
    }
    const time = Date.parse(work.publishedAt);
    return Number.isFinite(time) && now - time <= 30 * 86_400_000;
  }).length;
  const series = [...works]
    .sort((a, b) => Date.parse(a.publishedAt ?? '') - Date.parse(b.publishedAt ?? ''))
    .slice(-20)
    .map((work) => ({
      date: (work.publishedAt ?? '').slice(0, 10),
      value: work[metric],
    }));
  return {
    metric,
    sampleSize: valued.length,
    median,
    hitThreshold,
    hitCount: hits.length,
    hits,
    commentLikeRatio,
    last30Count,
    series,
  };
}

export interface CreatorDeps {
  fetchImpl?: typeof fetch;
  getYoutubeApiKey: () => Promise<string | undefined>;
  getTikhub: () => Promise<{ baseUrl: string; token: string | undefined } | null>;
}

export class CreatorsService {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly db: Db,
    private readonly resolver: LinkResolverService,
    private readonly deps: CreatorDeps,
  ) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  list(filter: { platform?: string } = {}): Creator[] {
    const rows =
      filter.platform === undefined
        ? this.db
            .prepare('SELECT * FROM tracked_creators ORDER BY updated_at DESC')
            .all<CreatorRow>()
        : this.db
            .prepare('SELECT * FROM tracked_creators WHERE platform = ? ORDER BY updated_at DESC')
            .all<CreatorRow>(filter.platform);
    return rows.map(rowToCreator);
  }

  getCreator(id: string): Creator {
    const row = this.db.prepare('SELECT * FROM tracked_creators WHERE id = ?').get<CreatorRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `对标博主不存在：${id}`);
    }
    return rowToCreator(row);
  }

  listWorks(creatorId: string): CreatorWork[] {
    return this.db
      .prepare('SELECT * FROM creator_works WHERE creator_id = ? ORDER BY published_at DESC')
      .all<WorkRow>(creatorId)
      .map(rowToWork);
  }

  getDetail(
    creatorId: string,
    metric: CreatorMetric = 'views',
  ): {
    creator: Creator;
    works: CreatorWork[];
    overview: CreatorOverview;
  } {
    const creator = this.getCreator(creatorId);
    const works = this.listWorks(creatorId);
    return { creator, works, overview: computeOverview(works, metric) };
  }

  async addFromUrl(url: string): Promise<{ creator: Creator; syncError: string | null }> {
    const profile = await this.resolver.resolveCreator(url);
    const creator = this.upsertCreator({
      platform: profile.platform,
      uid: profile.uid,
      name: profile.name,
      profileUrl: profile.canonicalUrl,
      avatarUrl: profile.avatarUrl,
      bio: profile.bio,
      ipLocation: profile.ipLocation,
      tags: profile.tags,
      followers: profile.metrics.followers,
      totalLikes: profile.metrics.totalLikes,
      totalWorks: profile.metrics.totalWorks,
    });
    let syncError: string | null = null;
    try {
      await this.syncWorks(creator.id);
    } catch (error) {
      syncError = error instanceof Error ? error.message : '作品同步失败';
    }
    return { creator: this.getCreator(creator.id), syncError };
  }

  addManual(input: {
    platform: string;
    name: string;
    uid?: string | null;
    profileUrl?: string | null;
    avatarUrl?: string | null;
    bio?: string;
    tags?: string[];
    followers?: number | null;
    totalLikes?: number | null;
    totalWorks?: number | null;
  }): Creator {
    if (input.name.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '博主名称不能为空。');
    }
    return this.upsertCreator({
      platform: input.platform,
      uid: input.uid ?? null,
      name: input.name.trim(),
      profileUrl: input.profileUrl ?? null,
      avatarUrl: input.avatarUrl ?? null,
      bio: input.bio ?? '',
      ipLocation: null,
      tags: input.tags ?? [],
      followers: input.followers ?? null,
      totalLikes: input.totalLikes ?? null,
      totalWorks: input.totalWorks ?? null,
    });
  }

  /** 用 CDP/公开 API 采集到的真实主页资料创建或更新对标号。 */
  upsertFromCollected(profile: CollectedProfileLike): Creator {
    if (profile.name.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '采集到的博主昵称为空，无法入库。');
    }
    return this.upsertCreator({
      platform: profile.platform,
      uid: profile.uid,
      name: profile.name.trim(),
      profileUrl: profile.profileUrl,
      avatarUrl: profile.avatarUrl,
      bio: profile.bio,
      ipLocation: profile.ipLocation,
      tags: [],
      followers: profile.followers,
      totalLikes: profile.totalLikes,
      totalWorks: profile.totalWorks,
    });
  }

  applyCollectedProfile(id: string, profile: CollectedProfileLike): Creator {
    const current = this.getCreator(id);
    this.db
      .prepare(
        `UPDATE tracked_creators SET name = ?, uid = ?, profile_url = ?, avatar_url = ?, bio = ?,
          ip_location = ?, followers = ?, total_likes = ?, total_works = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        profile.name.trim().length > 0 ? profile.name.trim() : current.name,
        profile.uid ?? current.uid,
        profile.profileUrl.length > 0 ? profile.profileUrl : current.profileUrl,
        profile.avatarUrl ?? current.avatarUrl,
        profile.bio.length > 0 ? profile.bio : current.bio,
        profile.ipLocation ?? current.ipLocation,
        profile.followers ?? current.followers,
        profile.totalLikes ?? current.totalLikes,
        profile.totalWorks ?? current.totalWorks,
        nowIso(),
        id,
      );
    return this.getCreator(id);
  }

  insertCollectedWorks(
    creatorId: string,
    works: CollectedWorkLike[],
  ): { synced: number; inserted: number } {
    this.getCreator(creatorId);
    let inserted = 0;
    for (const work of works) {
      if (this.insertWork(creatorId, work)) {
        inserted += 1;
      }
    }
    this.db
      .prepare('UPDATE tracked_creators SET last_synced_at = ?, updated_at = ? WHERE id = ?')
      .run(nowIso(), nowIso(), creatorId);
    return { synced: works.length, inserted };
  }

  private upsertCreator(input: {
    platform: string;
    uid: string | null;
    name: string;
    profileUrl: string | null;
    avatarUrl: string | null;
    bio: string;
    ipLocation: string | null;
    tags: string[];
    followers: number | null;
    totalLikes: number | null;
    totalWorks: number | null;
  }): Creator {
    const existing =
      input.uid === null
        ? this.db
            .prepare('SELECT * FROM tracked_creators WHERE platform = ? AND name = ?')
            .get<CreatorRow>(input.platform, input.name)
        : this.db
            .prepare('SELECT * FROM tracked_creators WHERE platform = ? AND uid = ?')
            .get<CreatorRow>(input.platform, input.uid);
    const now = nowIso();
    if (existing !== undefined) {
      this.db
        .prepare(
          `UPDATE tracked_creators SET name = ?, profile_url = ?, avatar_url = ?, bio = ?,
            ip_location = ?, tags_json = ?, followers = ?, total_likes = ?, total_works = ?,
            updated_at = ? WHERE id = ?`,
        )
        .run(
          input.name,
          input.profileUrl,
          input.avatarUrl,
          input.bio,
          input.ipLocation,
          JSON.stringify(input.tags),
          input.followers,
          input.totalLikes,
          input.totalWorks,
          now,
          existing.id,
        );
      return this.getCreator(existing.id);
    }
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO tracked_creators (id, platform, uid, name, profile_url, avatar_url,
          ip_location, bio, tags_json, followers, total_likes, total_works, deep_report_json,
          last_synced_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        input.platform,
        input.uid,
        input.name,
        input.profileUrl,
        input.avatarUrl,
        input.ipLocation,
        input.bio,
        JSON.stringify(input.tags),
        input.followers,
        input.totalLikes,
        input.totalWorks,
        now,
        now,
      );
    return this.getCreator(id);
  }

  update(
    id: string,
    patch: {
      name?: string;
      bio?: string;
      tags?: string[];
      ipLocation?: string | null;
      followers?: number | null;
      profileUrl?: string | null;
      avatarUrl?: string | null;
    },
  ): Creator {
    const current = this.getCreator(id);
    this.db
      .prepare(
        'UPDATE tracked_creators SET name = ?, bio = ?, tags_json = ?, ip_location = ?, followers = ?, profile_url = ?, avatar_url = ?, updated_at = ? WHERE id = ?',
      )
      .run(
        patch.name ?? current.name,
        patch.bio ?? current.bio,
        JSON.stringify(patch.tags ?? current.tags),
        patch.ipLocation === undefined ? current.ipLocation : patch.ipLocation,
        patch.followers === undefined ? current.followers : patch.followers,
        patch.profileUrl === undefined ? current.profileUrl : patch.profileUrl,
        patch.avatarUrl === undefined ? current.avatarUrl : patch.avatarUrl,
        nowIso(),
        id,
      );
    return this.getCreator(id);
  }

  delete(id: string): void {
    this.getCreator(id);
    this.db.prepare('DELETE FROM tracked_creators WHERE id = ?').run(id);
  }

  async syncWorks(creatorId: string): Promise<{ synced: number; inserted: number }> {
    const creator = this.getCreator(creatorId);
    let works: Array<Partial<CreatorWork> & { title: string }> = [];
    if (creator.platform === 'bilibili') {
      if (creator.uid === null) {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'B 站博主缺少 UID，无法同步作品。');
      }
      const url = `https://api.bilibili.com/x/space/arc/search?mid=${encodeURIComponent(creator.uid)}&ps=30&pn=1`;
      await assertSafeUrl(url);
      const response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Referer: 'https://www.bilibili.com/',
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `B 站作品接口失败（HTTP ${response.status}）；可改用作品 CSV 导入。`,
        );
      }
      const json = (await response.json()) as {
        data?: { list?: { vlist?: Array<Record<string, unknown>> } };
      };
      works = (json.data?.list?.vlist ?? []).map((item) => ({
        platformItemId: typeof item['bvid'] === 'string' ? item['bvid'] : null,
        title: typeof item['title'] === 'string' ? item['title'] : '未命名作品',
        url:
          typeof item['bvid'] === 'string'
            ? `https://www.bilibili.com/video/${item['bvid']}`
            : null,
        coverUrl: typeof item['pic'] === 'string' ? item['pic'] : null,
        publishedAt:
          typeof item['created'] === 'number'
            ? new Date(item['created'] * 1000).toISOString()
            : null,
        views: parseMetric(item['play']),
        comments: parseMetric(item['comment']),
      }));
    } else if (creator.platform === 'youtube') {
      const key = await this.deps.getYoutubeApiKey();
      if (key === undefined || key.trim().length === 0) {
        throw new MediaDeskError('ERR_PROVIDER_AUTH', 'YouTube 作品同步需要 Data API Key。');
      }
      if (creator.uid === null) {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'YouTube 博主缺少 Channel ID。');
      }
      const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${encodeURIComponent(creator.uid)}&order=date&maxResults=30&type=video&key=${encodeURIComponent(key)}`;
      const searchResponse = await this.fetchImpl(searchUrl, {
        signal: AbortSignal.timeout(20_000),
      });
      if (!searchResponse.ok) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `YouTube 作品搜索 HTTP ${searchResponse.status}`,
        );
      }
      const searchJson = (await searchResponse.json()) as {
        items?: Array<{ id?: { videoId?: string } }>;
      };
      const ids = (searchJson.items ?? [])
        .map((item) => item.id?.videoId)
        .filter((id): id is string => typeof id === 'string');
      if (ids.length > 0) {
        const videosUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(ids.join(','))}&key=${encodeURIComponent(key)}`;
        const videosResponse = await this.fetchImpl(videosUrl, {
          signal: AbortSignal.timeout(20_000),
        });
        if (!videosResponse.ok) {
          throw new MediaDeskError(
            'ERR_PROVIDER_REQUEST',
            `YouTube 作品详情 HTTP ${videosResponse.status}`,
          );
        }
        const videosJson = (await videosResponse.json()) as {
          items?: Array<{
            id?: string;
            snippet?: Record<string, unknown>;
            statistics?: Record<string, unknown>;
            contentDetails?: Record<string, unknown>;
          }>;
        };
        works = (videosJson.items ?? []).map((video) => ({
          platformItemId: video.id ?? null,
          title:
            typeof video.snippet?.['title'] === 'string'
              ? String(video.snippet['title'])
              : '未命名作品',
          url: video.id === undefined ? null : `https://www.youtube.com/watch?v=${video.id}`,
          coverUrl: null,
          publishedAt:
            typeof video.snippet?.['publishedAt'] === 'string'
              ? String(video.snippet['publishedAt'])
              : null,
          durationSec: parseIsoDuration(String(video.contentDetails?.['duration'] ?? '')),
          views: parseMetric(video.statistics?.['viewCount']),
          likes: parseMetric(video.statistics?.['likeCount']),
          comments: parseMetric(video.statistics?.['commentCount']),
        }));
      }
    } else {
      const tikhub = await this.deps.getTikhub();
      if (tikhub === null || tikhub.token === undefined || tikhub.token.length === 0) {
        throw new MediaDeskError(
          'ERR_UNSUPPORTED',
          `${creator.platform} 作品自动同步需要 TikHub 配置；也可使用作品 CSV 导入。`,
        );
      }
      const endpoint =
        creator.platform === 'douyin'
          ? `${tikhub.baseUrl.replace(/\/+$/, '')}/api/v1/douyin/web/fetch_user_post_videos?sec_user_id=${encodeURIComponent(creator.uid ?? '')}`
          : `${tikhub.baseUrl.replace(/\/+$/, '')}/api/v1/xiaohongshu/web/get_user_notes?user_id=${encodeURIComponent(creator.uid ?? '')}`;
      const response = await this.fetchImpl(endpoint, {
        headers: { Authorization: `Bearer ${tikhub.token}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', `TikHub 作品接口 HTTP ${response.status}`);
      }
      const json = (await response.json()) as { data?: { items?: Array<Record<string, unknown>> } };
      works = (json.data?.items ?? []).map((item) => ({
        platformItemId: typeof item['id'] === 'string' ? item['id'] : null,
        title: typeof item['title'] === 'string' ? item['title'] : '未命名作品',
        url: typeof item['url'] === 'string' ? item['url'] : null,
        views: parseMetric(item['view_count']),
        likes: parseMetric(item['like_count']),
      }));
    }
    let inserted = 0;
    for (const work of works) {
      if (this.insertWork(creatorId, work)) {
        inserted += 1;
      }
    }
    this.db
      .prepare('UPDATE tracked_creators SET last_synced_at = ?, updated_at = ? WHERE id = ?')
      .run(nowIso(), nowIso(), creatorId);
    return { synced: works.length, inserted };
  }

  private insertWork(creatorId: string, work: Partial<CreatorWork> & { title: string }): boolean {
    const now = nowIso();
    if (work.platformItemId !== undefined && work.platformItemId !== null) {
      const existing = this.db
        .prepare('SELECT id FROM creator_works WHERE creator_id = ? AND platform_item_id = ?')
        .get<{ id: string }>(creatorId, work.platformItemId);
      if (existing !== undefined) {
        return false;
      }
    }
    this.db
      .prepare(
        `INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url,
          published_at, duration_sec, views, likes, collects, shares, comments, transcript,
          breakdown_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        randomUUID(),
        creatorId,
        work.platformItemId ?? null,
        work.title,
        work.url ?? null,
        work.coverUrl ?? null,
        work.publishedAt ?? null,
        work.durationSec ?? null,
        work.views ?? null,
        work.likes ?? null,
        work.collects ?? null,
        work.shares ?? null,
        work.comments ?? null,
        work.transcript ?? null,
        now,
        now,
      );
    return true;
  }

  importWorksCsv(
    creatorId: string,
    csvText: string,
  ): {
    rows: number;
    inserted: number;
    failed: number;
  } {
    const creator = this.getCreator(creatorId);
    void creator;
    const table = parseCsv(csvText);
    const aliases: Record<string, string> = {
      id: 'platformItemId',
      itemid: 'platformItemId',
      platformitemid: 'platformItemId',
      bvid: 'platformItemId',
      作品id: 'platformItemId',
      title: 'title',
      标题: 'title',
      url: 'url',
      链接: 'url',
      cover: 'coverUrl',
      封面: 'coverUrl',
      publishedat: 'publishedAt',
      published_at: 'publishedAt',
      发布时间: 'publishedAt',
      duration: 'durationSec',
      durationsec: 'durationSec',
      时长: 'durationSec',
      views: 'views',
      播放: 'views',
      播放量: 'views',
      likes: 'likes',
      点赞: 'likes',
      点赞量: 'likes',
      collects: 'collects',
      favorites: 'collects',
      收藏: 'collects',
      收藏量: 'collects',
      comments: 'comments',
      评论: 'comments',
      评论量: 'comments',
      shares: 'shares',
      转发: 'shares',
      转发量: 'shares',
      transcript: 'transcript',
      逐字稿: 'transcript',
    };
    const mapping = new Map<number, string>();
    table.headers.forEach((header, index) => {
      const key =
        aliases[
          header
            .trim()
            .toLowerCase()
            .replace(/[\s_-]+/g, '')
        ];
      if (key !== undefined) {
        mapping.set(index, key);
      }
    });
    if (![...mapping.values()].includes('title')) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '作品 CSV 缺少标题列。');
    }
    let inserted = 0;
    let failed = 0;
    table.rows.forEach((cells) => {
      const values: Record<string, string> = {};
      mapping.forEach((key, index) => {
        const value = cells[index];
        if (value !== undefined && value.trim().length > 0) {
          values[key] = value.trim();
        }
      });
      const title = values['title'] ?? '';
      if (title.length === 0) {
        failed += 1;
        return;
      }
      const created = this.insertWork(creatorId, {
        platformItemId: values['platformItemId'] ?? null,
        title,
        url: values['url'] ?? null,
        coverUrl: values['coverUrl'] ?? null,
        publishedAt: values['publishedAt'] ?? null,
        durationSec: parseMetric(values['durationSec']),
        views: parseMetric(values['views']),
        likes: parseMetric(values['likes']),
        collects: parseMetric(values['collects']),
        comments: parseMetric(values['comments']),
        shares: parseMetric(values['shares']),
        transcript: values['transcript'] ?? null,
      });
      if (created) {
        inserted += 1;
      }
    });
    return { rows: table.rows.length, inserted, failed };
  }
}
