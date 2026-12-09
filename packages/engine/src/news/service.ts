import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { assertSafeUrl } from '../infra/ssrf.js';
import type { DeepseekTools, DeepseekSearchItem } from '../integrations/deepseek-tools.js';
import type { ProjectsService } from '../projects/service.js';
import { parseFeedXml, type ParsedFeedItem } from './rss.js';

export interface NewsFeed {
  id: string;
  name: string;
  url: string;
  category: string;
  enabled: boolean;
  lastFetchedAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface NewsItem {
  id: string;
  feedId: string | null;
  title: string;
  url: string;
  sourceName: string;
  summary: string;
  category: string;
  publishedAt: string;
  fetchedAt: string;
  isBookmarked: boolean;
}

export const DEFAULT_FEEDS: ReadonlyArray<{ name: string; url: string; category: string }> = [
  { name: 'OpenAI News', url: 'https://openai.com/news/rss.xml', category: 'AI资讯' },
  { name: 'Hugging Face Blog', url: 'https://huggingface.co/blog/feed.xml', category: 'AI资讯' },
  {
    name: 'TechCrunch AI',
    url: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    category: '科技资讯',
  },
  { name: 'The Decoder', url: 'https://the-decoder.com/feed/', category: 'AI资讯' },
  { name: 'Hacker News Frontpage', url: 'https://hnrss.org/frontpage', category: '技术社区' },
];

interface FeedRow {
  id: string;
  name: string;
  url: string;
  category: string;
  enabled: number;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
}

interface ItemRow {
  id: string;
  feed_id: string | null;
  title: string;
  url: string;
  source_name: string;
  summary: string;
  category: string;
  published_at: string;
  fetched_at: string;
  is_bookmarked: number;
}

function rowToFeed(row: FeedRow): NewsFeed {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    category: row.category,
    enabled: row.enabled === 1,
    lastFetchedAt: row.last_fetched_at,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

function rowToItem(row: ItemRow): NewsItem {
  return {
    id: row.id,
    feedId: row.feed_id,
    title: row.title,
    url: row.url,
    sourceName: row.source_name,
    summary: row.summary,
    category: row.category,
    publishedAt: row.published_at,
    fetchedAt: row.fetched_at,
    isBookmarked: row.is_bookmarked === 1,
  };
}

export class NewsService {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly db: Db,
    private readonly projects: ProjectsService,
    private readonly deepseek: DeepseekTools,
    options: { fetchImpl?: typeof fetch } = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  ensureDefaultFeeds(): void {
    const count = this.db
      .prepare('SELECT COUNT(*) AS count FROM news_feeds')
      .get<{ count: number }>();
    if ((count?.count ?? 0) > 0) {
      return;
    }
    const now = nowIso();
    for (const feed of DEFAULT_FEEDS) {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO news_feeds (id, name, url, category, enabled, last_fetched_at, last_error, created_at) VALUES (?, ?, ?, ?, 1, NULL, NULL, ?)',
        )
        .run(randomUUID(), feed.name, feed.url, feed.category, now);
    }
  }

  listFeeds(): NewsFeed[] {
    return this.db
      .prepare('SELECT * FROM news_feeds ORDER BY created_at ASC')
      .all<FeedRow>()
      .map(rowToFeed);
  }

  upsertFeed(input: {
    id?: string;
    name: string;
    url: string;
    category?: string;
    enabled?: boolean;
  }): NewsFeed {
    let url: URL;
    try {
      url = new URL(input.url);
    } catch {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `订阅源 URL 无效：${input.url}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '订阅源仅支持 http/https。');
    }
    const now = nowIso();
    if (input.id === undefined) {
      const id = randomUUID();
      this.db
        .prepare(
          'INSERT INTO news_feeds (id, name, url, category, enabled, last_fetched_at, last_error, created_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)',
        )
        .run(
          id,
          input.name.trim(),
          input.url.trim(),
          input.category ?? '精选资讯',
          input.enabled === false ? 0 : 1,
          now,
        );
      return this.listFeeds().find((feed) => feed.id === id) as NewsFeed;
    }
    const current = this.listFeeds().find((feed) => feed.id === input.id);
    if (current === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `订阅源不存在：${input.id}`);
    }
    this.db
      .prepare('UPDATE news_feeds SET name = ?, url = ?, category = ?, enabled = ? WHERE id = ?')
      .run(
        input.name.trim(),
        input.url.trim(),
        input.category ?? current.category,
        input.enabled === false ? 0 : 1,
        input.id,
      );
    return this.listFeeds().find((feed) => feed.id === input.id) as NewsFeed;
  }

  deleteFeed(id: string): void {
    this.db.prepare('DELETE FROM news_feeds WHERE id = ?').run(id);
  }

  async refreshFeeds(feedIds?: string[]): Promise<{
    fetchedFeeds: number;
    newItems: number;
    failed: Array<{ feedId: string; name: string; error: string }>;
  }> {
    const feeds = this.listFeeds().filter(
      (feed) => feed.enabled && (feedIds === undefined || feedIds.includes(feed.id)),
    );
    const failed: Array<{ feedId: string; name: string; error: string }> = [];
    let newItems = 0;
    let fetchedFeeds = 0;
    for (const feed of feeds) {
      try {
        await assertSafeUrl(feed.url);
        const response = await this.fetchImpl(feed.url, {
          headers: { 'User-Agent': 'MediaDesk/5.0 RSS reader' },
          signal: AbortSignal.timeout(12_000),
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const xml = await response.text();
        const items = parseFeedXml(xml, nowIso());
        fetchedFeeds += 1;
        for (const item of items) {
          const inserted = this.insertItem(feed, item);
          if (inserted) {
            newItems += 1;
          }
        }
        this.db
          .prepare('UPDATE news_feeds SET last_fetched_at = ?, last_error = NULL WHERE id = ?')
          .run(nowIso(), feed.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : '未知错误';
        failed.push({ feedId: feed.id, name: feed.name, error: message });
        this.db
          .prepare('UPDATE news_feeds SET last_fetched_at = ?, last_error = ? WHERE id = ?')
          .run(nowIso(), message, feed.id);
      }
    }
    return { fetchedFeeds, newItems, failed };
  }

  private insertItem(feed: NewsFeed, item: ParsedFeedItem): boolean {
    const existing = this.db
      .prepare('SELECT id FROM news_items WHERE url = ?')
      .get<{ id: string }>(item.url);
    if (existing !== undefined) {
      this.db
        .prepare(
          'UPDATE news_items SET title = ?, summary = ?, category = ?, published_at = ? WHERE id = ?',
        )
        .run(item.title, item.summary, feed.category, item.publishedAt, existing.id);
      return false;
    }
    this.db
      .prepare(
        'INSERT INTO news_items (id, feed_id, title, url, source_name, summary, category, published_at, fetched_at, is_bookmarked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
      )
      .run(
        randomUUID(),
        feed.id,
        item.title,
        item.url,
        feed.name,
        item.summary,
        feed.category,
        item.publishedAt,
        nowIso(),
      );
    return true;
  }

  async searchHotNews(query: string): Promise<DeepseekSearchItem[]> {
    return this.deepseek.search(query, 12);
  }

  listItems(
    filter: { category?: string; bookmarkedOnly?: boolean; keyword?: string } = {},
  ): NewsItem[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (filter.category !== undefined && filter.category.length > 0) {
      conditions.push('category = ?');
      params.push(filter.category);
    }
    if (filter.bookmarkedOnly === true) {
      conditions.push('is_bookmarked = 1');
    }
    if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
      conditions.push('(LOWER(title) LIKE ? OR LOWER(summary) LIKE ?)');
      const like = `%${filter.keyword.toLowerCase()}%`;
      params.push(like, like);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.db
      .prepare(`SELECT * FROM news_items ${where} ORDER BY published_at DESC LIMIT 500`)
      .all<ItemRow>(...params)
      .map(rowToItem);
  }

  toggleBookmark(id: string): NewsItem {
    const row = this.db.prepare('SELECT * FROM news_items WHERE id = ?').get<ItemRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `资讯不存在：${id}`);
    }
    this.db
      .prepare('UPDATE news_items SET is_bookmarked = ? WHERE id = ?')
      .run(row.is_bookmarked === 1 ? 0 : 1, id);
    const updated = this.db.prepare('SELECT * FROM news_items WHERE id = ?').get<ItemRow>(id);
    return rowToItem(updated as ItemRow);
  }

  sendToTopic(newsId: string): { referenceId: string } {
    const item = this.listItems().find((entry) => entry.id === newsId);
    if (item === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `资讯不存在：${newsId}`);
    }
    const existing = this.db
      .prepare("SELECT id FROM references_items WHERE source = 'news' AND source_item_id = ?")
      .get<{ id: string }>(item.url);
    if (existing !== undefined) {
      return { referenceId: existing.id };
    }
    const id = randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO references_items (id, account_id, source, source_item_id, url, title, author,
          published_at, observed_at, views, likes, comments, shares, fans, content_text, is_starred,
          deconstruct_json, platform, category, cover_url, duration_sec, collects, status,
          comment_analysis_json, deep_breakdown_json, created_at, updated_at)
         VALUES (?, NULL, 'news', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, 0, NULL,
           'web', ?, NULL, NULL, NULL, 'active', NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        item.url,
        item.url,
        item.title,
        item.sourceName,
        item.publishedAt,
        now,
        item.summary,
        item.category,
        now,
        now,
      );
    return { referenceId: id };
  }

  async sendToShortCopy(newsId: string): Promise<{ projectId: string }> {
    const item = this.listItems().find((entry) => entry.id === newsId);
    if (item === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `资讯不存在：${newsId}`);
    }
    const project = await this.projects.create({
      title: item.title.slice(0, 60),
      goal: '基于资讯热点快速创作短视频口播',
      platform: 'douyin',
      originMode: 'news',
    });
    await this.projects.saveScript(project.id, {
      content: `# ${item.title}\n\n${item.summary}\n\n原文：${item.url}\n`,
      origin: 'import',
      label: '资讯热点导入',
      forceSnapshot: true,
    });
    return { projectId: project.id };
  }
}
