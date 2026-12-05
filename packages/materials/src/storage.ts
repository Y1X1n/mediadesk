import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import {
  MATERIAL_ID_PATTERN,
  MdeskError,
  resolveWorkspacePath,
} from '@mediadesk/core';

export const MATERIALS_ROOT = 'public_pool/materials/';

/** material_id = m_<sha256(canonical_url + content_hash) 前 8 位>（§5.3）。 */
export function createMaterialId(canonicalUrl: string, contentHash: string): string {
  const digest = createHash('sha256')
    .update(`${canonicalUrl}\n${contentHash}`, 'utf8')
    .digest('hex')
    .slice(0, 8);
  return `m_${digest}`;
}

export function materialItemPath(root: string, materialId: string): string {
  if (!MATERIAL_ID_PATTERN.test(materialId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'material_id 非法', {
      remediation: '使用 m_<8hex>',
      details: { field: 'material_id' },
    });
  }
  return resolveWorkspacePath(root, `${MATERIALS_ROOT}items/${materialId}.json`, 'material_item');
}

/** 仅创建 public_pool/materials/{items,assets,cache} 骨架；不下载、不写正文。 */
export async function ensureMaterialsSkeleton(root: string): Promise<void> {
  for (const relative of ['items', 'assets', 'cache']) {
    const absolute = resolveWorkspacePath(root, `${MATERIALS_ROOT}${relative}`, 'materials_root');
    await mkdir(absolute, { recursive: true });
  }
}
export function materialAssetDirPath(root: string, materialId: string): string {
  if (!MATERIAL_ID_PATTERN.test(materialId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'material_id 非法', {
      remediation: '使用 m_<8hex>',
      details: { field: 'material_id' },
    });
  }
  return resolveWorkspacePath(
    root,
    `${MATERIALS_ROOT}assets/${materialId}`,
    'material_asset',
  );
}

export function materialAssetPath(
  root: string,
  materialId: string,
  filename: string,
): string {
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(filename) || filename === '.' || filename === '..') {
    throw new MdeskError('MD_PATH_INVALID', '素材文件名非法', {
      remediation: '使用 basename 形式的文件名',
      details: { field: 'asset_filename' },
    });
  }
  return resolveWorkspacePath(
    root,
    `${MATERIALS_ROOT}assets/${materialId}/${filename}`,
    'material_asset',
  );
}

export function materialCachePath(root: string, materialId: string): string {
  if (!MATERIAL_ID_PATTERN.test(materialId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'material_id 非法', {
      remediation: '使用 m_<8hex>',
      details: { field: 'material_id' },
    });
  }
  return resolveWorkspacePath(
    root,
    `${MATERIALS_ROOT}cache/${materialId}`,
    'material_cache',
  );
}
