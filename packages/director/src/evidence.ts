import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  atomicWriteJson,
  parseEvidenceLink,
  parseMaterialItem,
  parseReferenceItem,
  resolveWorkspacePath,
  type EvidenceLink,
} from '@mediadesk/core';
import { directorError, DIRECTOR_INVALID, DIRECTOR_NOT_FOUND } from './errors.js';

/** 证据链接落盘：public_pool/director/evidence/<account>/<ev>.json（跨账号隔离）。 */
export const EVIDENCE_ROOT = 'public_pool/director/evidence/';

export interface EvidenceSourceDescription {
  title: string | null;
  author: string | null;
  source: string | null;
  observed_at: string | null;
  canonical_url: string | null;
  /** 自有素材记录的文件路径（工作区相对）；缺失时用于提示重新绑定。 */
  local_asset_path: string | null;
}

export interface EvidenceRecord {
  schema_version: 1;
  evidence: EvidenceLink;
  source_description: EvidenceSourceDescription | null;
  created_at: string;
}

export interface EvidenceResolution {
  evidence_id: string;
  source_kind: 'own_media' | 'reference' | null;
  source_id: string | null;
  start_ms: number | null;
  end_ms: number | null;
  quote: string | null;
  shot_note: string | null;
  locator_kind: 'manual' | 'transcript' | 'estimated' | null;
  /** 估算时间轴必须显式标注，不得当精确时间。 */
  estimated: boolean;
  available: boolean;
  reason:
    | 'ok'
    | 'evidence_missing'
    | 'reference_missing'
    | 'media_missing'
    | 'media_file_missing'
    | null;
  /** 失效时保留来源说明（不静默丢）。 */
  source_description: EvidenceSourceDescription | null;
  /** 自有素材缺失时需重新绑定的工作区相对文件路径。 */
  rebind_path: string | null;
}

function emptyResolution(evidenceId: string, reason: EvidenceResolution['reason']): EvidenceResolution {
  return {
    evidence_id: evidenceId,
    source_kind: null,
    source_id: null,
    start_ms: null,
    end_ms: null,
    quote: null,
    shot_note: null,
    locator_kind: null,
    estimated: false,
    available: false,
    reason,
    source_description: null,
    rebind_path: null,
  };
}

function evidencePath(root: string, accountId: string, evidenceId: string): string {
  if (!/^ev_[a-f0-9]{8}$/.test(evidenceId)) {
    throw directorError(DIRECTOR_INVALID, 'evidence_id 非法', {
      details: { field: 'evidence_id' },
    });
  }
  return resolveWorkspacePath(
    root,
    `${EVIDENCE_ROOT}${accountId}/${evidenceId}.json`,
    'evidence_link',
  );
}

function normalizeDescription(value: unknown): EvidenceSourceDescription | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const text = (field: string): string | null =>
    typeof record[field] === 'string' && (record[field] as string).length > 0
      ? (record[field] as string)
      : null;
  return {
    title: text('title'),
    author: text('author'),
    source: text('source'),
    observed_at: text('observed_at'),
    canonical_url: text('canonical_url'),
    local_asset_path: text('local_asset_path'),
  };
}

/** 读取参考作品当前说明（不存在返回 undefined，不伪造）。 */
export async function describeReference(
  root: string,
  accountId: string,
  referenceId: string,
): Promise<EvidenceSourceDescription | undefined> {
  if (!/^ref_[a-f0-9]{8}$/.test(referenceId)) {
    return undefined;
  }
  try {
    const item = parseReferenceItem(
      JSON.parse(
        await readFile(
          resolveWorkspacePath(
            root,
            `public_pool/radar/references/items/${referenceId}.json`,
            'reference_item',
          ),
          'utf8',
        ),
      ) as unknown,
    );
    if ((item.account_id ?? '') !== accountId) {
      return undefined;
    }
    return {
      title: item.title,
      author: item.author === '' ? null : item.author,
      source: item.source,
      observed_at: item.observed_at,
      canonical_url: item.canonical_url,
      local_asset_path: null,
    };
  } catch {
    return undefined;
  }
}

/** 读取自有素材当前绑定文件说明（素材不存在返回 undefined）。 */
export async function describeOwnMedia(
  root: string,
  accountId: string,
  mediaId: string,
): Promise<EvidenceSourceDescription | undefined> {
  try {
    const item = parseMaterialItem(
      JSON.parse(
        await readFile(
          resolveWorkspacePath(
            root,
            `public_pool/materials/items/${mediaId}.json`,
            'material_item',
          ),
          'utf8',
        ),
      ) as unknown,
    );
    if (item.account_id !== undefined && item.account_id !== accountId) {
      return undefined;
    }
    return {
      title: item.title,
      author: null,
      source: item.source_kind,
      observed_at: item.captured_at,
      canonical_url: item.canonical_url ?? null,
      local_asset_path: item.local_asset_path ?? null,
    };
  } catch {
    return undefined;
  }
}

/** 解析证据来源说明（保存时固化，链接失效后仍可展示）。 */
export async function describeEvidenceSource(
  root: string,
  link: Pick<EvidenceLink, 'account_id' | 'source_kind' | 'source_id'>,
): Promise<EvidenceSourceDescription | null> {
  const description =
    link.source_kind === 'reference'
      ? await describeReference(root, link.account_id, link.source_id)
      : await describeOwnMedia(root, link.account_id, link.source_id);
  return description ?? null;
}

/** 持久化证据链接（同账号同 ev 覆盖；跨账号目录隔离）。 */
export async function saveEvidenceLink(
  root: string,
  link: EvidenceLink,
  description?: EvidenceSourceDescription | null,
  options: { now?: () => Date } = {},
): Promise<string> {
  const parsed = parseEvidenceLink(link);
  const path = evidencePath(root, parsed.account_id, parsed.evidence_id);
  const record: EvidenceRecord = {
    schema_version: 1,
    evidence: parsed,
    source_description: description ?? null,
    created_at: (options.now?.() ?? new Date()).toISOString(),
  };
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteJson(path, record);
  return path;
}

/** 读取本账号证据；不存在/损坏/跨账号返回 undefined（不泄露存在性）。 */
export async function readEvidenceRecord(
  root: string,
  accountId: string,
  evidenceId: string,
): Promise<EvidenceRecord | undefined> {
  try {
    const raw = JSON.parse(
      await readFile(evidencePath(root, accountId, evidenceId), 'utf8'),
    ) as unknown;
    if (typeof raw !== 'object' || raw === null) {
      return undefined;
    }
    const record = raw as { schema_version?: unknown; evidence?: unknown; source_description?: unknown; created_at?: unknown };
    if (record.schema_version !== 1) {
      return undefined;
    }
    const evidence = parseEvidenceLink(record.evidence);
    if (evidence.account_id !== accountId) {
      return undefined;
    }
    return {
      schema_version: 1,
      evidence,
      source_description: normalizeDescription(record.source_description),
      created_at: typeof record.created_at === 'string' ? record.created_at : evidence.created_at,
    };
  } catch {
    return undefined;
  }
}

async function fileExists(root: string, relativePath: string): Promise<boolean> {
  try {
    return (await stat(resolveWorkspacePath(root, relativePath, 'delivery_media'))).isFile();
  } catch {
    return false;
  }
}

/**
 * 事实定位查询（F07）：证据片段 → 参考作品当前段落/自有素材文件。
 * - 参考失效：available=false + reference_missing，保留 source_description。
 * - 素材缺失：available=false + media_file_missing，给出 rebind_path。
 * - 估算定位：estimated=true，UI 必须标注。
 */
export async function resolveEvidenceLink(
  root: string,
  input: { accountId: string; evidenceId: string },
): Promise<EvidenceResolution> {
  const record = await readEvidenceRecord(root, input.accountId, input.evidenceId);
  if (record === undefined) {
    return emptyResolution(input.evidenceId, 'evidence_missing');
  }
  const link = record.evidence;
  const base: EvidenceResolution = {
    evidence_id: link.evidence_id,
    source_kind: link.source_kind,
    source_id: link.source_id,
    start_ms: link.time_range.start_ms,
    end_ms: link.time_range.end_ms,
    quote: link.quote,
    shot_note: link.shot_note,
    locator_kind: link.locator_kind,
    estimated: link.locator_kind === 'estimated',
    available: false,
    reason: null,
    source_description: record.source_description,
    rebind_path: null,
  };

  if (link.source_kind === 'reference') {
    const current = await describeReference(root, input.accountId, link.source_id);
    if (current === undefined) {
      return {
        ...base,
        reason: 'reference_missing',
        source_description: record.source_description,
      };
    }
    return {
      ...base,
      available: true,
      reason: 'ok',
      source_description: current,
    };
  }

  const current = await describeOwnMedia(root, input.accountId, link.source_id);
  const description = record.source_description ?? current ?? null;
  const assetPath = description?.local_asset_path ?? null;
  if (assetPath !== null) {
    if (await fileExists(root, assetPath)) {
      return {
        ...base,
        available: true,
        reason: 'ok',
        source_description: description,
      };
    }
    return {
      ...base,
      reason: 'media_file_missing',
      source_description: description,
      rebind_path: assetPath,
    };
  }
  return {
    ...base,
    reason: 'media_missing',
    source_description: description,
    rebind_path: `public_pool/materials/items/${link.source_id}.json`,
  };
}

/** 读取账号内证据列表（跨账号隔离；供交付视图/诊断）。 */
export async function listEvidenceLinks(
  root: string,
  accountId: string,
): Promise<EvidenceRecord[]> {
  let entries: string[];
  try {
    const { readdir } = await import('node:fs/promises');
    entries = await readdir(resolveWorkspacePath(root, `${EVIDENCE_ROOT}${accountId}`, 'evidence_links'));
  } catch {
    return [];
  }
  const records: EvidenceRecord[] = [];
  for (const entry of entries.sort()) {
    if (!/^ev_[a-f0-9]{8}\.json$/.test(entry)) {
      continue;
    }
    const record = await readEvidenceRecord(root, accountId, entry.replace(/\.json$/, ''));
    if (record !== undefined) {
      records.push(record);
    }
  }
  return records;
}

/** 不存在证据时给出明确说明（不静默）。 */
export function missingEvidenceReason(evidenceId: string): string {
  return `证据 ${evidenceId} 不存在或不属于该账号；无法定位来源`;
}

/** 供调用方确认证据记录存在（不存在抛 MD_DIRECTOR_NOT_FOUND）。 */
export async function assertEvidenceExists(root: string, accountId: string, evidenceId: string): Promise<EvidenceLink> {
  const record = await readEvidenceRecord(root, accountId, evidenceId);
  if (record === undefined) {
    throw directorError(DIRECTOR_NOT_FOUND, missingEvidenceReason(evidenceId), {
      details: { evidence_id: evidenceId },
    });
  }
  return record.evidence;
}
