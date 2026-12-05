import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import {
  MdeskError,
  atomicWriteFile,
  atomicWriteJson,
  parseMaterialItem,
  resolveWorkspacePath,
  type MaterialItem,
  type MaterialLicense,
} from '@mediadesk/core';
import { appendMaterialsAudit, type MaterialsAuditOptions } from './audit.js';
import {
  MATERIAL_DOWNLOAD_DENIED,
  MATERIAL_FETCH_FAILED,
  MATERIAL_NOT_FOUND,
  MATERIAL_STORE_INVALID,
  materialError,
} from './errors.js';
import {
  MATERIALS_ROOT,
  createMaterialId,
  ensureMaterialsSkeleton,
  materialAssetDirPath,
  materialAssetPath,
  materialCachePath,
  materialItemPath,
} from './storage.js';
import type {
  MaterialDownloadOptions,
  MaterialListFilter,
  SaveMaterialInput,
  SaveMaterialResult,
  UserExportRecord,
} from './types.js';

export const MATERIAL_TTL_MS = 24 * 60 * 60 * 1000;

export interface MaterialsStoreOptions extends MaterialsAuditOptions {
  root: string;
  now?: () => Date;
}

export interface RemoveMaterialsOptions extends MaterialsStoreOptions {
  materialId?: string;
  sourceId?: string;
  actor?: string;
  purpose?: string;
}

function canonicalizeUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = '';
    return url.toString();
  } catch (error) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'canonical_url 非法', {
      cause: error,
      remediation: '提供 http(s) URL',
      details: { field: 'canonical_url' },
    });
  }
}

function hashFallback(
  canonicalUrl: string | undefined,
  title: string,
  summary: string,
): string {
  return createHash('sha256')
    .update(`${canonicalUrl ?? ''}\n${title}\n${summary}`, 'utf8')
    .digest('hex');
}

function addTtl(capturedAt: string): string {
  const timestamp = Date.parse(capturedAt);
  if (Number.isNaN(timestamp)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'captured_at 非法', {
      details: { field: 'captured_at' },
    });
  }
  return new Date(timestamp + MATERIAL_TTL_MS).toISOString();
}

function normalizedTags(tags: string[] | undefined): string[] {
  return [...new Set((tags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0))];
}

async function readStoredItem(path: string): Promise<MaterialItem | undefined> {
  try {
    return parseMaterialItem(JSON.parse(await readFile(path, 'utf8')) as unknown);
  } catch {
    return undefined;
  }
}

async function readAllItems(root: string): Promise<Array<{ item: MaterialItem; path: string }>> {
  const absolute = resolveWorkspacePath(root, `${MATERIALS_ROOT}items`, 'materials_items');
  let entries;
  try {
    entries = await readdir(absolute, { withFileTypes: true });
  } catch {
    return [];
  }
  const items: Array<{ item: MaterialItem; path: string }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^m_[a-f0-9]{8}\.json$/.test(entry.name)) {
      continue;
    }
    const path = materialItemPath(root, entry.name.slice(0, -5));
    const item = await readStoredItem(path);
    if (item !== undefined) {
      items.push({ item, path });
    }
  }
  return items;
}

function isExpired(item: MaterialItem, now: Date): boolean {
  return Date.parse(item.ttl_expires_at) <= now.getTime();
}

function licenseForAudit(license: MaterialLicense): 'public' | 'commercial_api' | 'user_authorized' | 'unknown' {
  if (license === 'public_domain') {
    return 'public';
  }
  if (license === 'licensed_api') {
    return 'commercial_api';
  }
  if (license === 'user_owned' || license === 'user_authorized') {
    return 'user_authorized';
  }
  return 'unknown';
}

export class MaterialsStore {
  private readonly now: () => Date;

  constructor(private readonly options: MaterialsStoreOptions) {
    this.now = options.now ?? (() => new Date());
  }

  private itemPath(materialId: string): string {
    return materialItemPath(this.options.root, materialId);
  }

  async save(input: SaveMaterialInput): Promise<SaveMaterialResult> {
    const now = this.now();
    const canonicalUrl =
      input.canonicalUrl === undefined ? undefined : canonicalizeUrl(input.canonicalUrl);
    const contentHash =
      input.contentHash ??
      hashFallback(canonicalUrl, input.title, input.summary);
    if (!/^[a-f0-9]{64}$/.test(contentHash)) {
      throw materialError(
        MATERIAL_STORE_INVALID,
        'content_hash 非法',
        { field: 'content_hash' },
        1,
        '提供 64 位小写 hex',
      );
    }
    await ensureMaterialsSkeleton(this.options.root);
    const existingItems = await readAllItems(this.options.root);
    const existing =
      existingItems.find(
        (entry) =>
          (canonicalUrl !== undefined && entry.item.canonical_url === canonicalUrl) ||
          entry.item.content_hash === contentHash,
      )?.item;
    if (existing !== undefined) {
      if (!existing.pinned && isExpired(existing, now)) {
        const capturedAt = input.capturedAt ?? now.toISOString();
        const refreshed = parseMaterialItem({
          ...existing,
          account_id: input.accountId ?? existing.account_id,
          source_id: input.sourceId,
          source_kind: input.sourceKind,
          canonical_url: canonicalUrl ?? existing.canonical_url,
          title: input.title,
          summary: input.summary,
          captured_at: capturedAt,
          ttl_expires_at: addTtl(capturedAt),
          license: input.license,
          content_hash: contentHash,
          tags: normalizedTags(input.tags ?? existing.tags),
          authorization: input.authorization ?? existing.authorization,
          pinned: existing.pinned,
          status: existing.status,
        });
        await atomicWriteJson(this.itemPath(existing.material_id), refreshed);
        return { item: refreshed, duplicate: true, refreshed: true };
      }
      return { item: existing, duplicate: true, refreshed: false };
    }

    const materialId = createMaterialId(canonicalUrl ?? '', contentHash);
    const capturedAt = input.capturedAt ?? now.toISOString();
    const item = parseMaterialItem({
      schema_version: 1,
      material_id: materialId,
      ...(input.accountId === undefined ? {} : { account_id: input.accountId }),
      source_id: input.sourceId,
      source_kind: input.sourceKind,
      ...(canonicalUrl === undefined ? {} : { canonical_url: canonicalUrl }),
      title: input.title,
      summary: input.summary,
      captured_at: capturedAt,
      ttl_expires_at: addTtl(capturedAt),
      license: input.license,
      ...(input.authorization === undefined ? {} : { authorization: input.authorization }),
      content_hash: contentHash,
      tags: normalizedTags(input.tags),
      pinned: input.pinned ?? false,
      status: 'metadata_only',
    });
    const path = this.itemPath(materialId);
    const existingMetadata = await stat(path).catch(() => undefined);
    if (existingMetadata !== undefined) {
      throw materialError(
        MATERIAL_STORE_INVALID,
        'material_id 冲突',
        { materialId },
        6,
        '重新计算 content_hash 或清理冲突文件',
      );
    }
    await atomicWriteJson(path, item);
    return { item, duplicate: false, refreshed: false };
  }

  async list(filter: MaterialListFilter = {}): Promise<MaterialItem[]> {
    const now = this.now();
    return (await readAllItems(this.options.root))
      .map((entry) => entry.item)
      .filter((item) => {
        if (!item.pinned && isExpired(item, now) && filter.includeExpired !== true) {
          return false;
        }
        if (filter.accountId !== undefined && item.account_id !== filter.accountId) {
          return false;
        }
        if (filter.tag !== undefined && !item.tags.includes(filter.tag)) {
          return false;
        }
        if (filter.license !== undefined && item.license !== filter.license) {
          return false;
        }
        if (filter.status !== undefined && item.status !== filter.status) {
          return false;
        }
        return true;
      })
      .sort((left, right) => right.captured_at.localeCompare(left.captured_at));
  }

  async get(materialId: string): Promise<MaterialItem> {
    const item = await readStoredItem(this.itemPath(materialId));
    if (item === undefined) {
      throw new MdeskError(MATERIAL_NOT_FOUND, `素材不存在: ${materialId}`, {
        exitCode: 1,
        remediation: '检查 material_id 或重新 fetch/import',
        details: { materialId },
      });
    }
    return item;
  }

  async pin(materialId: string, pinned = true): Promise<MaterialItem> {
    const item = await this.get(materialId);
    const updated = parseMaterialItem({ ...item, pinned });
    await atomicWriteJson(this.itemPath(materialId), updated);
    return updated;
  }

  async cleanupExpired(): Promise<string[]> {
    const now = this.now();
    const removed: string[] = [];
    for (const entry of await readAllItems(this.options.root)) {
      if (entry.item.pinned || !isExpired(entry.item, now)) {
        continue;
      }
      await rm(entry.path, { force: true });
      await rm(materialAssetDirPath(this.options.root, entry.item.material_id), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
      await rm(materialCachePath(this.options.root, entry.item.material_id), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
      removed.push(entry.item.material_id);
    }
    return removed;
  }

  async remove(options: RemoveMaterialsOptions): Promise<string[]> {
    const items = await readAllItems(this.options.root);
    const targets = items.filter(
      (entry) =>
        (options.materialId !== undefined && entry.item.material_id === options.materialId) ||
        (options.sourceId !== undefined && entry.item.source_id === options.sourceId),
    );
    if (options.materialId !== undefined && options.sourceId === undefined && targets.length === 0) {
      throw new MdeskError(MATERIAL_NOT_FOUND, `素材不存在: ${options.materialId}`, {
        exitCode: 1,
        details: { materialId: options.materialId },
      });
    }
    const removed: string[] = [];
    for (const entry of targets) {
      await rm(entry.path, { force: true });
      await rm(materialAssetDirPath(this.options.root, entry.item.material_id), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
      await rm(materialCachePath(this.options.root, entry.item.material_id), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
      await appendMaterialsAudit(
        {
          actor: options.actor ?? 'cli',
          source_id: entry.item.source_id,
          url: entry.item.canonical_url ?? null,
          purpose: options.purpose ?? 'withdraw',
          license: licenseForAudit(entry.item.license),
          authorization:
            entry.item.license === 'user_owned' || entry.item.license === 'user_authorized'
              ? 'required'
              : 'not_required',
          result: 'success',
          error_code: null,
        },
        options,
      );
      removed.push(entry.item.material_id);
    }
    return removed;
  }

  async importUserExport(
    records: UserExportRecord[],
    options: { accountId?: string; actor?: string } = {},
  ): Promise<SaveMaterialResult[]> {
    const saved: SaveMaterialResult[] = [];
    for (const record of records) {
      const result = await this.save({
        sourceId: 'user_export',
        sourceKind: 'user_export',
        license: record.license ?? 'unknown',
        ...(options.accountId === undefined ? {} : { accountId: options.accountId }),
        ...(record.canonical_url === undefined
          ? {}
          : { canonicalUrl: record.canonical_url }),
        title: record.title,
        summary: record.summary,
        ...(record.content_hash === undefined
          ? {}
          : { contentHash: record.content_hash }),
        tags: record.tags ?? [],
        ...(record.captured_at === undefined ? {} : { capturedAt: record.captured_at }),
        ...(record.authorization === undefined
          ? {}
          : { authorization: record.authorization }),
      });
      saved.push(result);
      await appendMaterialsAudit(
        {
          actor: options.actor ?? 'cli',
          source_id: 'user_export',
          url: result.item.canonical_url ?? null,
          purpose: 'import',
          license: licenseForAudit(result.item.license),
          authorization:
            result.item.license === 'user_owned' || result.item.license === 'user_authorized'
              ? 'required'
              : 'not_required',
          result: 'success',
          error_code: null,
        },
        this.options,
      );
    }
    return saved;
  }

  async downloadAuthorized(options: MaterialDownloadOptions): Promise<MaterialItem> {
    const item = await this.get(options.materialId);
    const denied = (message: string) =>
      materialError(
        MATERIAL_DOWNLOAD_DENIED,
        message,
        { materialId: item.material_id, license: item.license },
        1,
        '仅 user_owned/user_authorized 素材可下载，并必须记录 authorization 证据',
      );
    if (item.license !== 'user_owned' && item.license !== 'user_authorized') {
      throw denied('该许可证不允许下载');
    }
    const url = item.canonical_url;
    if (url === undefined) {
      throw denied('素材缺少 canonical_url');
    }
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const now = options.now?.() ?? new Date();
    const auditBase = {
      actor: 'cli',
      source_id: item.source_id,
      url,
      purpose: 'download',
      license: licenseForAudit(item.license),
      authorization: 'required' as const,
    };
    let response: Response;
    try {
      response = await fetchImpl(url);
    } catch (error) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'failure', error_code: MATERIAL_FETCH_FAILED },
        options,
      );
      throw new MdeskError(MATERIAL_FETCH_FAILED, '素材下载失败', {
        cause: error,
        exitCode: 6,
        details: { materialId: item.material_id },
      });
    }
    if (!response.ok) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'failure', error_code: MATERIAL_FETCH_FAILED },
        options,
      );
      throw new MdeskError(MATERIAL_FETCH_FAILED, '素材下载响应失败', {
        exitCode: 6,
        details: { materialId: item.material_id, status: response.status },
      });
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const maxBytes = options.maxBytes ?? 50 * 1024 * 1024;
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'failure', error_code: MATERIAL_FETCH_FAILED },
        options,
      );
      throw new MdeskError(MATERIAL_FETCH_FAILED, '素材大小非法', {
        exitCode: 6,
        details: { materialId: item.material_id, bytes: bytes.byteLength },
      });
    }
    const pathname = new URL(url).pathname;
    const rawName = basename(pathname) || 'asset.bin';
    const filename = rawName.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'asset.bin';
    const assetPath = materialAssetPath(this.options.root, item.material_id, filename);
    await mkdir(dirname(assetPath), { recursive: true });
    await atomicWriteFile(assetPath, bytes);
    const relativeAsset = `${MATERIALS_ROOT}assets/${item.material_id}/${filename}`;
    const updated = parseMaterialItem({
      ...item,
      authorization: options.authorization,
      status: 'authorized_asset',
      local_asset_path: relativeAsset,
    });
    await atomicWriteJson(this.itemPath(item.material_id), updated);
    await appendMaterialsAudit(
      { ...auditBase, result: 'success', error_code: null },
      { ...options, now: () => now },
    );
    return updated;
  }
}