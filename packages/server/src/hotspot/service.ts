import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import type { AccountsService, Account } from '../accounts/service.js';
import type { FrameworksService } from '../frameworks/service.js';
import type { CopyFramework } from '../frameworks/schema.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { createDefaultAdapters, type HotspotAdapter } from './adapters.js';
import { scoreRelevance, tokenizePersona } from './relevance.js';
import {
  BUILTIN_SOURCES,
  type HotItem,
  type HotspotAnglesResult,
  type HotspotConfig,
  type HotspotItem,
  type HotspotSource,
} from './types.js';

const HotspotAnglesSchema = z.object({
  angles: z
    .array(
      z.object({
        title: z.string().min(6).max(60),
        angle: z.string().min(6).max(100),
        whyItWorks: z.string().min(10),
        frameworkId: z.string().min(1),
        factHints: z.array(z.string().min(2)).min(2).max(4),
      }),
    )
    .length(3),
});

interface SourceRow {
  id: string;
  name: string;
  kind: string;
  adapter_key: string;
  url: string | null;
  enabled: number;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
}

interface ItemRow {
  id: string;
  source_id: string;
  source_name: string;
  source_key: string;
  title: string;
  title_hash: string;
  url: string | null;
  hot_score_text: string | null;
  hot_score_num: number | null;
  rank_now: number | null;
  rank_delta: number | null;
  summary: string;
  relevance_score: number;
  matched_keywords_json: string;
  first_seen_at: string;
  last_seen_at: string;
  is_bookmarked: number;
}

interface FeedRow {
  id: string;
  name: string;
  url: string;
}

export interface RefreshResult {
  sourceId: string;
  name: string;
  fetched: number;
  inserted: number;
  updated: number;
  error: string | null;
}

export interface HotspotFilter {
  sourceId?: string;
  keyword?: string;
  minRelevance?: number;
  bookmarkedOnly?: boolean;
  limit?: number;
}

export function titleHash(title: string): string {
  const normalized = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
  return createHash('sha256').update(normalized).digest('hex');
}

function sourceOf(row: SourceRow): HotspotSource {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind === 'rss' ? 'rss' : 'builtin_hot',
    adapterKey: row.adapter_key,
    url: row.url,
    enabled: row.enabled === 1,
    lastFetchedAt: row.last_fetched_at,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

function itemOf(row: ItemRow): HotspotItem {
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceName: row.source_name,
    sourceKey: row.source_key,
    title: row.title,
    titleHash: row.title_hash,
    url: row.url,
    hotScoreText: row.hot_score_text ?? '',
    hotScoreNum: row.hot_score_num,
    rankNow: row.rank_now,
    rankDelta: row.rank_delta,
    summary: row.summary,
    relevanceScore: row.relevance_score,
    matchedKeywords: parseJson<string[]>(row.matched_keywords_json),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    isBookmarked: row.is_bookmarked === 1,
  };
}

function parseJson<T>(json: string): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    return [] as T;
  }
}

export class HotspotService {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Db,
    private readonly accounts: AccountsService,
    private readonly frameworks: FrameworksService,
    private readonly models: ModelRegistry,
    private readonly getConfig: () => HotspotConfig,
    private readonly setConfig: (config: HotspotConfig) => void,
    private readonly adapters: Record<string, HotspotAdapter> = createDefaultAdapters(),
    private readonly getCdp?: () => ChromiumCdpDriver | null,
  ) {}

  ensureSources(): { seeded: number } {
    const now = nowIso();
    let seeded = 0;
    for (const source of BUILTIN_SOURCES) {
      // 老库必须用 DO UPDATE 切到新接口/新适配器；保留用户 enabled 开关。
      const result = this.db
        .prepare(
          `INSERT INTO hotspot_sources
            (id, name, kind, adapter_key, url, enabled, last_fetched_at, last_error, created_at)
           VALUES (?, ?, 'builtin_hot', ?, ?, 1, NULL, NULL, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name,
             adapter_key = excluded.adapter_key, url = excluded.url`,
        )
        .run(source.id, source.name, source.adapterKey, source.url, now);
      seeded += result.changes;
    }
    this.syncRssSources();
    return { seeded };
  }

  syncRssSources(): void {
    const feeds = this.db
      .prepare('SELECT id, name, url FROM news_feeds WHERE enabled = 1')
      .all<FeedRow>();
    const now = nowIso();
    for (const feed of feeds) {
      this.db
        .prepare(
          `INSERT INTO hotspot_sources (id, name, kind, adapter_key, url, enabled, created_at)
           VALUES (?, ?, 'rss', 'rss', ?, 1, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, url = excluded.url, kind = 'rss',
             adapter_key = 'rss'`,
        )
        .run(`rss-${feed.id}`, feed.name, feed.url, now);
    }
    const keep = feeds.map((feed) => `rss-${feed.id}`);
    if (keep.length === 0) {
      this.db
        .prepare(
          "DELETE FROM hotspot_sources WHERE kind = 'rss' AND id LIKE 'rss-%' AND id NOT LIKE 'rss-custom-%'",
        )
        .run();
      return;
    }
    const placeholders = keep.map(() => '?').join(',');
    this.db
      .prepare(
        `DELETE FROM hotspot_sources WHERE kind = 'rss' AND id LIKE 'rss-%'
          AND id NOT LIKE 'rss-custom-%' AND id NOT IN (${placeholders})`,
      )
      .run(...keep);
  }

  listSources(): HotspotSource[] {
    this.syncRssSources();
    return this.db
      .prepare('SELECT * FROM hotspot_sources ORDER BY kind ASC, created_at ASC')
      .all<SourceRow>()
      .map(sourceOf);
  }

  upsertRssSource(input: {
    id?: string;
    name: string;
    url: string;
    enabled?: boolean;
  }): HotspotSource {
    const name = input.name.trim();
    const url = input.url.trim();
    if (name.length === 0 || url.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'RSS 名称与 URL 不能为空。');
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `RSS URL 无效：${url}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'RSS 仅支持 http/https。');
    }
    const id = input.id ?? `rss-custom-${randomUUID().slice(0, 8)}`;
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO hotspot_sources (id, name, kind, adapter_key, url, enabled, created_at)
         VALUES (?, ?, 'rss', 'rss', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, url = excluded.url,
           enabled = excluded.enabled, kind = 'rss', adapter_key = 'rss'`,
      )
      .run(id, name, url, input.enabled === false ? 0 : 1, now);
    const row = this.db.prepare('SELECT * FROM hotspot_sources WHERE id = ?').get<SourceRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_DB', `RSS 源保存失败：${id}`);
    }
    return sourceOf(row);
  }

  setSourceEnabled(id: string, enabled: boolean): HotspotSource {
    this.db.prepare('UPDATE hotspot_sources SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    const row = this.db.prepare('SELECT * FROM hotspot_sources WHERE id = ?').get<SourceRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `热点源不存在：${id}`);
    }
    return sourceOf(row);
  }

  config(): HotspotConfig {
    return this.getConfig();
  }

  saveConfig(input: HotspotConfig): HotspotConfig {
    if (![0, 30, 120, 360].includes(input.intervalMinutes)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '采集间隔仅支持 0 / 30 / 120 / 360 分钟。');
    }
    const keywords = [
      ...new Set(input.keywords.map((item) => item.trim()).filter((item) => item.length > 0)),
    ];
    const next: HotspotConfig = { intervalMinutes: input.intervalMinutes, keywords };
    this.setConfig(next);
    this.recomputeRelevance();
    this.startScheduler();
    return next;
  }

  async refresh(sourceIds?: string[]): Promise<RefreshResult[]> {
    this.syncRssSources();
    const sources = this.db
      .prepare('SELECT * FROM hotspot_sources WHERE enabled = 1 ORDER BY created_at ASC')
      .all<SourceRow>()
      .filter((source) => sourceIds === undefined || sourceIds.includes(source.id));
    const config = this.getConfig();
    const personaText = this.personaText();
    const cdp = await this.resolveCdp();
    const results: RefreshResult[] = new Array<RefreshResult>(sources.length);
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (true) {
        const index = cursor;
        cursor += 1;
        const source = sources[index];
        if (source === undefined) {
          return;
        }
        results[index] = await this.refreshOne(source, config, personaText, cdp);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(5, sources.length) }, () => worker()),
    );
    return results;
  }

  private async resolveCdp(): Promise<ChromiumCdpDriver | null> {
    if (this.getCdp === undefined) {
      return null;
    }
    const cdp = this.getCdp();
    if (cdp === null) {
      return null;
    }
    try {
      return (await cdp.isRunning()) ? cdp : null;
    } catch {
      return null;
    }
  }

  private async refreshOne(
    source: SourceRow,
    config: HotspotConfig,
    personaText: string,
    cdp: ChromiumCdpDriver | null,
  ): Promise<RefreshResult> {
    const adapter = this.adapters[source.adapter_key];
    if (adapter === undefined) {
      const message = `未知热点适配器：${source.adapter_key}`;
      this.recordSourceError(source.id, message);
      return {
        sourceId: source.id,
        name: source.name,
        fetched: 0,
        inserted: 0,
        updated: 0,
        error: message,
      };
    }
    const timeoutMs =
      source.adapter_key === 'hackernews' || source.adapter_key === 'github_trending'
        ? 10_000
        : 8_000;
    try {
      const items = await withTimeout(
        adapter({ now: new Date(), sourceUrl: source.url, cdp }),
        timeoutMs,
        `${source.name} 单源采集超时（${timeoutMs}ms）`,
      );
      if (items.length === 0) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `${source.name} 返回 0 条数据，可能接口结构已变更。`,
        );
      }
      const stats = this.upsertItems(source, items, config, personaText);
      this.db
        .prepare('UPDATE hotspot_sources SET last_fetched_at = ?, last_error = NULL WHERE id = ?')
        .run(nowIso(), source.id);
      return {
        sourceId: source.id,
        name: source.name,
        fetched: items.length,
        inserted: stats.inserted,
        updated: stats.updated,
        error: null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.recordSourceError(source.id, message);
      logger.warn('热点源采集失败（不阻断其余源）', { source: source.name, message });
      return {
        sourceId: source.id,
        name: source.name,
        fetched: 0,
        inserted: 0,
        updated: 0,
        error: message,
      };
    }
  }

  listItems(filter: HotspotFilter = {}): HotspotItem[] {
    const conditions: string[] = ['1 = 1'];
    const params: Array<string | number> = [];
    if (filter.sourceId !== undefined && filter.sourceId.length > 0) {
      conditions.push('i.source_id = ?');
      params.push(filter.sourceId);
    }
    if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
      conditions.push('(i.title LIKE ? OR i.summary LIKE ?)');
      params.push(`%${filter.keyword.trim()}%`, `%${filter.keyword.trim()}%`);
    }
    if (filter.minRelevance !== undefined && Number.isFinite(filter.minRelevance)) {
      conditions.push('i.relevance_score >= ?');
      params.push(Math.round(filter.minRelevance));
    }
    if (filter.bookmarkedOnly === true) {
      conditions.push('i.is_bookmarked = 1');
    }
    const limit = Math.min(200, Math.max(1, Math.round(filter.limit ?? 100)));
    return this.db
      .prepare(
        `SELECT i.*, s.name AS source_name, s.adapter_key AS source_key
         FROM hotspot_items i JOIN hotspot_sources s ON s.id = i.source_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY i.relevance_score DESC, COALESCE(i.hot_score_num, 0) DESC, i.rank_now ASC
         LIMIT ${limit}`,
      )
      .all<ItemRow>(...params)
      .map(itemOf);
  }

  getItem(id: string): HotspotItem {
    const row = this.db
      .prepare(
        `SELECT i.*, s.name AS source_name, s.adapter_key AS source_key
         FROM hotspot_items i JOIN hotspot_sources s ON s.id = i.source_id
         WHERE i.id = ?`,
      )
      .get<ItemRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `热点不存在：${id}`);
    }
    return itemOf(row);
  }

  toggleBookmark(id: string): HotspotItem {
    const current = this.getItem(id);
    this.db
      .prepare('UPDATE hotspot_items SET is_bookmarked = ? WHERE id = ?')
      .run(current.isBookmarked ? 0 : 1, id);
    return this.getItem(id);
  }

  async angles(id: string, accountId: string | null = null): Promise<HotspotAnglesResult> {
    const hotspot = this.getItem(id);
    const frameworks = this.frameworks.list();
    if (frameworks.length === 0) {
      throw new MediaDeskError('ERR_NOT_FOUND', '文案框架库为空，无法匹配借势框架。');
    }
    const account = this.resolveAccount(accountId);
    const generated = await completeStructuredJson({
      models: this.models,
      schema: HotspotAnglesSchema,
      systemPrompt: buildAngleSystemPrompt(frameworks, account, hotspot),
      userPrompt: buildAngleUserPrompt(hotspot),
      kind: 'chat',
      maxTokens: 3500,
    });
    const known = new Set(frameworks.map((framework) => framework.id));
    for (const angle of generated.angles) {
      if (!known.has(angle.frameworkId)) {
        throw new MediaDeskError(
          'ERR_AI_SCHEMA_INVALID',
          `AI 返回了不存在的文案框架 ID：${angle.frameworkId}`,
        );
      }
    }
    return { hotspot, angles: generated.angles };
  }

  startScheduler(): void {
    this.stopScheduler();
    const config = this.getConfig();
    if (config.intervalMinutes === 0) {
      return;
    }
    const timer = setInterval(() => {
      void this.refresh().catch((error: unknown) => {
        logger.warn('定时热点采集失败', {
          message: error instanceof Error ? error.message : String(error),
        });
      });
    }, config.intervalMinutes * 60_000);
    timer.unref();
    this.timer = timer;
  }

  stopScheduler(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  recomputeRelevance(): void {
    const config = this.getConfig();
    const personaText = this.personaText();
    const rows = this.db
      .prepare('SELECT id, title, summary FROM hotspot_items')
      .all<{ id: string; title: string; summary: string }>();
    const update = this.db.prepare(
      'UPDATE hotspot_items SET relevance_score = ?, matched_keywords_json = ? WHERE id = ?',
    );
    for (const row of rows) {
      const scored = scoreRelevance({
        title: row.title,
        summary: row.summary,
        keywords: config.keywords,
        personaText,
      });
      update.run(scored.score, JSON.stringify(scored.matched), row.id);
    }
  }

  private upsertItems(
    source: SourceRow,
    items: HotItem[],
    config: HotspotConfig,
    personaText: string,
  ): { inserted: number; updated: number } {
    const now = nowIso();
    let inserted = 0;
    let updated = 0;
    for (const item of items) {
      const hash = titleHash(item.title);
      const scored = scoreRelevance({
        title: item.title,
        summary: item.summary,
        keywords: config.keywords,
        personaText,
      });
      const existing = this.db
        .prepare('SELECT id, rank_now FROM hotspot_items WHERE source_id = ? AND title_hash = ?')
        .get<{ id: string; rank_now: number | null }>(source.id, hash);
      if (existing !== undefined) {
        const delta =
          existing.rank_now !== null && Number.isFinite(existing.rank_now)
            ? existing.rank_now - item.rank
            : null;
        this.db
          .prepare(
            `UPDATE hotspot_items SET title = ?, url = ?, hot_score_text = ?, hot_score_num = ?,
              rank_now = ?, rank_delta = ?, summary = ?, relevance_score = ?,
              matched_keywords_json = ?, last_seen_at = ? WHERE id = ?`,
          )
          .run(
            item.title,
            item.url,
            item.hotScoreText,
            item.hotScoreNum,
            item.rank,
            delta,
            item.summary,
            scored.score,
            JSON.stringify(scored.matched),
            now,
            existing.id,
          );
        updated += 1;
      } else {
        this.db
          .prepare(
            `INSERT INTO hotspot_items
              (id, source_id, title, title_hash, url, hot_score_text, hot_score_num, rank_now,
               rank_delta, summary, relevance_score, matched_keywords_json, first_seen_at,
               last_seen_at, is_bookmarked)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0)`,
          )
          .run(
            randomUUID(),
            source.id,
            item.title,
            hash,
            item.url,
            item.hotScoreText,
            item.hotScoreNum,
            item.rank,
            item.summary,
            scored.score,
            JSON.stringify(scored.matched),
            now,
            now,
          );
        inserted += 1;
      }
    }
    return { inserted, updated };
  }

  private recordSourceError(id: string, message: string): void {
    this.db
      .prepare('UPDATE hotspot_sources SET last_error = ?, last_fetched_at = ? WHERE id = ?')
      .run(message.slice(0, 500), nowIso(), id);
  }

  private personaText(): string {
    return this.accounts
      .list()
      .map((account) => `${account.roleDesc} ${account.audience} ${account.toneStyle}`)
      .join(' ');
  }

  private resolveAccount(accountId: string | null): Account | null {
    if (accountId === null || accountId.length === 0) {
      return null;
    }
    return this.accounts.get(accountId);
  }
}

function withTimeout<T>(task: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new MediaDeskError('ERR_IO', message));
    }, timeoutMs);
    timer.unref();
    task.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function buildAngleSystemPrompt(
  frameworks: CopyFramework[],
  account: Account | null,
  hotspot: HotspotItem,
): string {
  const persona =
    account === null
      ? '未指定账号人设；面向同赛道普通观众，真实克制。'
      : `账号：${account.name}；定位：${account.roleDesc || '未填写'}；受众：${account.audience || '未填写'}；语气：${account.toneStyle || '未填写'}；禁忌词：${account.tabooWords.join('、') || '无'}`;
  const frameworkLines = frameworks
    .map((framework) => `- ${framework.id}｜${framework.name}｜${framework.summary.slice(0, 70)}`)
    .join('\n');
  return [
    '你是 MediaDesk 的编导。根据真实热点与本地文案框架库，给出 3 个可直接开拍的差异化借势选题。',
    '只使用给定热点事实，不编造热点细节、数据与原话。',
    '输出严格 JSON：{"angles":[{"title":"","angle":"","whyItWorks":"","frameworkId":"","factHints":[""]}]}',
    '- angles 必须正好 3 条，title 6-60 字，angle 说明切入角，whyItWorks 说明为什么与账号受众相关。',
    '- frameworkId 必须从下方本地框架库中选择，不能编造。',
    '- factHints 是开拍前必须补充的真实事实（2-4 条）。',
    `本地框架库：\n${frameworkLines}`,
    `账号人设：${persona}`,
    `热点：${hotspot.sourceName} · ${hotspot.title}${hotspot.summary.length > 0 ? ` · ${hotspot.summary}` : ''}`,
  ].join('\n\n');
}

function buildAngleUserPrompt(hotspot: HotspotItem): string {
  return [
    `热点标题：${hotspot.title}`,
    `来源：${hotspot.sourceName}（热度 ${hotspot.hotScoreText || '未提供'}）`,
    `摘要：${hotspot.summary || '无'}`,
    `赛道匹配关键词：${hotspot.matchedKeywords.join('、') || '暂无'}`,
    '请输出 3 个借势选题，明确指出每个选题最适合的本地框架 ID。',
  ].join('\n');
}

export { tokenizePersona };
