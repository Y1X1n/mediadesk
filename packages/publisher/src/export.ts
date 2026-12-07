import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import {
  PUBLISH_PLATFORM_LABELS,
  PUBLISH_PLATFORMS,
  MdeskError,
  atomicWriteFile,
  atomicWriteJson,
  resolveAccountPath,
  type PublishTask,
} from '@mediadesk/core';
import { isManualOnlyPlatform } from './adapters.js';
import { publishError, PUBLISH_EXPORT_FAILED, PUBLISH_MEDIA_MISSING } from './errors.js';

export const EXPORT_PACKAGE_FILES = [
  'manifest.json',
  'video.mp4',
  'cover-16x9.png',
  'cover-3x4.png',
  'content.json',
  'title.txt',
  'description.txt',
  'tags.json',
  'README.md',
  'checksums.sha256',
] as const;

/** 导出包封面尺寸（与 packages/cover 模板一致）。 */
export const EXPORT_COVER_DIMENSIONS = {
  cover16x9: { width: 1920, height: 1080 },
  cover3x4: { width: 1080, height: 1440 },
} as const;

const manifestSchema = z
  .object({
    schema_version: z.literal(1),
    task_id: z.string().regex(/^pt_[a-f0-9]{8}$/),
    platform: z.enum(PUBLISH_PLATFORMS),
    label: z.string().min(1),
    title: z.string().min(1).max(300),
    tags: z.array(z.string().min(1).max(40)).max(30),
    original: z.boolean(),
    collection: z.string().max(100).nullable(),
    section: z.string().max(100).nullable(),
    schedule_at: z.string().min(1),
    timezone: z.string().min(1).max(64),
    content_hash: z.string().min(1),
    idempotency_key: z.string().min(1),
    files: z.array(z.string()).min(1),
    checksums: z
      .array(
        z.object({
          file: z.string().min(1),
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
          bytes: z.number().int().min(1),
        }),
      )
      .min(3),
    checksum: z.string().regex(/^[a-f0-9]{64}$/),
    manual_only: z.boolean(),
  })
  .strict();

export type ExportManifest = z.infer<typeof manifestSchema>;

export interface ExportPackageResult {
  exportDir: string;
  files: string[];
  checksum: string;
}

export interface ExportPackageOptions {
  task: PublishTask;
  /** 兼容旧调用：输出到 baseDir/export-{task_id}/。 */
  baseDir?: string;
  /** 新入口：输出到 workspaces/{account_id}/exports/{task_id}/（经路径守卫）。 */
  root?: string;
  /** 本地源文件绝对路径（由调用方经 path-guard 解析）。 */
  videoPath: string;
  cover16x9Path: string;
  cover3x4Path: string;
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

/** 读取 PNG IHDR 尺寸；非 PNG/尺寸非法由完整性校验拒绝。 */
export async function readPngSize(path: string): Promise<{ width: number; height: number }> {
  const bytes = await readFile(path);
  if (
    bytes.length < 24 ||
    bytes.readUInt32BE(0) !== 0x89504e47 ||
    bytes.readUInt32BE(4) !== 0x0d0a1a0a ||
    bytes.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    throw publishError(PUBLISH_EXPORT_FAILED, '封面不是合法 PNG', {
      details: { path },
    });
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function assertCoverDimensions(
  path: string,
  expected: { width: number; height: number },
  label: string,
): Promise<void> {
  const actual = await readPngSize(path);
  if (actual.width !== expected.width || actual.height !== expected.height) {
    throw publishError(PUBLISH_EXPORT_FAILED, `${label} 尺寸不符合 ${String(expected.width)}×${String(expected.height)}`, {
      remediation: '按平台规格重新生成 16:9（1920×1080）与 3:4（1080×1440）封面',
      details: { label, actual, expected },
    });
  }
}

/** 完整性校验：文件存在、封面尺寸、manifest JSON schema、校验和一致。 */
export async function validateExportPackage(exportDir: string): Promise<ExportManifest> {
  for (const file of EXPORT_PACKAGE_FILES) {
    const metadata = await stat(join(exportDir, file)).catch(() => undefined);
    if (metadata?.isFile() !== true) {
      throw publishError(PUBLISH_EXPORT_FAILED, `导出包缺少文件：${file}`, {
        details: { file, dir: basename(exportDir) },
      });
    }
  }
  await assertCoverDimensions(
    join(exportDir, 'cover-16x9.png'),
    EXPORT_COVER_DIMENSIONS.cover16x9,
    'cover-16x9.png',
  );
  await assertCoverDimensions(
    join(exportDir, 'cover-3x4.png'),
    EXPORT_COVER_DIMENSIONS.cover3x4,
    'cover-3x4.png',
  );
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(exportDir, 'manifest.json'), 'utf8')) as unknown;
  } catch (error) {
    throw publishError(PUBLISH_EXPORT_FAILED, 'manifest.json 非法', { cause: error });
  }
  const manifest = manifestSchema.safeParse(raw);
  if (!manifest.success) {
    throw publishError(PUBLISH_EXPORT_FAILED, 'manifest.json 不符合导出包 schema', {
      details: { issues: manifest.error.issues.map((issue) => issue.path.join('.')) },
    });
  }
  for (const entry of manifest.data.checksums) {
    const actual = await hashFile(join(exportDir, entry.file));
    if (actual !== entry.sha256) {
      throw publishError(PUBLISH_EXPORT_FAILED, `导出包校验和不一致：${entry.file}`, {
        details: { file: entry.file },
      });
    }
  }
  return manifest.data;
}

/**
 * 生成导出包：视频 + 16:9/3:4 双封面 + 标题/正文/话题 + README + 校验和。
 * 提供 root 时输出到 `workspaces/{account_id}/exports/{task_id}/` 并走账号路径守卫；
 * baseDir 仅保留给旧调用/测试，输出 `export-{task_id}/`。
 */
export async function exportPackage(options: ExportPackageOptions): Promise<ExportPackageResult> {
  const { task } = options;
  const exportDir =
    options.root === undefined
      ? join(options.baseDir ?? '.', `export-${task.task_id}`)
      : task.account_id === undefined
        ? (() => {
            throw publishError(PUBLISH_EXPORT_FAILED, '导出包需要 task.account_id（跨账号隔离）', {
              details: { task_id: task.task_id },
            });
          })()
        : resolveAccountPath(options.root, task.account_id, `exports/${task.task_id}`, 'publish_export');
  try {
    await mkdir(join(exportDir, 'platforms'), { recursive: true });
    await copyChecked(options.videoPath, join(exportDir, 'video.mp4'), 'video');
    await copyChecked(options.cover16x9Path, join(exportDir, 'cover-16x9.png'), 'cover_16x9');
    await copyChecked(options.cover3x4Path, join(exportDir, 'cover-3x4.png'), 'cover_3x4');

    await atomicWriteJson(join(exportDir, 'content.json'), {
      title: task.title,
      body: task.body,
      tags: task.tags,
      platform: task.platform,
    });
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
      manual_only: isManualOnlyPlatform(task.platform),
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

    const manifest: ExportManifest = {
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
      files: [...EXPORT_PACKAGE_FILES],
      checksums,
      checksum,
      manual_only: isManualOnlyPlatform(task.platform),
    };
    await atomicWriteJson(join(exportDir, 'manifest.json'), manifest);

    const manualOnly = isManualOnlyPlatform(task.platform);
    const readme = [
      `# 导出包：${PUBLISH_PLATFORM_LABELS[task.platform]}`,
      '',
      `- 标题：${task.title}`,
      `- 计划发布时间：${task.schedule_at}（${task.timezone}）`,
      `- 原创声明：${task.original ? '是' : '否'}`,
      `- 合集/分区：${task.collection ?? '无'} / ${task.section ?? '无'}`,
      ...(manualOnly ? ['- **发布方式：无公开个人发布 API，请人工上传**'] : []),
      '',
      '## 人工发布步骤',
      '',
      `1. 打开${PUBLISH_PLATFORM_LABELS[task.platform]}官方创作者后台；`,
      '2. 上传 video.mp4；',
      '3. 上传 cover-16x9.png / cover-3x4.png（按平台要求选择）；',
      '4. 粘贴 title.txt 与 description.txt，导入 tags.json / content.json；',
      '5. 按 platforms/ 下 JSON 设置原创/合集/分区与定时；',
      '6. 发布后在本产品标记完成。',
      '',
      manualOnly
        ? '> 该平台无公开个人发布 API，请人工上传；本导出包不调用平台 API，不支持自动发布。'
        : '> 本导出包不含密钥，不调用平台 API；禁止网页自动化代发。',
    ].join('\n');
    await atomicWriteFile(join(exportDir, 'README.md'), `${readme}\n`);
    await atomicWriteFile(
      join(exportDir, 'checksums.sha256'),
      `${checksums.map((entry) => `${entry.sha256}  ${entry.file}`).join('\n')}\n`,
    );

    await validateExportPackage(exportDir);
    return {
      exportDir,
      files: [...EXPORT_PACKAGE_FILES],
      checksum,
    };
  } catch (error) {
    if (
      error instanceof MdeskError &&
      (error.code === 'MD_PUBLISH_MEDIA_MISSING' ||
        error.code === 'MD_PUBLISH_EXPORT_FAILED' ||
        error.code === 'MD_PATH_ESCAPE' ||
        error.code === 'MD_ACC_INVALID_ID')
    ) {
      throw error;
    }
    throw publishError(PUBLISH_EXPORT_FAILED, '导出包生成失败', {
      cause: error,
      details: { task_id: task.task_id, dir: basename(exportDir) },
    });
  }
}
