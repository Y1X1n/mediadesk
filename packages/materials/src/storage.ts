import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import {
  MATERIAL_ID_PATTERN,
  MdeskError,
  isPathStrictlyInside,
  resolveWorkspacePath,
} from '@mediadesk/core';

export const MATERIALS_ROOT = 'public_pool/materials/';

function escapeError(label: string, reason: string): MdeskError {
  return new MdeskError('MD_PATH_ESCAPE', '素材路径包含符号链接/junction 或逃逸', {
    remediation: '将 public_pool/materials 恢复为工作区内的真实目录',
    details: { field: label, reason },
  });
}

function realpathNearest(path: string): string {
  let current = path;
  for (;;) {
    const metadata = lstatSync(current, { throwIfNoEntry: false });
    if (metadata !== undefined && !metadata.isSymbolicLink()) {
      return realpathSync(current);
    }
    const parent = join(current, '..');
    if (parent === current) {
      throw new MdeskError('MD_PATH_INVALID', '无法解析素材路径', {
        details: { field: 'materials_path' },
      });
    }
    current = parent;
  }
}

/**
 * public_pool/materials 根与候选：逐段 lstat 拒绝链接（含悬空），
 * 并对 root/public_pool/materials/候选做真实路径严格包含。
 */
function assertMaterialsPathSafe(root: string, target: string): void {
  const rootAbs = resolve(root);
  const rootMeta = lstatSync(rootAbs, { throwIfNoEntry: false });
  if (rootMeta === undefined || !rootMeta.isDirectory() || rootMeta.isSymbolicLink()) {
    throw new MdeskError('MD_PATH_INVALID', '工作区根必须是真实目录', {
      details: { field: 'root' },
    });
  }
  const realRoot = realpathSync(rootAbs);
  const materialsRoot = join(rootAbs, 'public_pool', 'materials');
  const rel = relative(materialsRoot, target);
  if (rel.startsWith('..') || rel.startsWith(`..${sep}`) || rel === '..') {
    throw escapeError('materials_path', 'outside_materials_root');
  }
  const segments = ['public_pool', 'materials', ...rel.split(sep).filter(Boolean)];
  let current = rootAbs;
  for (const [index, segment] of segments.entries()) {
    const next = join(current, segment);
    const metadata = lstatSync(next, { throwIfNoEntry: false });
    if (metadata === undefined) {
      break;
    }
    if (metadata.isSymbolicLink()) {
      throw escapeError('materials_path', 'symlink');
    }
    if (index < segments.length - 1 && !metadata.isDirectory()) {
      throw new MdeskError('MD_PATH_INVALID', '素材路径父级必须是真实目录', {
        details: { field: 'materials_path' },
      });
    }
    current = next;
  }
  const materialsMeta = lstatSync(materialsRoot, { throwIfNoEntry: false });
  if (materialsMeta !== undefined) {
    const realMaterials = realpathSync(materialsRoot);
    if (!isPathStrictlyInside(realRoot, realMaterials)) {
      throw escapeError('materials_root', 'materials_outside_root');
    }
    const realTarget = realpathNearest(target);
    if (!isPathStrictlyInside(realMaterials, realTarget) && realTarget !== realMaterials) {
      throw escapeError('materials_path', 'target_outside_materials');
    }
  } else {
    const realNearest = realpathNearest(target);
    if (!(realNearest === realRoot || isPathStrictlyInside(realRoot, realNearest))) {
      throw escapeError('materials_path', 'target_outside_root');
    }
  }
}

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
  const target = resolveWorkspacePath(
    root,
    `${MATERIALS_ROOT}items/${materialId}.json`,
    'material_item',
  );
  assertMaterialsPathSafe(root, target);
  return target;
}

/** 仅创建 public_pool/materials/{items,assets,cache} 骨架；不下载、不写正文。 */
export async function ensureMaterialsSkeleton(root: string): Promise<void> {
  for (const child of ['items', 'assets', 'cache']) {
    const absolute = resolveWorkspacePath(root, `${MATERIALS_ROOT}${child}`, 'materials_root');
    assertMaterialsPathSafe(root, absolute);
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
