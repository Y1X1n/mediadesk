import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Db, SqlValue } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { safeFetchText } from '../infra/ssrf.js';
import {
  extractHtmlContent,
  type DeepseekSearchItem,
  type DeepseekTools,
} from '../integrations/deepseek-tools.js';
import {
  dedupeReferenceInputs,
  parseCsvReferences,
  parseJsonReferences,
  type ImportFailure,
  type ReferenceInput,
  type ReferenceSource,
} from './import.js';

export interface ReferenceItem {
  id: string;
  accountId: string | null;
  source: ReferenceSource;
  sourceItemId: string | null;
  url: string | null;
  title: string;
  author: string;
  publishedAt: string | null;
  observedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  fans: number | null;
  contentText: string;
  isStarred: boolean;
  deconstruct: unknown | null;
  platform: string;
  category: string;
  coverUrl: string | null;
  durationSec: number | null;
  collects: number | null;
  status: string;
  transcript: string | null;
  deepBreakdown: unknown | null;
  commentAnalysis: unknown | null;
  createdAt: string;
  updatedAt: string;
}

interface ReferenceRow {
  id: string;
  account_id?: string | null;
  source: string;
  source_item_id: string | null;
  url: string | null;
  title: string;
  author: string;
  published_at: string | null;
  observed_at: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  fans: number | null;
  content_text: string;
  is_starred: number;
  deconstruct_json: string | null;
  platform?: string;
  category?: string;
  cover_url?: string | null;
  duration_sec?: number | null;
  collects?: number | null;
  status?: string;
  deep_breakdown_json?: string | null;
  comment_analysis_json?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RadarFilter {
  keyword?: string;
  source?: ReferenceSource;
  starredOnly?: boolean;
  lowFansHighLikes?: boolean;
  limit?: number;
}

export interface ImportStats {
  total: number;
  inserted: number;
  updated: number;
  skipped: number;
  failed: ImportFailure[];
}

function parseJsonOrNull(text: string | null): unknown | null {
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function rowToReference(row: ReferenceRow): ReferenceItem {
  const source: ReferenceSource =
    row.source === 'csv' ||
    row.source === 'json' ||
    row.source === 'deepseek_search' ||
    row.source === 'url_fetch' ||
    row.source === 'manual'
      ? row.source
      : 'manual';
  return {
    id: row.id,
    accountId: row.account_id ?? null,
    source,
    sourceItemId: row.source_item_id,
    url: row.url,
    title: row.title,
    author: row.author,
    publishedAt: row.published_at,
    observedAt: row.observed_at,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    fans: row.fans,
    contentText: row.content_text,
    isStarred: row.is_starred === 1,
    deconstruct: parseJsonOrNull(row.deconstruct_json),
    platform: row.platform ?? 'web',
    category: row.category ?? '待分类',
    coverUrl: row.cover_url ?? null,
    durationSec: row.duration_sec ?? null,
    collects: row.collects ?? null,
    status: row.status ?? 'active',
    transcript: row.content_text ?? null,
    deepBreakdown: parseJsonOrNull(row.deep_breakdown_json ?? null),
    commentAnalysis: parseJsonOrNull(row.comment_analysis_json ?? null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class RadarService {
  constructor(
    readonly db: Db,
    readonly deepseek: DeepseekTools,
    protected readonly syncDeps?: {
      fetchImpl?: typeof fetch;
      getYoutubeApiKey?: () => Promise<string | undefined>;
    },
  ) {}

  list(filter: RadarFilter = {}): ReferenceItem[] {
    const conditions: string[] = [];
    const params: SqlValue[] = [];
    if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
      conditions.push(
        '(LOWER(title) LIKE ? OR LOWER(content_text) LIKE ? OR LOWER(author) LIKE ?)',
      );
      const like = `%${filter.keyword.trim().toLowerCase()}%`;
      params.push(like, like, like);
    }
    if (filter.source !== undefined) {
      conditions.push('source = ?');
      params.push(filter.source);
    }
    if (filter.starredOnly === true) {
      conditions.push('is_starred = 1');
    }
    if (filter.lowFansHighLikes === true) {
      conditions.push(
        'fans IS NOT NULL AND likes IS NOT NULL AND fans > 0 AND fans <= 10000 AND likes >= 1000 AND CAST(likes AS REAL) / fans >= 5',
      );
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.limit ?? 500;
    const rows = this.db
      .prepare(
        `SELECT * FROM references_items ${where} ORDER BY is_starred DESC, observed_at DESC LIMIT ?`,
      )
      .all<ReferenceRow>(...params, limit);
    return rows.map(rowToReference);
  }

  get(id: string): ReferenceItem {
    const row = this.db
      .prepare('SELECT * FROM references_items WHERE id = ?')
      .get<ReferenceRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `参考作品不存在：${id}`);
    }
    return rowToReference(row);
  }

  async importCsvFile(path: string): Promise<ImportStats> {
    const text = await this.readTextFile(path);
    const parsed = parseCsvReferences(text, 'csv');
    return this.upsertParsed(parsed.items, parsed.failed, parsed.total);
  }

  async importJsonFile(path: string): Promise<ImportStats> {
    const text = await this.readTextFile(path);
    const parsed = parseJsonReferences(text);
    return this.upsertParsed(parsed.items, parsed.failed, parsed.total);
  }

  private async readTextFile(path: string): Promise<string> {
    const buffer = await readFile(path);
    if (buffer.byteLength > 10 * 1024 * 1024) {
      throw new MediaDeskError('ERR_FILE_TOO_LARGE', '导入文件不得超过 10MB。');
    }
    return buffer.toString('utf8');
  }

  importText(input: { title?: string; text: string; url?: string }): ReferenceItem {
    const text = input.text.trim();
    if (text.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '参考正文不能为空。');
    }
    const title = (input.title ?? text.split(/\r?\n/)[0] ?? '参考文案').slice(0, 160);
    const item = this.upsertOne({
      source: 'manual',
      sourceItemId: null,
      url: input.url === undefined ? null : input.url,
      title,
      author: '',
      publishedAt: null,
      views: null,
      likes: null,
      comments: null,
      shares: null,
      fans: null,
      contentText: text,
    });
    return item;
  }

  async importUrl(url: string): Promise<{ item: ReferenceItem; created: boolean }> {
    const fetched = await safeFetchText(url, { maxBytes: 5 * 1024 * 1024 });
    const extracted = extractHtmlContent(fetched.text);
    if (extracted.title.length === 0 && extracted.content.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '目标页面没有可提取的标题或正文。');
    }
    const existing = this.db
      .prepare('SELECT id FROM references_items WHERE source = ? AND source_item_id = ?')
      .get<{ id: string }>('url_fetch', url);
    const item = this.upsertOne({
      source: 'url_fetch',
      sourceItemId: url,
      url,
      title: extracted.title.length > 0 ? extracted.title : url.slice(0, 120),
      author: '',
      publishedAt: null,
      views: null,
      likes: null,
      comments: null,
      shares: null,
      fans: null,
      contentText: extracted.content,
    });
    return { item, created: existing === undefined };
  }

  async search(query: string, count = 10): Promise<DeepseekSearchItem[]> {
    return this.deepseek.search(query, count);
  }

  importSearchItems(items: DeepseekSearchItem[]): ImportStats {
    const references: ReferenceInput[] = items.map((item) => ({
      source: 'deepseek_search',
      sourceItemId: item.url,
      url: item.url,
      title: item.title,
      author: item.siteName ?? '',
      publishedAt: item.date,
      views: null,
      likes: null,
      comments: null,
      shares: null,
      fans: null,
      contentText: item.summary.length > 0 ? item.summary : item.snippet,
    }));
    return this.upsertParsed(references, [], references.length);
  }

  toggleStar(id: string): ReferenceItem {
    const current = this.get(id);
    this.db
      .prepare('UPDATE references_items SET is_starred = ?, updated_at = ? WHERE id = ?')
      .run(current.isStarred ? 0 : 1, nowIso(), id);
    return this.get(id);
  }

  saveDeconstruct(id: string, value: unknown): ReferenceItem {
    this.get(id);
    this.db
      .prepare('UPDATE references_items SET deconstruct_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(value), nowIso(), id);
    return this.get(id);
  }

  private upsertParsed(
    items: ReferenceInput[],
    failed: ImportFailure[],
    total: number,
  ): ImportStats {
    const { unique, duplicates } = dedupeReferenceInputs(items);
    let inserted = 0;
    let updated = 0;
    for (const item of unique) {
      const existed = this.hasExisting(item);
      this.upsertOne(item);
      if (existed) {
        updated += 1;
      } else {
        inserted += 1;
      }
    }
    return {
      total,
      inserted,
      updated,
      skipped: duplicates + failed.length,
      failed,
    };
  }

  private hasExisting(item: ReferenceInput): boolean {
    if (item.sourceItemId === null) {
      return false;
    }
    const row = this.db
      .prepare('SELECT id FROM references_items WHERE source = ? AND source_item_id = ?')
      .get<{ id: string }>(item.source, item.sourceItemId);
    return row !== undefined;
  }

  private upsertOne(item: ReferenceInput): ReferenceItem {
    const now = nowIso();
    if (item.sourceItemId !== null) {
      const existing = this.db
        .prepare('SELECT id FROM references_items WHERE source = ? AND source_item_id = ?')
        .get<{ id: string }>(item.source, item.sourceItemId);
      if (existing !== undefined) {
        this.db
          .prepare(
            `UPDATE references_items SET url = ?, title = ?, author = ?, published_at = ?,
              views = ?, likes = ?, comments = ?, shares = ?, fans = ?, content_text = ?,
              updated_at = ? WHERE id = ?`,
          )
          .run(
            item.url,
            item.title,
            item.author,
            item.publishedAt,
            item.views,
            item.likes,
            item.comments,
            item.shares,
            item.fans,
            item.contentText,
            now,
            existing.id,
          );
        return this.get(existing.id);
      }
    }
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO references_items (id, account_id, source, source_item_id, url, title,
          author, published_at, observed_at, views, likes, comments, shares, fans,
          content_text, is_starred, deconstruct_json, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
      )
      .run(
        id,
        item.source,
        item.sourceItemId,
        item.url,
        item.title,
        item.author,
        item.publishedAt,
        now,
        item.views,
        item.likes,
        item.comments,
        item.shares,
        item.fans,
        item.contentText,
        now,
        now,
      );
    return this.get(id);
  }
}
