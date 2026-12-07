import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PUBLISH_DEFAULT_TITLE_LIMITS,
  PUBLISH_PLATFORM_LABELS,
  resolveAccountPath,
  resolveSheetPath,
  type PublishTask,
} from '@mediadesk/core';
import {
  exportPackage,
  validateExportPackage,
  type ExportManifest,
} from './export.js';
import { publishCapabilityFor } from './capabilities.js';
import {
  publishError,
  PUBLISH_EXPORT_FAILED,
  PUBLISH_MEDIA_MISSING,
  PUBLISH_TITLE_LIMIT,
} from './errors.js';

/**
 * 导出编排（V22-PUB3）：按 publish task 生成导出包，幂等（同 task_id 已存在则返回既有，不覆盖）。
 * 标题超限 / 缺封面 / 缺视频 → 中文原因拒绝；路径经 path-guard；导出包不含密钥。
 */
export interface ExportTaskOptions {
  root: string;
  task: PublishTask;
  /** 覆盖标题上限（默认 PUBLISH_DEFAULT_TITLE_LIMITS）。 */
  titleLimit?: number;
  now?: () => Date;
}

export interface ExportTaskResult {
  exportDir: string;
  /** 工作区相对导出目录（UI 展示用）。 */
  relativeDir: string;
  files: string[];
  checksum: string;
  /** 命中既有导出包（未覆盖）。 */
  reused: boolean;
  manifest: ExportManifest;
}

async function assertFile(absolute: string, field: string, label: string): Promise<void> {
  const metadata = await stat(absolute).catch(() => undefined);
  if (metadata?.isFile() !== true) {
    throw publishError(PUBLISH_MEDIA_MISSING, `缺少${label}：${field}`, {
      remediation: '先生成成片与 16:9 / 3:4 双封面后再导出',
      details: { field },
    });
  }
}

/** 校验标题/媒体并按需生成导出包（幂等）。 */
export async function exportTask(options: ExportTaskOptions): Promise<ExportTaskResult> {
  const { task } = options;
  if (task.account_id === undefined) {
    throw publishError(PUBLISH_EXPORT_FAILED, '导出需要任务归属账号（跨账号隔离）', {
      details: { task_id: task.task_id },
    });
  }
  const capability = publishCapabilityFor(task.platform);
  const limit = options.titleLimit ?? PUBLISH_DEFAULT_TITLE_LIMITS[task.platform];
  const titleLength = Array.from(task.title).length;
  if (titleLength > limit) {
    throw publishError(
      PUBLISH_TITLE_LIMIT,
      `${PUBLISH_PLATFORM_LABELS[task.platform]}标题超过 ${String(limit)} 字（当前 ${String(titleLength)} 字）`,
      {
        remediation: `缩短标题到 ${String(limit)} 字以内后重新导出`,
        details: { platform: task.platform, length: titleLength, limit },
      },
    );
  }

  const exportDir = resolveAccountPath(
    options.root,
    task.account_id,
    `exports/${task.task_id}`,
    'publish_export',
  );
  const relativeDir = `workspaces/${task.account_id}/exports/${task.task_id}`;

  // 幂等：已存在完整导出包 → 校验后直接返回，不覆盖（含人工修改的 README 等）。
  const existing = await stat(join(exportDir, 'manifest.json')).catch(() => undefined);
  if (existing?.isFile() === true) {
    const manifest = await validateExportPackage(exportDir);
    return {
      exportDir,
      relativeDir,
      files: [...manifest.files],
      checksum: manifest.checksum,
      reused: true,
      manifest,
    };
  }

  // 媒体经 path-guard 解析为绝对路径后校验存在性（拒绝越界/缺失）。
  const resolveMedia = (relativePath: string, label: string): string =>
    task.sheet_id === undefined
      ? resolveAccountPath(options.root, task.account_id as string, relativePath, label)
      : resolveSheetPath(options.root, task.account_id as string, task.sheet_id, relativePath, label);
  const videoPath = resolveMedia(task.video, 'publish_video');
  const cover16x9Path = resolveMedia(task.cover_16x9, 'publish_cover16x9');
  const cover3x4Path = resolveMedia(task.cover_3x4, 'publish_cover3x4');
  await assertFile(videoPath, task.video, '视频');
  await assertFile(cover16x9Path, task.cover_16x9, '16:9 封面');
  await assertFile(cover3x4Path, task.cover_3x4, '3:4 封面');
  void capability;

  const result = await exportPackage({
    task,
    root: options.root,
    videoPath,
    cover16x9Path,
    cover3x4Path,
  });
  const manifest = await validateExportPackage(result.exportDir);
  return {
    exportDir: result.exportDir,
    relativeDir,
    files: result.files,
    checksum: result.checksum,
    reused: false,
    manifest,
  };
}

/** 读取既有导出包（UI 预览/下载前）；不存在返回 null。 */
export async function readExportManifest(
  root: string,
  accountId: string,
  taskId: string,
): Promise<ExportManifest | null> {
  const exportDir = resolveAccountPath(root, accountId, `exports/${taskId}`, 'publish_export');
  const existing = await stat(join(exportDir, 'manifest.json')).catch(() => undefined);
  if (existing?.isFile() !== true) {
    return null;
  }
  return validateExportPackage(exportDir);
}

/** 导出包内文本预览（标题/描述），供“复制文案”；不读视频二进制。 */
export async function readExportText(
  root: string,
  accountId: string,
  taskId: string,
): Promise<{ title: string; description: string } | null> {
  const exportDir = resolveAccountPath(root, accountId, `exports/${taskId}`, 'publish_export');
  try {
    const title = (await readFile(join(exportDir, 'title.txt'), 'utf8')).trim();
    const description = (await readFile(join(exportDir, 'description.txt'), 'utf8')).trim();
    return { title, description };
  } catch {
    return null;
  }
}
