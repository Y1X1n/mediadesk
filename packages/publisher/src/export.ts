import { createHash } from 'node:crypto';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  PUBLISH_PLATFORM_LABELS,
  atomicWriteFile,
  atomicWriteJson,
  type PublishTask,
} from '@mediadesk/core';
import { publishError, PUBLISH_EXPORT_FAILED, PUBLISH_MEDIA_MISSING } from './errors.js';

export const EXPORT_PACKAGE_FILES = [
  'manifest.json',
  'video.mp4',
  'cover-16x9.png',
  'cover-3x4.png',
  'title.txt',
  'description.txt',
  'tags.json',
  'README.md',
  'checksums.sha256',
] as const;

export interface ExportPackageResult {
  exportDir: string;
  files: string[];
  checksum: string;
}

async function hashFile(path: string): Promise<string> {
  const { createReadStream } = await import('node:fs');
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });
  return hash.digest('hex');
}

async function copyChecked(source: string, target: string, field: string): Promise<void> {
  const metadata = await stat(source).catch(() => undefined);
  if (metadata?.isFile() !== true) {
    throw publishError(PUBLISH_MEDIA_MISSING, `导出缺少媒体：${field}`, {
      details: { field, path: source },
    });
  }
  await copyFile(source, target);
}

/**
 * 生成导出包（export-{task_id}/）：manifest/video/双封面/标题/描述/标签/platforms/README/checksums。
 * 只复制本地授权文件；不含密钥；人工发布步骤写 README。
 */
export async function exportPackage(options: {
  task: PublishTask;
  baseDir: string;
  /** 本地源文件绝对路径（由调用方经 path-guard 解析）。 */
  videoPath: string;
  cover16x9Path: string;
  cover3x4Path: string;
}): Promise<ExportPackageResult> {
  const { task } = options;
  const exportDir = join(options.baseDir, `export-${task.task_id}`);
  try {
    await mkdir(join(exportDir, 'platforms'), { recursive: true });
    await copyChecked(options.videoPath, join(exportDir, 'video.mp4'), 'video');
    await copyChecked(options.cover16x9Path, join(exportDir, 'cover-16x9.png'), 'cover_16x9');
    await copyChecked(options.cover3x4Path, join(exportDir, 'cover-3x4.png'), 'cover_3x4');

    await atomicWriteFile(join(exportDir, 'title.txt'), `${task.title}\n`);
    await atomicWriteFile(join(exportDir, 'description.txt'), `${task.body}\n`);
    await atomicWriteJson(join(exportDir, 'tags.json'), task.tags);
    await atomicWriteJson(join(exportDir, 'platforms', `${task.platform}.json`), {
      platform: task.platform,
      label: PUBLISH_PLATFORM_LABELS[task.platform],
      title: task.title,
      original: task.original,
      collection: task.collection ?? null,
      section: task.section ?? null,
      schedule_at: task.schedule_at,
      timezone: task.timezone,
      idempotency_key: task.idempotency_key,
    });

    const checksums: Array<{ file: string; sha256: string; bytes: number }> = [];
    for (const file of ['video.mp4', 'cover-16x9.png', 'cover-3x4.png']) {
      const path = join(exportDir, file);
      const metadata = await stat(path);
      checksums.push({ file, sha256: await hashFile(path), bytes: metadata.size });
    }
    const checksum = createHash('sha256')
      .update(checksums.map((entry) => `${entry.file}:${entry.sha256}`).join('\n'))
      .digest('hex');

    const manifest = {
      schema_version: 1,
      task_id: task.task_id,
      platform: task.platform,
      label: PUBLISH_PLATFORM_LABELS[task.platform],
      title: task.title,
      tags: task.tags,
      original: task.original,
      collection: task.collection ?? null,
      section: task.section ?? null,
      schedule_at: task.schedule_at,
      timezone: task.timezone,
      content_hash: task.content_hash,
      idempotency_key: task.idempotency_key,
      checksums,
      checksum,
    };
    await atomicWriteJson(join(exportDir, 'manifest.json'), manifest);

    const readme = [
      `# 导出包：${PUBLISH_PLATFORM_LABELS[task.platform]}`,
      '',
      `- 标题：${task.title}`,
      `- 计划发布时间：${task.schedule_at}（${task.timezone}）`,
      `- 原创声明：${task.original ? '是' : '否'}`,
      `- 合集/分区：${task.collection ?? '无'} / ${task.section ?? '无'}`,
      '',
      '## 人工发布步骤',
      '',
      `1. 打开${PUBLISH_PLATFORM_LABELS[task.platform]}官方创作者后台；`,
      '2. 上传 video.mp4；',
      '3. 上传 cover-16x9.png / cover-3x4.png（按平台要求选择）；',
      '4. 粘贴 title.txt 与 description.txt，导入 tags.json；',
      '5. 按 platforms/ 下 JSON 设置原创/合集/分区与定时；',
      '6. 发布后在本产品标记完成。',
      '',
      '> 本导出包不含密钥，不调用平台 API；禁止网页自动化代发。',
    ].join('\n');
    await atomicWriteFile(join(exportDir, 'README.md'), `${readme}\n`);
    await atomicWriteFile(
      join(exportDir, 'checksums.sha256'),
      `${checksums.map((entry) => `${entry.sha256}  ${entry.file}`).join('\n')}\n`,
    );

    return {
      exportDir,
      files: EXPORT_PACKAGE_FILES.map((file) => file),
      checksum,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('导出缺少媒体')) {
      throw error;
    }
    throw publishError(PUBLISH_EXPORT_FAILED, '导出包生成失败', {
      cause: error,
      details: { task_id: task.task_id, dir: basename(exportDir) },
    });
  }
}
