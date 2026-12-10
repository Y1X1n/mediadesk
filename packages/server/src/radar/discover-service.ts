import { randomUUID } from 'node:crypto';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ResolvedContentItem } from '../resolver/share.js';
import { RadarService, type ReferenceItem } from './service.js';
import {
  buildMaterialsCsv,
  fetchGithubRepos,
  type DiscoverColumnKey,
  type DiscoverSyncResult,
  type ResolveSaveRow,
} from './discover.js';

export class DiscoverRadarService extends RadarService {
  listMaterials(
    filter: {
      column?: DiscoverColumnKey;
      keyword?: string;
      status?: string;
      starredOnly?: boolean;
      lowFansOnly?: boolean;
      sort?: 'latest' | 'likes' | 'collects' | 'fans';
      limit?: number;
    } = {},
  ): ReferenceItem[] {
    const status = filter.status ?? 'active';
    let rows = this.list({ limit: 2000 }).filter((item) => item.status === status);
    if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
      const keyword = filter.keyword.trim().toLowerCase();
      rows = rows.filter((item) =>
        `${item.title} ${item.author} ${item.contentText}`.toLowerCase().includes(keyword),
      );
    }
    if (filter.starredOnly === true) {
      rows = rows.filter((item) => item.isStarred);
    }
    if (filter.column !== undefined) {
      const column = filter.column;
      if (
        column === 'douyin' ||
        column === 'xiaohongshu' ||
        column === 'youtube' ||
        column === 'github'
      ) {
        rows = rows.filter((item) => item.platform === column);
      } else if (column === 'lowfan') {
        rows = rows.filter(
          (item) =>
            item.fans !== null && item.fans < 5000 && item.likes !== null && item.likes >= 500,
        );
      } else if (column === 'zhishi') {
        rows = rows.filter(
          (item) =>
            item.collects !== null &&
            item.likes !== null &&
            item.likes > 0 &&
            item.collects / item.likes >= 0.5,
        );
      } else if (column === 'aigc') {
        rows = rows.filter((item) => /AI|AIGC|生图|视频/.test(`${item.title}${item.category}`));
      } else if (column === 'checklist') {
        rows = rows.filter((item) => /清单|盘点|合集|步|个/.test(item.title));
      }
    }
    if (filter.lowFansOnly === true) {
      rows = rows.filter(
        (item) =>
          item.fans !== null && item.fans < 5000 && item.likes !== null && item.likes >= 500,
      );
    }
    const sort = filter.sort ?? 'latest';
    rows.sort((a, b) => {
      if (sort === 'likes') return (b.likes ?? -1) - (a.likes ?? -1);
      if (sort === 'collects') return (b.collects ?? -1) - (a.collects ?? -1);
      if (sort === 'fans') return (b.fans ?? -1) - (a.fans ?? -1);
      return Date.parse(b.observedAt) - Date.parse(a.observedAt);
    });
    return rows.slice(0, filter.limit ?? 300);
  }

  setMaterialStatus(id: string, status: string): ReferenceItem {
    if (status !== 'active' && status !== 'hidden' && status !== 'junk') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知素材状态：${status}`);
    }
    this.get(id);
    this.db
      .prepare('UPDATE references_items SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, nowIso(), id);
    return this.get(id);
  }

  exportMaterialsCsv(filter: Parameters<DiscoverRadarService['listMaterials']>[0] = {}): string {
    return buildMaterialsCsv(this.listMaterials({ ...filter, limit: 2000 }));
  }

  insertResolvedItem(item: ResolvedContentItem): ReferenceItem {
    const category = item.platform === 'wechat' ? '公众号' : '发现素材';
    const row: ResolveSaveRow = {
      platform: item.platform,
      category,
      title: item.title,
      author: item.author,
      url: item.canonicalUrl,
      coverUrl: item.coverUrl,
      durationSec: item.durationSec,
      views: item.metrics.views,
      likes: item.metrics.likes,
      collects: item.metrics.collects,
      comments: item.metrics.comments,
      shares: item.metrics.shares,
      fans: item.metrics.fans,
      contentText: item.transcript ?? item.description,
      transcript: item.transcript,
      transcriptSource: item.transcriptSource,
    };
    return this.upsertMaterial(row, 'resolver', item.itemId ?? item.canonicalUrl);
  }

  private upsertMaterial(row: ResolveSaveRow, source: string, sourceItemId: string): ReferenceItem {
    const now = nowIso();
    const existing = this.db
      .prepare('SELECT id FROM references_items WHERE source = ? AND source_item_id = ?')
      .get<{ id: string }>(source, sourceItemId);
    if (existing !== undefined) {
      this.db
        .prepare(
          `UPDATE references_items SET platform = ?, category = ?, title = ?, author = ?, url = ?,
            cover_url = ?, duration_sec = ?, views = ?, likes = ?, collects = ?, comments = ?,
            shares = ?, fans = ?, content_text = ?, status = 'active', updated_at = ? WHERE id = ?`,
        )
        .run(
          row.platform,
          row.category,
          row.title,
          row.author,
          row.url,
          row.coverUrl,
          row.durationSec,
          row.views,
          row.likes,
          row.collects,
          row.comments,
          row.shares,
          row.fans,
          row.contentText,
          now,
          existing.id,
        );
      return this.get(existing.id);
    }
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO references_items (id, account_id, source, source_item_id, url, title, author,
          published_at, observed_at, views, likes, comments, shares, fans, content_text,
          is_starred, deconstruct_json, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
      )
      .run(
        id,
        source,
        sourceItemId,
        row.url,
        row.title,
        row.author,
        now,
        row.views,
        row.likes,
        row.comments,
        row.shares,
        row.fans,
        row.contentText,
        now,
        now,
      );
    this.db
      .prepare(
        'UPDATE references_items SET platform = ?, category = ?, cover_url = ?, duration_sec = ?, collects = ?, status = ? WHERE id = ?',
      )
      .run(row.platform, row.category, row.coverUrl, row.durationSec, row.collects, 'active', id);
    return this.get(id);
  }

  async syncColumn(
    column: DiscoverColumnKey,
    options: { query?: string } = {},
  ): Promise<DiscoverSyncResult> {
    const fetchImpl = this.syncDeps?.fetchImpl ?? fetch;
    if (column === 'github') {
      const { items } = await fetchGithubRepos(fetchImpl);
      let inserted = 0;
      let updated = 0;
      for (const repo of items) {
        const before = this.db
          .prepare("SELECT id FROM references_items WHERE source = 'github' AND source_item_id = ?")
          .get<{ id: string }>(repo.sourceItemId);
        this.upsertMaterial(
          {
            platform: 'github',
            category: 'GitHub 项目',
            title: repo.title,
            author: repo.author,
            url: repo.url,
            coverUrl: null,
            durationSec: null,
            views: null,
            likes: repo.likes,
            collects: repo.collects,
            comments: null,
            shares: null,
            fans: null,
            contentText: repo.description,
            transcript: null,
            transcriptSource: null,
          },
          'github',
          repo.sourceItemId,
        );
        if (before === undefined) inserted += 1;
        else updated += 1;
      }
      return { column, fetched: items.length, inserted, updated, note: 'GitHub 公开 API 拉取完成' };
    }
    if (column === 'youtube') {
      const query = options.query ?? 'AI 工具 教程';
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      const response = await fetchImpl(searchUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `YouTube 公开搜索失败：HTTP ${response.status}`,
        );
      }
      const html = await response.text();
      const videos = parseYoutubeSearchHtml(html).slice(0, 20);
      let inserted = 0;
      let updated = 0;
      for (const video of videos) {
        const before = this.db
          .prepare(
            "SELECT id FROM references_items WHERE source = 'youtube' AND source_item_id = ?",
          )
          .get<{ id: string }>(video.videoId);
        this.upsertMaterial(
          {
            platform: 'youtube',
            category: 'YouTube',
            title: video.title,
            author: video.author,
            url: `https://www.youtube.com/watch?v=${video.videoId}`,
            coverUrl: null,
            durationSec: null,
            views: video.views,
            likes: null,
            collects: null,
            comments: null,
            shares: null,
            fans: null,
            contentText: '',
            transcript: null,
            transcriptSource: null,
          },
          'youtube',
          video.videoId,
        );
        if (before === undefined) inserted += 1;
        else updated += 1;
      }
      return {
        column,
        fetched: videos.length,
        inserted,
        updated,
        note: 'YouTube 公开页面 ytInitialData 拉取完成（零 API Key）',
      };
    }
    if (column === 'douyin' || column === 'xiaohongshu') {
      const label = column === 'douyin' ? '抖音' : '小红书';
      const items = await this.deepseek.search(
        options.query ?? `${label} 近期 爆款 短视频 高赞`,
        10,
      );
      let inserted = 0;
      let updated = 0;
      for (const item of items) {
        const before = this.db
          .prepare(
            "SELECT id FROM references_items WHERE source = 'deepseek_search' AND source_item_id = ?",
          )
          .get<{ id: string }>(item.url);
        this.upsertMaterial(
          {
            platform: column,
            category: `${label}爆款`,
            title: item.title,
            author: item.siteName ?? '',
            url: item.url,
            coverUrl: null,
            durationSec: null,
            views: null,
            likes: null,
            collects: null,
            comments: null,
            shares: null,
            fans: null,
            contentText: item.summary.length > 0 ? item.summary : item.snippet,
            transcript: null,
            transcriptSource: null,
          },
          'deepseek_search',
          item.url,
        );
        if (before === undefined) inserted += 1;
        else updated += 1;
      }
      return {
        column,
        fetched: items.length,
        inserted,
        updated,
        note: 'DeepSeek 联网搜索拉取完成',
      };
    }
    const filtered = this.listMaterials({ column });
    const categoryMap: Record<string, string> = {
      checklist: '清单类',
      aigc: 'AIGC',
      zhishi: '知识大赏',
      lowfan: '低粉高赞',
    };
    for (const item of filtered) {
      this.db
        .prepare('UPDATE references_items SET category = ? WHERE id = ?')
        .run(categoryMap[column] ?? item.category, item.id);
    }
    return {
      column,
      fetched: filtered.length,
      inserted: 0,
      updated: filtered.length,
      note: '已从库内筛选对应栏目素材',
    };
  }
}

interface YoutubePublicVideo {
  videoId: string;
  title: string;
  author: string;
  views: number | null;
}

function textRuns(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return '';
  }
  const record = value as Record<string, unknown>;
  if (typeof record['simpleText'] === 'string') {
    return record['simpleText'].trim();
  }
  const runs = Array.isArray(record['runs']) ? record['runs'] : [];
  return runs
    .map((run) =>
      typeof run === 'object' && run !== null && typeof (run as Record<string, unknown>)['text'] === 'string'
        ? String((run as Record<string, unknown>)['text'])
        : '',
    )
    .join('')
    .trim();
}

function numberFromText(text: string): number | null {
  const match = /([\d.,]+)\s*([万亿KM]?)/i.exec(text.replace(/,/g, ''));
  if (match?.[1] === undefined) {
    return null;
  }
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) {
    return null;
  }
  const unit = (match[2] ?? '').toLowerCase();
  const mult = unit === '万' ? 10_000 : unit === '亿' ? 100_000_000 : unit === 'k' ? 1_000 : unit === 'm' ? 1_000_000 : 1;
  return Math.round(value * mult);
}

/** 从 YouTube 公开搜索页 HTML 的 ytInitialData 中提取视频列表（零 API Key）。 */
export function parseYoutubeSearchHtml(html: string): YoutubePublicVideo[] {
  const match = /var\s+ytInitialData\s*=\s*(\{[\s\S]*?\})\s*;\s*<\/script>/.exec(html);
  if (match?.[1] === undefined) {
    return [];
  }
  let root: unknown;
  try {
    root = JSON.parse(match[1]);
  } catch {
    return [];
  }
  const results: YoutubePublicVideo[] = [];
  const seen = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    const record = value as Record<string, unknown>;
    const renderer = record['videoRenderer'];
    if (typeof renderer === 'object' && renderer !== null) {
      const video = renderer as Record<string, unknown>;
      const videoId = typeof video['videoId'] === 'string' ? video['videoId'] : '';
      const title = textRuns(video['title']);
      if (videoId.length > 0 && title.length > 0 && !seen.has(videoId)) {
        seen.add(videoId);
        results.push({
          videoId,
          title,
          author: textRuns(video['ownerText']) || textRuns(video['longBylineText']),
          views: numberFromText(textRuns(video['viewCountText'])),
        });
      }
    }
    for (const child of Object.values(record)) {
      walk(child);
    }
  };
  walk(root);
  return results;
}
