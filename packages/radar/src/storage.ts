import { mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  MdeskError,
  RADAR_ITEM_ID_PATTERN,
  isAccountId,
  resolveWorkspacePath,
} from '@mediadesk/core';

export const RADAR_ROOT = 'public_pool/radar/';

export function createRadarItemId(url: string, contentHash: string): string {
  const digest = createHash('sha256')
    .update(`${url}\n${contentHash}`, 'utf8')
    .digest('hex')
    .slice(0, 8);
  return `r_${digest}`;
}

export function radarItemPath(root: string, radarItemId: string): string {
  if (!RADAR_ITEM_ID_PATTERN.test(radarItemId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'radar_item_id 非法', {
      remediation: '使用 r_<8hex>',
      details: { field: 'radar_item_id' },
    });
  }
  return resolveWorkspacePath(root, `${RADAR_ROOT}items/${radarItemId}.json`, 'radar_item');
}

export function radarTopicPath(root: string, accountId: string, topicId: string): string;
/** @deprecated 兼容旧的无账号路径；新代码必须传 accountId。 */
export function radarTopicPath(root: string, topicId: string): string;
export function radarTopicPath(root: string, accountId: string, topicId?: string): string {
  if (topicId === undefined) {
    if (!RADAR_ITEM_ID_PATTERN.test(accountId)) {
      throw new MdeskError('MD_SCHEMA_INVALID', 'topic_id 非法', {
        remediation: '使用 r_<8hex>',
        details: { field: 'topic_id' },
      });
    }
    return resolveWorkspacePath(root, `${RADAR_ROOT}topics/${accountId}.json`, 'radar_topic');
  }
  if (!RADAR_ITEM_ID_PATTERN.test(topicId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'topic_id 非法', {
      remediation: '使用 r_<8hex>',
      details: { field: 'topic_id' },
    });
  }
  if (!isAccountId(accountId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'account_id 非法', {
      remediation: '使用平台账号 ID',
      details: { field: 'account_id' },
    });
  }
  return resolveWorkspacePath(
    root,
    `${RADAR_ROOT}topics/${accountId}/${topicId}.json`,
    'radar_topic',
  );
}

export async function ensureRadarSkeleton(root: string): Promise<void> {
  for (const child of ['items', 'topics']) {
    const absolute = resolveWorkspacePath(root, `${RADAR_ROOT}${child}`, 'radar_root');
    await mkdir(absolute, { recursive: true });
  }
}
