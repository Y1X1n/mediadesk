import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  atomicWriteJson,
  parseReferenceItem,
  type ReferenceItem,
  resolveWorkspacePath,
  type ReferenceLicense,
  type ReferenceUsageScope,
} from '@mediadesk/core';
import { radarError, RADAR_STORE_INVALID } from './errors.js';
import { ensureRadarDir } from './guard.js';

/** 参考入库落在雷达根内，复用 public_pool/radar 的逐段路径守卫。 */
export const REFERENCES_ROOT = 'public_pool/radar/references/';

export interface ReferenceImportRowError {
  /** 文件中的行号（表头为第 1 行，数据从第 2 行起）。 */
  line: number;
  reason: string;
}

export interface ImportReferencesResult {
  added: number;
  updated: number;
  duplicate: number;
  failed: ReferenceImportRowError[];
  total: number;
  batchId: string;
}

/**
 * 合法参考来源清单（F01 / Issue #81）。
 *
 * - `user_import`：团队授权的文件导入（CSV/JSON）；
 * - `youtube` / `github` / `rss` / `commercial_api`：已实现适配器的公开/授权源。
 *
 * CLI 与桌面导入入口必须显式传 `allowedSources`，未登记源整行失败，不得入库。
 * 新增适配器时同步更新本清单。
 */
export const SUPPORTED_REFERENCE_SOURCES = [
  'user_import',
  'youtube',
  'github',
  'rss',
  'commercial_api',
] as const;

export type SupportedReferenceSource = (typeof SUPPORTED_REFERENCE_SOURCES)[number];

export interface ImportReferencesOptions {
  root: string;
  /** CSV 文本或 JSON 文本。 */
  content: string;
  /** 文件类型；缺省按内容首字符推断。 */
  format?: 'csv' | 'json';
  accountId?: string;
  source?: string;
  now?: () => Date;
  batchId?: string;
  /**
   * 已评审的源白名单（沿用 materials/radar 白名单语义）。
   * 提供时，任何未登记源的整行失败（行号+原因），不静默入库。
   */
  allowedSources?: readonly string[];
}

interface ParsedRow {
  line: number;
  value: Record<string, unknown>;
}

const LICENSES: ReferenceLicense[] = [
  'public_domain',
  'licensed_api',
  'user_owned',
  'user_authorized',
  'unknown',
];
const SCOPES: ReferenceUsageScope[] = [
  'analysis_only',
  'internal_reference',
  'publish_allowed',
  'unknown',
];

function sha8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

function referenceIdFor(key: string): string {
  return `ref_${sha8(`reference\n${key}`)}`;
}

function batchIdFor(content: string, now: Date): string {
  return `imp_${sha8(`${now.toISOString()}\n${content}`)}`;
}

/** 极简 CSV 解析（支持双引号转义）；返回原始行号。 */
export function parseReferenceCsv(content: string): ParsedRow[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => line.trim().length > 0);
  if (headerIndex === -1) {
    return [];
  }
  const parseLine = (line: string): string[] => {
    const values: string[] = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index] as string;
      if (character === '"') {
        if (quoted && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (character === ',' && !quoted) {
        values.push(current);
        current = '';
      } else {
        current += character;
      }
    }
    values.push(current);
    return values;
  };
  const header = parseLine(lines[headerIndex] as string).map((value) => value.trim());
  const rows: ParsedRow[] = [];
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] as string;
    if (line.trim().length === 0) {
      continue;
    }
    const values = parseLine(line);
    const record: Record<string, unknown> = {};
    header.forEach((key, column) => {
      record[key] = (values[column] ?? '').trim();
    });
    rows.push({ line: index + 1, value: record });
  }
  return rows;
}

function parseJsonRows(content: string): ParsedRow[] {
  let raw: unknown;
  try {
    raw = JSON.parse(content) as unknown;
  } catch (error) {
    throw radarError(RADAR_STORE_INVALID, '参考数据不是合法 JSON', {
      cause: error,
      remediation: '提供 JSON 数组或 { items: [...] }',
    });
  }
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { items?: unknown }).items)
      ? ((raw as { items: unknown[] }).items)
      : undefined;
  if (list === undefined) {
    throw radarError(RADAR_STORE_INVALID, '参考数据必须是数组或 { items: [...] }', {
      remediation: '提供 JSON 数组',
    });
  }
  return list.map((value, index) => ({ line: index + 1, value: (value ?? {}) as Record<string, unknown> }));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

/** 指标：空字符串/缺失 → null（不填 0）；非整数/负数 → 抛错由调用方记录行级失败。 */
function metric(value: unknown, field: string): number | null {
  const raw = text(value);
  if (raw === '' || raw === 'N/A' || raw.toLowerCase() === 'null') {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${field} 必须是非负整数或留空`);
  }
  return parsed;
}

function isoOrNull(value: unknown, field: string): string | null {
  const raw = text(value);
  if (raw === '' || raw === 'N/A' || raw.toLowerCase() === 'null') {
    return null;
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${field} 不是合法时间`);
  }
  return date.toISOString();
}

function enumOr(value: unknown, allowed: readonly string[], fallback: string, field: string): string {
  const raw = text(value);
  if (raw === '') {
    return fallback;
  }
  if (!allowed.includes(raw)) {
    throw new Error(`${field} 非法: ${raw}`);
  }
  return raw;
}

function canonicalizeUrl(value: string): string {
  const parsed = new URL(value);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('canonical_url 仅支持 http(s)');
  }
  parsed.hash = '';
  parsed.username = '';
  parsed.password = '';
  for (const key of [...parsed.searchParams.keys()]) {
    if (/(?:token|key|secret|password|auth)/i.test(key)) {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.toString();
}

interface NormalizedRow {
  source: string;
  sourceItemId: string | null;
  canonicalUrl: string | null;
  author: string;
  title: string;
  publishedAt: string | null;
  observedAt: string;
  metrics: { followers: number | null; likes: number | null; saves: number | null; plays: number | null };
  license: ReferenceLicense;
  usageScope: ReferenceUsageScope;
}

function normalizeRow(
  row: ParsedRow,
  defaults: { source?: string; accountId?: string; now: Date },
): NormalizedRow {
  const value = row.value;
  const source = text(value['source']) || defaults.source || '';
  if (!/^[a-z][a-z0-9_]{2,31}$/.test(source)) {
    throw new Error('source 缺失或非法');
  }
  const sourceItemId = text(value['source_item_id']) || null;
  const rawUrl = text(value['canonical_url']);
  const canonicalUrl = rawUrl === '' ? null : canonicalizeUrl(rawUrl);
  if (sourceItemId === null && canonicalUrl === null) {
    throw new Error('source_item_id 与 canonical_url 至少提供一个');
  }
  const title = text(value['title']);
  if (title.length === 0) {
    throw new Error('title 不能为空');
  }
  if (title.length > 200) {
    throw new Error('title 超过 200 字');
  }
  const author = text(value['author']);
  if (author.length > 120) {
    throw new Error('author 超过 120 字');
  }
  const observedAt = isoOrNull(value['observed_at'], 'observed_at') ?? defaults.now.toISOString();
  return {
    source,
    sourceItemId,
    canonicalUrl,
    author,
    title,
    publishedAt: isoOrNull(value['published_at'], 'published_at'),
    observedAt,
    metrics: {
      followers: metric(value['followers'], 'followers'),
      likes: metric(value['likes'], 'likes'),
      saves: metric(value['saves'], 'saves'),
      plays: metric(value['plays'], 'plays'),
    },
    license: enumOr(value['license'], LICENSES, 'unknown', 'license') as ReferenceLicense,
    usageScope: enumOr(value['usage_scope'], SCOPES, 'unknown', 'usage_scope') as ReferenceUsageScope,
  };
}

/** 去重键：账号 + 来源 + 来源内 ID/规范 URL（跨账号互不影响）。 */
function dedupeKey(row: NormalizedRow, accountId: string | undefined): string {
  const account = accountId ?? '';
  return row.sourceItemId !== null
    ? `${account}#${row.source}#id:${row.sourceItemId}`
    : `${account}#${row.source}#url:${row.canonicalUrl as string}`;
}

async function readExisting(root: string): Promise<Map<string, ReferenceItem>> {
  const directory = resolveWorkspacePath(root, `${REFERENCES_ROOT}items`, 'reference_items');
  const { readdir } = await import('node:fs/promises');
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return new Map();
  }
  const map = new Map<string, ReferenceItem>();
  for (const entry of entries) {
    if (!entry.isFile() || !/^ref_[a-f0-9]{8}\.json$/.test(entry.name)) {
      continue;
    }
    try {
      const item = parseReferenceItem(
        JSON.parse(await readFile(join(directory, entry.name), 'utf8')) as unknown,
      );
      map.set(dedupeKeyFromItem(item), item);
    } catch {
      // 损坏条目跳过，不阻断导入。
    }
  }
  return map;
}

function dedupeKeyFromItem(item: ReferenceItem): string {
  const account = item.account_id ?? '';
  return item.source_item_id !== null
    ? `${account}#${item.source}#id:${item.source_item_id}`
    : `${account}#${item.source}#url:${item.canonical_url as string}`;
}

/**
 * 导入授权 CSV/JSON 参考数据：逐行校验、按「来源 + 来源内 ID/规范 URL」去重。
 * 同一文件重复导入结果稳定（幂等）：已存在的行计入 duplicate，不改变文件内容。
 */
export async function importReferences(options: ImportReferencesOptions): Promise<ImportReferencesResult> {
  const now = options.now?.() ?? new Date();
  const batchId = options.batchId ?? batchIdFor(options.content, now);
  const format =
    options.format ?? (options.content.trimStart().startsWith('[') || options.content.trimStart().startsWith('{') ? 'json' : 'csv');
  const rows = format === 'json' ? parseJsonRows(options.content) : parseReferenceCsv(options.content);

  await ensureRadarDir(options.root, `${REFERENCES_ROOT}items`, 'reference_items');
  const existing = await readExisting(options.root);

  let added = 0;
  let updated = 0;
  let duplicate = 0;
  const failed: ReferenceImportRowError[] = [];
  const seenInBatch = new Map<string, ReferenceItem>();

  const allowed = options.allowedSources === undefined ? undefined : new Set(options.allowedSources);
  for (const row of rows) {
    let normalized: NormalizedRow;
    try {
      normalized = normalizeRow(row, {
        ...(options.source === undefined ? {} : { source: options.source }),
        ...(options.accountId === undefined ? {} : { accountId: options.accountId }),
        now,
      });
    } catch (error) {
      failed.push({ line: row.line, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (allowed !== undefined && !allowed.has(normalized.source)) {
      failed.push({ line: row.line, reason: `未登记源: ${normalized.source}` });
      continue;
    }
    const key = dedupeKey(normalized, options.accountId);
    if (seenInBatch.has(key)) {
      // 同一批次内重复键：保留首条，后续计入 duplicate（幂等，不产生第二次写入）。
      duplicate += 1;
      continue;
    }
    const prior = existing.get(key);
    const id = prior?.reference_id ?? referenceIdFor(key);
    const stamp = now.toISOString();
    const observations = prior?.observations ?? [];
    const nextObservation = {
      observed_at: normalized.observedAt,
      followers: normalized.metrics.followers,
      likes: normalized.metrics.likes,
      saves: normalized.metrics.saves,
      plays: normalized.metrics.plays,
    };
    const value: ReferenceItem = parseReferenceItem({
      schema_version: 1,
      reference_id: id,
      source: normalized.source,
      source_item_id: normalized.sourceItemId,
      canonical_url: normalized.canonicalUrl,
      author: normalized.author,
      title: normalized.title,
      published_at: normalized.publishedAt,
      observed_at: normalized.observedAt,
      observations: [...observations.slice(-199), nextObservation],
      metrics: normalized.metrics,
      license: normalized.license,
      usage_scope: normalized.usageScope,
      import_batch_id: batchId,
      status: 'active',
      ...(options.accountId === undefined ? {} : { account_id: options.accountId }),
      created_at: prior?.created_at ?? stamp,
      updated_at: stamp,
    });
    const changed =
      prior !== undefined &&
      (prior.title !== value.title ||
        prior.author !== value.author ||
        prior.published_at !== value.published_at ||
        JSON.stringify(prior.metrics) !== JSON.stringify(value.metrics));
    if (prior === undefined) {
      added += 1;
    } else if (changed) {
      updated += 1;
    } else {
      duplicate += 1;
    }
    seenInBatch.set(key, value);
    if (prior === undefined || changed) {
      await atomicWriteJson(
        resolveWorkspacePath(options.root, `${REFERENCES_ROOT}items/${id}.json`, 'reference_item'),
        value,
      );
    }
  }

  return { added, updated, duplicate, failed, total: rows.length, batchId };
}

export interface ReferenceListFilter {
  root: string;
  accountId: string;
  /** 仅返回粉丝 ≤ 阈值的条目；粉丝未知（null）的条目被排除。 */
  lowFanOnly?: boolean;
  lowFanThreshold?: number;
  /** 仅返回赞粉比可计算且 ≥ 阈值的条目；任一指标未知则排除。 */
  likeFanRatioMin?: number;
}

export interface ReferenceListItem {
  item: ReferenceItem;
  /** 粉丝未知（null ≠ 0）；依赖粉丝的筛选会排除该条。 */
  fansUnknown: boolean;
  likeFanRatio: number | null;
}

function ratioOf(item: ReferenceItem): number | null {
  const likes = item.metrics.likes;
  const followers = item.metrics.followers;
  if (likes === null || followers === null || followers <= 0) {
    return null;
  }
  return Math.round((likes / followers) * 1_000_000) / 1_000_000;
}

/**
 * 列出某账号的参考条目并应用粉丝相关筛选：
 * - lowFanOnly：followers 为 null 的条目不进入（未知 ≠ 低粉）；
 * - likeFanRatioMin：任一指标为 null 时赞粉比不可计算，同样排除。
 * 结果始终带 `fansUnknown` 供 UI 显示“未知”。
 */
export async function listReferences(filter: ReferenceListFilter): Promise<ReferenceListItem[]> {
  const all = await readExisting(filter.root);
  const items: ReferenceListItem[] = [];
  for (const item of all.values()) {
    if ((item.account_id ?? '') !== filter.accountId) {
      continue;
    }
    const ratio = ratioOf(item);
    const fansUnknown = item.metrics.followers === null;
    if (filter.lowFanOnly === true) {
      const threshold = filter.lowFanThreshold ?? 5_000;
      if (fansUnknown || (item.metrics.followers as number) > threshold) {
        continue;
      }
    }
    if (filter.likeFanRatioMin !== undefined) {
      if (ratio === null || ratio < filter.likeFanRatioMin) {
        continue;
      }
    }
    items.push({ item, fansUnknown, likeFanRatio: ratio });
  }
  return items.sort((left, right) => right.item.observed_at.localeCompare(left.item.observed_at));
}

/** 读取单个参考条目（按账号隔离）；不存在返回 undefined。 */
export async function readReference(
  root: string,
  accountId: string,
  referenceId: string,
): Promise<ReferenceItem | undefined> {
  if (!/^ref_[a-f0-9]{8}$/.test(referenceId)) {
    throw radarError(RADAR_STORE_INVALID, 'reference_id 非法', {
      details: { field: 'reference_id' },
    });
  }
  const all = await readExisting(root);
  for (const item of all.values()) {
    if (item.reference_id === referenceId && (item.account_id ?? '') === accountId) {
      return item;
    }
  }
  return undefined;
}

export interface SaveReferenceInput {
  root: string;
  accountId: string;
  source: string;
  sourceItemId?: string;
  canonicalUrl?: string;
  author: string;
  title: string;
  publishedAt?: string | null;
  metrics?: { followers?: number | null; likes?: number | null; saves?: number | null; plays?: number | null };
  license: ReferenceLicense;
  usageScope: ReferenceUsageScope;
  now?: () => Date;
}

/** 从雷达条目「留作参考」：写入 reference_item（幂等键：账号+来源+ID/URL）。 */
export async function saveReference(input: SaveReferenceInput): Promise<ReferenceItem> {
  const now = input.now?.() ?? new Date();
  const content = [
    'source,source_item_id,canonical_url,author,title,published_at,observed_at,followers,likes,saves,plays,license,usage_scope',
    [
      input.source,
      input.sourceItemId ?? '',
      input.canonicalUrl ?? '',
      input.author,
      input.title,
      input.publishedAt ?? '',
      now.toISOString(),
      input.metrics?.followers ?? '',
      input.metrics?.likes ?? '',
      input.metrics?.saves ?? '',
      input.metrics?.plays ?? '',
      input.license,
      input.usageScope,
    ].join(','),
  ].join(String.fromCharCode(10));
  const result = await importReferences({
    root: input.root,
    content,
    accountId: input.accountId,
    now: () => now,
  });
  if (result.failed.length > 0) {
    throw radarError(RADAR_STORE_INVALID, '参考保存失败', {
      details: { line: result.failed[0]?.line, reason: result.failed[0]?.reason },
    });
  }
  const key = input.sourceItemId
    ? `${input.accountId}#${input.source}#id:${input.sourceItemId}`
    : `${input.accountId}#${input.source}#url:${input.canonicalUrl ?? ''}`;
  const all = await readExisting(input.root);
  const item = all.get(key);
  if (item === undefined) {
    throw radarError(RADAR_STORE_INVALID, '参考保存后未找到条目', { details: { key } });
  }
  return item;
}
