import { lstat, mkdir, realpath } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  MdeskError,
  RADAR_ITEM_ID_PATTERN,
  isAccountId,
  isPathStrictlyInside,
  resolveWorkspacePath,
} from '@mediadesk/core';
import { radarError, RADAR_STORE_INVALID } from './errors.js';
import { RADAR_ROOT } from './storage.js';

function escapeError(label: string, reason: string): MdeskError {
  return new MdeskError('MD_PATH_ESCAPE', `雷达路径逃逸（${label}）`, {
    remediation: '移除 public_pool/radar 下的符号链接/junction，使用真实目录',
    details: { field: label, reason },
  });
}

function radarRootAbs(root: string): string {
  return resolve(root, 'public_pool', 'radar');
}

function insideOrEqual(parent: string, child: string): boolean {
  const normalizedParent = resolve(parent);
  const normalizedChild = resolve(child);
  if (normalizedChild === normalizedParent) {
    return true;
  }
  const prefix = normalizedParent.endsWith(sep) ? normalizedParent : `${normalizedParent}${sep}`;
  return normalizedChild.startsWith(prefix);
}

/**
 * 逐段 lstat 拒绝链接；目录必须存在且真实路径位于 `public_pool/radar` 内，
 * 且不得落在 `workspaces/` 下（防止 junction 指向其他账号）。
 * 缺失时返回 undefined（由调用方决定是否创建/视为空）。
 */
async function realRadarDir(
  root: string,
  absolute: string,
  label: string,
): Promise<string | undefined> {
  const rootAbs = resolve(root);
  const targetAbs = resolve(absolute);
  if (!insideOrEqual(rootAbs, targetAbs)) {
    throw escapeError(label, 'outside_root');
  }
  const rel = relative(rootAbs, targetAbs).split(sep).filter((segment) => segment.length > 0);
  let current = rootAbs;
  for (const segment of rel) {
    const next = join(current, segment);
    const metadata = await lstat(next).catch(() => undefined);
    if (metadata === undefined) {
      return undefined;
    }
    if (metadata.isSymbolicLink()) {
      throw escapeError(label, 'segment_symlink');
    }
    if (!metadata.isDirectory()) {
      throw radarError(RADAR_STORE_INVALID, '雷达路径不是目录', {
        details: { field: label },
      });
    }
    current = next;
  }
  const realRoot = await realpath(rootAbs);
  const realTarget = await realpath(targetAbs);
  if (!insideOrEqual(realRoot, realTarget)) {
    throw escapeError(label, 'real_outside_root');
  }
  if (insideOrEqual(resolve(realRoot, 'workspaces'), realTarget)) {
    throw escapeError(label, 'real_inside_workspaces');
  }
  if (realTarget !== radarRootAbs(realRoot) && !isPathStrictlyInside(radarRootAbs(realRoot), realTarget)) {
    throw escapeError(label, 'real_outside_radar');
  }
  return realTarget;
}

/** 读取用：返回真实目录；不存在返回 undefined（不创建）。 */
export async function readRadarDir(
  root: string,
  relativePath: string,
  label = 'radar_dir',
): Promise<string | undefined> {
  const absolute = resolveWorkspacePath(root, relativePath, label);
  return realRadarDir(root, absolute, label);
}

/** 写入用：不存在则创建（逐段校验后再 mkdir），返回真实目录。 */
export async function ensureRadarDir(
  root: string,
  relativePath: string,
  label = 'radar_dir',
): Promise<string> {
  const absolute = resolveWorkspacePath(root, relativePath, label);
  const existing = await realRadarDir(root, absolute, label);
  if (existing !== undefined) {
    return existing;
  }
  await mkdir(absolute, { recursive: true });
  const created = await realRadarDir(root, absolute, label);
  if (created === undefined) {
    throw radarError(RADAR_STORE_INVALID, '无法创建雷达目录', { details: { field: label } });
  }
  return created;
}

/** 文件候选：父目录必须安全；文件本身不得是链接；真实路径必须在雷达根内。 */
export async function assertRadarFile(
  root: string,
  absolute: string,
  label: string,
  options: { mustExist: boolean },
): Promise<void> {
  const parent = await realRadarDir(root, dirname(resolve(absolute)), label);
  if (parent === undefined) {
    if (options.mustExist) {
      throw radarError(RADAR_STORE_INVALID, '雷达文件父目录不存在', {
        details: { field: label },
      });
    }
    return;
  }
  const metadata = await lstat(absolute).catch(() => undefined);
  if (metadata === undefined) {
    if (options.mustExist) {
      throw radarError(RADAR_STORE_INVALID, '雷达文件不存在', {
        details: { field: label },
      });
    }
    return;
  }
  if (metadata.isSymbolicLink()) {
    throw escapeError(label, 'file_symlink');
  }
  if (options.mustExist && !metadata.isFile()) {
    throw radarError(RADAR_STORE_INVALID, '雷达路径不是文件', { details: { field: label } });
  }
  const realRoot = await realpath(resolve(root));
  const realFile = await realpath(absolute);
  if (
    !insideOrEqual(realRoot, realFile) ||
    insideOrEqual(resolve(realRoot, 'workspaces'), realFile) ||
    !isPathStrictlyInside(radarRootAbs(realRoot), realFile)
  ) {
    throw escapeError(label, 'file_outside_radar');
  }
}

export async function ensureRadarItemsDir(root: string): Promise<string> {
  return ensureRadarDir(root, `${RADAR_ROOT}items`, 'radar_items');
}

export async function ensureRadarTopicsDir(root: string, accountId: string): Promise<string> {
  if (!isAccountId(accountId)) {
    throw radarError(RADAR_STORE_INVALID, 'account_id 非法', { details: { field: 'account_id' } });
  }
  return ensureRadarDir(root, `${RADAR_ROOT}topics/${accountId}`, 'radar_topics');
}

export async function readRadarTopicsDir(
  root: string,
  accountId: string,
): Promise<string | undefined> {
  if (!isAccountId(accountId)) {
    throw radarError(RADAR_STORE_INVALID, 'account_id 非法', { details: { field: 'account_id' } });
  }
  return readRadarDir(root, `${RADAR_ROOT}topics/${accountId}`, 'radar_topics');
}

export function assertRadarId(value: string, field: string): string {
  if (!RADAR_ITEM_ID_PATTERN.test(value)) {
    throw radarError(RADAR_STORE_INVALID, `${field} 非法`, { details: { field } });
  }
  return value;
}
