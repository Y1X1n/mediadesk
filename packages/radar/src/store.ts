import { createHash } from 'node:crypto';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import {
  RADAR_ITEM_ID_PATTERN,
  acquireLock,
  atomicWriteJson,
  isAccountId,
  parseRadarItem,
  parseRadarTopic,
  resolveWorkspacePath,
  type RadarItem,
} from '@mediadesk/core';
import { radarError, RADAR_NOT_FOUND, RADAR_STORE_INVALID } from './errors.js';
import {
  RADAR_ROOT,
  createRadarItemId,
  ensureRadarSkeleton,
  radarItemPath,
  radarTopicPath,
} from './storage.js';
import {
  assertRadarFile,
  ensureRadarTopicsDir,
  readRadarDir,
  readRadarTopicsDir,
} from './guard.js';
import type {
  RadarFilter,
  RadarLicense,
  RadarRawItem,
  RadarSearchResult,
  RadarSourceConfig,
  RadarSourceKind,
  RadarTopic,
  ShortlistOptions,
} from './types.js';

export const RADAR_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface RadarStoreOptions {
  root: string;
  now?: () => Date;
  ttlMs?: number;
}

const SENSITIVE_QUERY_KEY = /(?:token|key|secret|password|auth)/i;

function canonicalUrl(value: string): string {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('仅支持 http(s)');
    }
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch (error) {
    throw radarError(RADAR_STORE_INVALID, '雷达 URL 非法', {
      cause: error,
      remediation: '提供不含凭据/敏感 query 的 http(s) URL',
      details: { field: 'url' },
    });
  }
}

function assertRadarAccountId(accountId: string): string {
  if (!isAccountId(accountId)) {
    throw radarError(RADAR_STORE_INVALID, 'account_id 非法', {
      details: { field: 'account_id' },
    });
  }
  return accountId;
}

function positiveInteger(value: number | undefined, fallback: number, field: string, max?: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < 1 || (max !== undefined && value > max)) {
    throw radarError(RADAR_STORE_INVALID, `分页参数 ${field} 非法`, {
      details: { field, value },
    });
  }
  return value;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function contentHashFor(url: string, raw: RadarRawItem): string {
  return sha256(`${url}\n${raw.title}\n${raw.excerpt ?? ''}`);
}

function rawHashFor(raw: RadarRawItem): string {
  return (
    raw.rawHash ??
    sha256(
      JSON.stringify({
        url: raw.url,
        title: raw.title,
        author: raw.author ?? '',
        excerpt: raw.excerpt ?? '',
        published_at: raw.publishedAt ?? null,
      }),
    )
  );
}

function likeFanRatio(likes: number | null, followers: number | null): number | null {
  if (likes === null || followers === null || followers <= 0) {
    return null;
  }
  return Math.round((likes / followers) * 1_000_000) / 1_000_000;
}

function isExpired(item: RadarItem, now: Date): boolean {
  return item.ttl_expires_at !== undefined && Date.parse(item.ttl_expires_at) <= now.getTime();
}

function localDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function readStoredItem(path: string): Promise<RadarItem | undefined> {
  try {
    return parseRadarItem(JSON.parse(await readFile(path, 'utf8')) as unknown);
  } catch {
    return undefined;
  }
}

async function readAllItems(root: string): Promise<Array<{ item: RadarItem; path: string }>> {
  const absolute = await readRadarDirSafe(root, `${RADAR_ROOT}items`, 'radar_items');
  if (absolute === undefined) {
    return [];
  }
  let entries;
  try {
    entries = await readdir(absolute, { withFileTypes: true });
  } catch {
    return [];
  }
  const items: Array<{ item: RadarItem; path: string }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^r_[a-f0-9]{8}\.json$/.test(entry.name)) {
      continue;
    }
    const path = radarItemPath(root, entry.name.slice(0, -5));
    await assertRadarFile(root, path, 'radar_item', { mustExist: true });
    const item = await readStoredItem(path);
    if (item !== undefined) {
      items.push({ item, path });
    }
  }
  return items;
}

async function readRadarDirSafe(
  root: string,
  relativePath: string,
  label: string,
): Promise<string | undefined> {
  const directory = await readRadarDir(root, relativePath, label);
  return directory;
}

function assertLicenseAllowed(sourceKind: RadarSourceKind, license: RadarLicense): void {
  if (
    (license === 'user_owned' || license === 'user_authorized') &&
    sourceKind !== 'user_import'
  ) {
    throw radarError(RADAR_STORE_INVALID, '非用户导入源不得声明用户自有/授权许可', {
      remediation: '用户自有/授权数据只能通过 user_import 导入',
      details: { sourceKind, license },
    });
  }
}

export interface RadarSaveResult {
  item: RadarItem;
  duplicate: boolean;
  refreshed: boolean;
}

export class RadarStore {
  private readonly now: () => Date;
  private readonly ttlMs: number;

  constructor(private readonly options: RadarStoreOptions) {
    this.now = options.now ?? (() => new Date());
    this.ttlMs = options.ttlMs ?? RADAR_TTL_MS;
  }

  private async withWriteLock<T>(work: () => Promise<T>): Promise<T> {
    const path = resolveWorkspacePath(this.options.root, `${RADAR_ROOT}.lock`, 'radar_lock');
    const lock = await acquireLock({
      path,
      command: 'radar store',
      ...(this.options.now === undefined ? {} : { now: this.options.now }),
    });
    try {
      return await work();
    } finally {
      await lock.release().catch(() => undefined);
    }
  }

  async save(raw: RadarRawItem, source: RadarSourceConfig): Promise<RadarSaveResult> {
    const now = this.now();
    await ensureRadarSkeleton(this.options.root);
    return this.withWriteLock(() => this.saveLocked(raw, source, now));
  }

  private async saveLocked(
    raw: RadarRawItem,
    source: RadarSourceConfig,
    now: Date,
  ): Promise<RadarSaveResult> {
    const url = canonicalUrl(raw.url);
    const contentHash = contentHashFor(url, raw);
    const rawHash = rawHashFor(raw);
    const license = raw.license ?? source.license;
    assertLicenseAllowed(source.sourceKind, license);
    const existingItems = await readAllItems(this.options.root);
    const existing = existingItems.find(
      (entry) => entry.item.url === url || entry.item.content_hash === contentHash,
    )?.item;
    const ratio = likeFanRatio(raw.likes ?? null, raw.followers ?? null);
    if (existing !== undefined) {
      if (!isExpired(existing, now)) {
        return { item: existing, duplicate: true, refreshed: false };
      }
      const refreshed = parseRadarItem({
        ...existing,
        source: source.id,
        source_kind: source.sourceKind,
        ...(raw.form === undefined ? {} : { form: raw.form }),
        title: raw.title,
        author: raw.author ?? '',
        excerpt: raw.excerpt ?? '',
        followers: raw.followers ?? null,
        likes: raw.likes ?? null,
        saves: raw.saves ?? null,
        plays: raw.plays ?? null,
        like_fan_ratio: ratio,
        published_at: raw.publishedAt ?? null,
        tags: raw.tags ?? [],
        license,
        imported_at: now.toISOString(),
        ttl_expires_at: new Date(now.getTime() + this.ttlMs).toISOString(),
        raw_hash: rawHash,
        content_hash: contentHash,
      });
      const refreshedPath = radarItemPath(this.options.root, existing.radar_item_id);
      await assertRadarFile(this.options.root, refreshedPath, 'radar_item', { mustExist: true });
      await atomicWriteJson(refreshedPath, refreshed);
      return { item: refreshed, duplicate: true, refreshed: true };
    }
    const itemId = createRadarItemId(url, contentHash);
    const item = parseRadarItem({
      schema_version: 1,
      radar_item_id: itemId,
      source: source.id,
      source_kind: source.sourceKind,
      ...(raw.form === undefined ? {} : { form: raw.form }),
      url,
      author: raw.author ?? '',
      title: raw.title,
      excerpt: raw.excerpt ?? '',
      followers: raw.followers ?? null,
      likes: raw.likes ?? null,
      saves: raw.saves ?? null,
      plays: raw.plays ?? null,
      like_fan_ratio: ratio,
      published_at: raw.publishedAt ?? null,
      tags: raw.tags ?? [],
      license,
      status: 'new',
      imported_at: now.toISOString(),
      ttl_expires_at: new Date(now.getTime() + this.ttlMs).toISOString(),
      raw_hash: rawHash,
      content_hash: contentHash,
      ...(raw.accountId === undefined ? {} : { account_id: raw.accountId }),
      ...(raw.evidencePath === undefined ? {} : { evidence_path: raw.evidencePath }),
    });
    const path = radarItemPath(this.options.root, itemId);
    await assertRadarFile(this.options.root, path, 'radar_item', { mustExist: false });
    const existingMetadata = await stat(path).catch(() => undefined);
    if (existingMetadata !== undefined) {
      throw radarError(RADAR_STORE_INVALID, '雷达条目 ID 冲突', { details: { radarItemId: itemId } });
    }
    await atomicWriteJson(path, item);
    return { item, duplicate: false, refreshed: false };
  }

  async search(filter: RadarFilter = {}): Promise<RadarSearchResult> {
    const now = this.now();
    const page = positiveInteger(filter.page, 1, 'page');
    const pageSize = positiveInteger(filter.pageSize, 20, 'pageSize', 100);
    const stored = await readAllItems(this.options.root);
    const all = stored
      .map((entry) => entry.item)
      .filter((item) => filter.includeExpired === true || !isExpired(item, now));
    const keyword = filter.keyword?.trim().toLowerCase();
    const threshold = filter.lowFanThreshold ?? 5_000;
    const today = localDate(now.toISOString());
    const filtered = all.filter((item) => {
      if (
        keyword !== undefined &&
        keyword.length > 0 &&
        ![item.title, item.author, item.excerpt, ...item.tags]
          .join(' ')
          .toLowerCase()
          .includes(keyword)
      ) {
        return false;
      }
      if (filter.source !== undefined && item.source !== filter.source) {
        return false;
      }
      if (filter.sourceKind !== undefined && item.source_kind !== filter.sourceKind) {
        return false;
      }
      if (filter.form !== undefined && item.form !== filter.form) {
        return false;
      }
      const publishedFrom = filter.publishedFrom ?? filter.dateFrom;
      const publishedTo = filter.publishedTo ?? filter.dateTo;
      if (publishedFrom !== undefined) {
        if (
          item.published_at === null ||
          item.published_at === undefined ||
          item.published_at < publishedFrom
        ) {
          return false;
        }
      }
      if (publishedTo !== undefined) {
        if (
          item.published_at === null ||
          item.published_at === undefined ||
          item.published_at > publishedTo
        ) {
          return false;
        }
      }
      if ((filter.lowFanOnly === true || filter.lowFan === true)) {
        if (item.followers === null || item.followers > threshold) {
          return false;
        }
      }
      if ((filter.todayOnly === true || filter.today === true) && localDate(item.imported_at) !== today) {
        return false;
      }
      return true;
    });
    const sort = filter.sort ?? 'imported_at_desc';
    const number = (value: number | null): number => value ?? -1;
    filtered.sort((left, right) => {
      if (sort === 'likes' || sort === 'likes_desc') return number(right.likes) - number(left.likes);
      if (sort === 'followers' || sort === 'followers_desc') {
        return number(right.followers) - number(left.followers);
      }
      if (sort === 'like_fan_ratio' || sort === 'like_fan_ratio_desc') {
        return number(right.like_fan_ratio) - number(left.like_fan_ratio);
      }
      if (sort === 'published_at' || sort === 'published_at_desc') {
        return (right.published_at ?? '').localeCompare(left.published_at ?? '');
      }
      return right.imported_at.localeCompare(left.imported_at);
    });
    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);
    return {
      items,
      total,
      page,
      pageSize,
      hasMore: start + items.length < total,
      emptyReason:
        stored.length === 0
          ? '尚未导入任何雷达数据'
          : all.length === 0
            ? '已导入的雷达条目全部过期'
            : total === 0
              ? '没有符合筛选条件的雷达条目'
              : null,
    };
  }

  async get(radarItemId: string): Promise<RadarItem> {
    if (!RADAR_ITEM_ID_PATTERN.test(radarItemId)) {
      throw radarError(RADAR_STORE_INVALID, 'radar_item_id 非法', { details: { radarItemId } });
    }
    const itemPath = radarItemPath(this.options.root, radarItemId);
    await assertRadarFile(this.options.root, itemPath, 'radar_item', { mustExist: false });
    const item = await readStoredItem(itemPath);
    if (item === undefined) {
      throw radarError(RADAR_NOT_FOUND, '雷达条目不存在', { details: { radarItemId } });
    }
    return item;
  }

  async shortlist(options: ShortlistOptions): Promise<RadarTopic> {
    const accountId = assertRadarAccountId(options.accountId);
    await ensureRadarSkeleton(this.options.root);
    return this.withWriteLock(async () => {
      const item = await this.get(options.radarItemId);
      if (item.account_id !== undefined && item.account_id !== accountId) {
        throw radarError(RADAR_STORE_INVALID, '跨账号选题被拒绝', {
          details: {
            radarItemId: item.radar_item_id,
            itemAccountId: item.account_id,
            requestedAccountId: accountId,
          },
        });
      }
      const now = options.now?.() ?? this.now();
      const topic = parseRadarTopic({
        schema_version: 1,
        topic_id: item.radar_item_id,
        radar_item_id: item.radar_item_id,
        account_id: accountId,
        title: item.title,
        url: item.url,
        note: options.note ?? '',
        created_at: now.toISOString(),
      });
      const path = radarTopicPath(this.options.root, accountId, item.radar_item_id);
      await ensureRadarTopicsDir(this.options.root, accountId);
      await assertRadarFile(this.options.root, path, 'radar_topic', { mustExist: false });
      await atomicWriteJson(path, topic);
      const updated = parseRadarItem({ ...item, status: 'shortlisted' });
      const itemPath = radarItemPath(this.options.root, item.radar_item_id);
      await assertRadarFile(this.options.root, itemPath, 'radar_item', { mustExist: true });
      await atomicWriteJson(itemPath, updated);
      return topic;
    });
  }


  async listTopics(accountId: string): Promise<RadarTopic[]> {
    const account = assertRadarAccountId(accountId);
    const absolute = await readRadarTopicsDir(this.options.root, account);
    if (absolute === undefined) {
      return [];
    }
    let entries;
    try {
      entries = await readdir(absolute, { withFileTypes: true });
    } catch {
      return [];
    }
    const topics: RadarTopic[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !/^r_[a-f0-9]{8}\.json$/.test(entry.name)) {
        continue;
      }
      try {
        const topicPath = radarTopicPath(this.options.root, account, entry.name.slice(0, -5));
        await assertRadarFile(this.options.root, topicPath, 'radar_topic', { mustExist: true });
        const topic = parseRadarTopic(
          JSON.parse(await readFile(topicPath, 'utf8')) as unknown,
        );
        if (topic.account_id === account) {
          topics.push(topic);
        }
      } catch {
        // 损坏选题不阻塞列表。
      }
    }
    return topics.sort((left, right) => right.created_at.localeCompare(left.created_at));
  }

  async removeTopic(accountId: string, topicId: string): Promise<{ topicId: string; removed: true }> {
    const account = assertRadarAccountId(accountId);
    if (!RADAR_ITEM_ID_PATTERN.test(topicId)) {
      throw radarError(RADAR_STORE_INVALID, 'topic_id 非法', { details: { topic_id: topicId } });
    }
    return this.withWriteLock(async () => {
      const path = radarTopicPath(this.options.root, account, topicId);
      await assertRadarFile(this.options.root, path, 'radar_topic', { mustExist: false });
      const raw = await readFile(path, 'utf8').catch(() => undefined);
      if (raw === undefined) {
        throw radarError(RADAR_NOT_FOUND, '选题不存在', {
          details: { account_id: account, topic_id: topicId },
        });
      }
      const topic = parseRadarTopic(JSON.parse(raw) as unknown);
      if (topic.account_id !== account) {
        throw radarError(RADAR_STORE_INVALID, '跨账号选题删除被拒绝', {
          details: { account_id: account, topic_account_id: topic.account_id },
        });
      }
      await rm(path, { force: true });
      const itemPath = radarItemPath(this.options.root, topicId);
      await assertRadarFile(this.options.root, itemPath, 'radar_item', { mustExist: false });
      const item = await readStoredItem(itemPath);
      if (
        item !== undefined &&
        item.status === 'shortlisted' &&
        (item.account_id === undefined || item.account_id === account)
      ) {
        await atomicWriteJson(itemPath, parseRadarItem({ ...item, status: 'new' }));
      }
      return { topicId, removed: true as const };
    });
  }
}