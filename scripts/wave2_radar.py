import pathlib

p = pathlib.Path('packages/engine/src/radar/service.ts')
s = p.read_text(encoding='utf-8')

s = s.replace(
    "import {\n  dedupeReferenceInputs,",
    """import {
  DISCOVER_COLUMNS,
  buildMaterialsCsv,
  fetchGithubRepos,
  resolvedItemToRow,
  type DiscoverColumnKey,
  type DiscoverSyncResult,
  type ResolveSaveRow,
} from './discover.js';
import type { ResolvedContentItem } from '../resolver/share.js';
import {
  dedupeReferenceInputs,""",
)

s = s.replace(
    """  isStarred: boolean;
  deconstruct: unknown | null;
  createdAt: string;
  updatedAt: string;
}""",
    """  isStarred: boolean;
  deconstruct: unknown | null;
  platform: string;
  category: string;
  coverUrl: string | null;
  durationSec: number | null;
  collects: number | null;
  status: string;
  transcript: string | null;
  createdAt: string;
  updatedAt: string;
}""",
)

s = s.replace(
    """  is_starred: number;
  deconstruct_json: string | null;
  created_at: string;
  updated_at: string;""",
    """  is_starred: number;
  deconstruct_json: string | null;
  platform?: string;
  category?: string;
  cover_url?: string | null;
  duration_sec?: number | null;
  collects?: number | null;
  status?: string;
  content_text?: string;
  created_at: string;
  updated_at: string;""",
)

s = s.replace(
    """    isStarred: row.is_starred === 1,
    deconstruct: parseJsonOrNull(row.deconstruct_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,""",
    """    isStarred: row.is_starred === 1,
    deconstruct: parseJsonOrNull(row.deconstruct_json),
    platform: row.platform ?? 'web',
    category: row.category ?? '待分类',
    coverUrl: row.cover_url ?? null,
    durationSec: row.duration_sec ?? null,
    collects: row.collects ?? null,
    status: row.status ?? 'active',
    transcript: row.content_text ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,""",
)

marker = "  private upsertParsed("
methods = """  listMaterials(filter: {
    column?: DiscoverColumnKey;
    keyword?: string;
    status?: string;
    starredOnly?: boolean;
    lowFansOnly?: boolean;
    sort?: 'latest' | 'likes' | 'collects' | 'fans';
    limit?: number;
  } = {}): ReferenceItem[] {
    const conditions: string[] = [];
    const params: SqlValue[] = [];
    if (filter.status !== undefined) {
      conditions.push('status = ?');
      params.push(filter.status);
    } else {
      conditions.push("status = 'active'");
    }
    if (filter.column !== undefined) {
      if (filter.column === 'github') {
        conditions.push("platform = 'github'");
      } else if (filter.column === 'douyin' || filter.column === 'xiaohongshu' || filter.column === 'youtube') {
        conditions.push('platform = ?');
        params.push(filter.column);
      } else if (filter.column === 'checklist') {
        conditions.push(
          "(title LIKE '%清单%' OR title LIKE '%盘点%' OR title LIKE '%合集%' OR title REGEXP '[0-9]+步' OR title REGEXP '[0-9]+个')",
        );
      } else if (filter.column === 'aigc') {
        conditions.push(
          "(category LIKE '%AIGC%' OR category LIKE '%AI%' OR title LIKE '%AI%' OR title LIKE '%AIGC%')",
        );
      } else if (filter.column === 'zhishi') {
        conditions.push('collects IS NOT NULL AND likes IS NOT NULL AND likes > 0 AND CAST(collects AS REAL) / likes >= 0.5');
      } else if (filter.column === 'lowfan') {
        conditions.push('fans IS NOT NULL AND fans < 5000 AND likes IS NOT NULL AND likes >= 500');
      }
    }
    if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
      conditions.push('(LOWER(title) LIKE ? OR LOWER(author) LIKE ?)');
      const like = `%${filter.keyword.trim().toLowerCase()}%`;
      params.push(like, like);
    }
    if (filter.starredOnly === true) {
      conditions.push('is_starred = 1');
    }
    if (filter.lowFansOnly === true) {
      conditions.push('fans IS NOT NULL AND fans < 5000 AND likes IS NOT NULL AND likes >= 500');
    }
    const order =
      filter.sort === 'likes'
        ? 'likes DESC NULLS LAST'
        : filter.sort === 'collects'
          ? 'collects DESC NULLS LAST'
          : filter.sort === 'fans'
            ? 'fans DESC NULLS LAST'
            : 'observed_at DESC';
    const rows = this.db
      .prepare(`SELECT * FROM references_items WHERE ${conditions.join(' AND ')} ORDER BY ${order} LIMIT ?`)
      .all<ReferenceRow>(...params, filter.limit ?? 300);
    return rows.map(rowToReference);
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

  exportMaterialsCsv(filter: Parameters<RadarService['listMaterials']>[0] = {}): string {
    return buildMaterialsCsv(this.listMaterials({ ...filter, limit: 2000 }));
  }

  private upsertMaterial(row: ResolveSaveRow & {
    source: string;
    sourceItemId: string | null;
    publishedAt: string | null;
    observedAt?: string;
    stars?(unused: never): never;
  }): { item: ReferenceItem; created: boolean } {
    const now = nowIso();
    const existing =
      row.sourceItemId === null
        ? undefined
        : this.db
            .prepare('SELECT id FROM references_items WHERE source = ? AND source_item_id = ?')
            .get<{ id: string }>(row.source, row.sourceItemId);
    if (existing !== undefined) {
      this.db
        .prepare(
          `UPDATE references_items SET platform = ?, category = ?, title = ?, author = ?, url = ?,
            cover_url = ?, duration_sec = ?, views = ?, likes = ?, collects = ?, comments = ?,
            shares = ?, fans = ?, content_text = ?, status = 'active', updated_at = ?
           WHERE id = ?`,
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
      return { item: this.get(existing.id), created: false };
    }
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO references_items (id, account_id, source, source_item_id, url, title, author,
          published_at, observed_at, views, likes, comments, shares, fans, content_text,
          is_starred, deconstruct_json, platform, category, cover_url, duration_sec, collects,
          status, comment_analysis_json, deep_breakdown_json, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, 'active', NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        row.source,
        row.sourceItemId,
        row.url,
        row.title,
        row.author,
        row.publishedAt,
        row.observedAt ?? now,
        row.views,
        row.likes,
        row.comments,
        row.shares,
        row.fans,
        row.contentText,
        row.platform,
        row.category,
        row.coverUrl,
        row.durationSec,
        row.collects,
        now,
        now,
      );
    return { item: this.get(id), created: true };
  }

  insertResolvedItem(item: ResolvedContentItem): ReferenceItem {
    const row = resolvedItemToRow(item);
    const result = this.upsertMaterial({
      ...row,
      source: 'resolver',
      sourceItemId: item.itemId ?? item.canonicalUrl,
      publishedAt: null,
    });
    return result.item;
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
        const result = this.upsertMaterial({
          source: 'github',
          sourceItemId: repo.sourceItemId,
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
          publishedAt: null,
        });
        if (result.created) {
          inserted += 1;
        } else {
          updated += 1;
        }
      }
      return { column, fetched: items.length, inserted, updated, note: 'GitHub 公开 API 拉取完成' };
    }
    if (column === 'youtube') {
      const key = (await this.syncDeps?.getYoutubeApiKey()) ?? undefined;
      if (key === undefined || key.trim().length === 0) {
        throw new MediaDeskError('ERR_PROVIDER_AUTH', 'YouTube 栏目拉新需要 YouTube Data API Key，请先在设置页配置。');
      }
      const query = options.query ?? 'AI 工具 教程';
      const publishedAfter = new Date(Date.now() - 14 * 86_400_000).toISOString();
      const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=viewCount&maxResults=20&publishedAfter=${encodeURIComponent(publishedAfter)}&q=${encodeURIComponent(query)}&key=${encodeURIComponent(key)}`;
      const searchResponse = await fetchImpl(searchUrl, { signal: AbortSignal.timeout(20_000) });
      if (!searchResponse.ok) {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', `YouTube 搜索失败：HTTP ${searchResponse.status}`);
      }
      const searchJson = (await searchResponse.json()) as {
        items?: Array<{ id?: { videoId?: string }; snippet?: Record<string, unknown> }>;
      };
      const ids = (searchJson.items ?? [])
        .map((item) => item.id?.videoId)
        .filter((id): id is string => typeof id === 'string');
      if (ids.length === 0) {
        return { column, fetched: 0, inserted: 0, updated: 0, note: 'YouTube 搜索无结果' };
      }
      const videosUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(ids.join(','))}&key=${encodeURIComponent(key)}`;
      const videosResponse = await fetchImpl(videosUrl, { signal: AbortSignal.timeout(20_000) });
      if (!videosResponse.ok) {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', `YouTube 视频详情失败：HTTP ${videosResponse.status}`);
      }
      const videosJson = (await videosResponse.json()) as {
        items?: Array<{
          id?: string;
          snippet?: Record<string, unknown>;
          statistics?: Record<string, unknown>;
          contentDetails?: Record<string, unknown>;
        }>;
      };
      let inserted = 0;
      let updated = 0;
      for (const video of videosJson.items ?? []) {
        if (typeof video.id !== 'string') {
          continue;
        }
        const snippet = video.snippet ?? {};
        const statistics = video.statistics ?? {};
        const result = this.upsertMaterial({
          source: 'youtube',
          sourceItemId: video.id,
          platform: 'youtube',
          category: 'YouTube',
          title: typeof snippet['title'] === 'string' ? snippet['title'] : video.id,
          author: typeof snippet['channelTitle'] === 'string' ? snippet['channelTitle'] : '',
          url: `https://www.youtube.com/watch?v=${video.id}`,
          coverUrl: null,
          durationSec: null,
          views: numberOrNull(statistics['viewCount']),
          likes: numberOrNull(statistics['likeCount']),
          collects: null,
          comments: numberOrNull(statistics['commentCount']),
          shares: null,
          fans: null,
          contentText: typeof snippet['description'] === 'string' ? snippet['description'] : '',
          transcript: null,
          transcriptSource: null,
          publishedAt: typeof snippet['publishedAt'] === 'string' ? snippet['publishedAt'] : null,
        });
        if (result.created) {
          inserted += 1;
        } else {
          updated += 1;
        }
      }
      return { column, fetched: videosJson.items?.length ?? 0, inserted, updated, note: 'YouTube Data API 拉取完成' };
    }
    if (column === 'douyin' || column === 'xiaohongshu') {
      const platformLabel = column === 'douyin' ? '抖音' : '小红书';
      const items = await this.deepseek.search(
        options.query ?? `${platformLabel} 近期 爆款 短视频 高赞`,
        10,
      );
      let inserted = 0;
      let updated = 0;
      for (const item of items) {
        const result = this.upsertMaterial({
          source: 'deepseek_search',
          sourceItemId: item.url,
          platform: column,
          category: `${platformLabel}爆款`,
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
          publishedAt: item.date,
        });
        if (result.created) {
          inserted += 1;
        } else {
          updated += 1;
        }
      }
      return { column, fetched: items.length, inserted, updated, note: 'DeepSeek 联网搜索拉取完成' };
    }
    const filtered = this.listMaterials({ column });
    const categoryByColumn: Record<string, string> = {
      checklist: '清单类',
      aigc: 'AIGC',
      zhishi: '知识大赏',
      lowfan: '低粉高赞',
    };
    for (const item of filtered) {
      this.db
        .prepare('UPDATE references_items SET category = ? WHERE id = ?')
        .run(categoryByColumn[column] ?? item.category, item.id);
    }
    const label = DISCOVER_COLUMNS.find((entry) => entry.key === column)?.label ?? column;
    return {
      column,
      fetched: filtered.length,
      inserted: 0,
      updated: filtered.length,
      note: `已从库内筛选 ${filtered.length} 条「${label}」素材`,
    };
  }

  private upsertParsed("""

if marker not in s:
    raise SystemExit('radar marker missing')
s = s.replace(marker, methods)

# add syncDeps constructor param
s = s.replace(
    """  constructor(
    private readonly db: Db,
    private readonly deepseek: DeepseekTools,
  ) {}""",
    """  constructor(
    private readonly db: Db,
    private readonly deepseek: DeepseekTools,
    private readonly syncDeps?: {
      fetchImpl?: typeof fetch;
      getYoutubeApiKey?: () => Promise<string | undefined>;
    },
  ) {}""",
)

p.write_text(s, encoding='utf-8')
print('radar discover patched')