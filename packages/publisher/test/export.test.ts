import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePublishTask, type PublishTask } from '@mediadesk/core';
import {
  EXPORT_PACKAGE_FILES,
  createFixtureAdapter,
  exportPackage,
  validateExportPackage,
} from '../src/index.js';
import type { AdapterPrepareInput } from '../src/types.js';

const NOW = () => new Date('2026-12-07T00:00:00.000Z');

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  bytes.writeUInt32BE(0x89504e47, 0);
  bytes.writeUInt32BE(0x0d0a1a0a, 4);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes;
}

async function makeWorkspace(accountId: string): Promise<{
  root: string;
  mediaDir: string;
  videoPath: string;
  cover16x9Path: string;
  cover3x4Path: string;
}> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-pub3-'));
  const mediaDir = await mkdtemp(join(tmpdir(), 'mdesk-pub3-media-'));
  const videoPath = join(mediaDir, 'video.mp4');
  const cover16x9Path = join(mediaDir, 'cover-16x9.png');
  const cover3x4Path = join(mediaDir, 'cover-3x4.png');
  await writeFile(videoPath, 'video-bytes');
  await writeFile(cover16x9Path, png(1920, 1080));
  await writeFile(cover3x4Path, png(1080, 1440));
  return { root, mediaDir, videoPath, cover16x9Path, cover3x4Path };
}

function task(accountId: string, taskId = 'pt_11112222', platform: PublishTask['platform'] = 'xiaohongshu'): PublishTask {
  return parsePublishTask({
    schema_version: 1,
    task_id: taskId,
    platform,
    account_id: accountId,
    adapter: 'export_package',
    title: '小红书标题',
    body: '正文内容',
    tags: ['话题一', '话题二'],
    cover_16x9: 'media/cover-16x9.png',
    cover_3x4: 'media/cover-3x4.png',
    video: 'media/video.mp4',
    original: true,
    collection: null,
    section: null,
    schedule_at: '2026-12-07T08:00:00.000Z',
    timezone: 'Asia/Shanghai',
    content_hash: 'a'.repeat(64),
    idempotency_key: 'b'.repeat(64),
    status: 'queued',
    attempts: 0,
    max_attempts: 3,
    created_at: '2026-12-07T00:00:00.000Z',
    updated_at: '2026-12-07T00:00:00.000Z',
  });
}

function adapterInput(platform: 'xiaohongshu' | 'wechat_channels'): AdapterPrepareInput {
  return {
    platform,
    title: '标题',
    body: '正文',
    tags: [],
    video: 'media/v.mp4',
    cover16x9: 'media/16.png',
    cover3x4: 'media/34.png',
    original: false,
    collection: null,
    section: null,
    scheduleAt: '',
    timezone: 'Asia/Shanghai',
    idempotencyKey: 'task-key',
  };
}

describe('导出包（PUB3）', () => {
  it('输出到 workspaces/{acc}/exports/{task_id}；双封面尺寸/内容/README/校验和完整', async () => {
    const ws = await makeWorkspace('acc_a');
    try {
      const result = await exportPackage({
        task: task('acc_a'),
        root: ws.root,
        videoPath: ws.videoPath,
        cover16x9Path: ws.cover16x9Path,
        cover3x4Path: ws.cover3x4Path,
      });
      expect(result.exportDir).toContain(join('workspaces', 'acc_a', 'exports', 'pt_11112222'));
      expect(result.files).toEqual([...EXPORT_PACKAGE_FILES]);
      for (const file of EXPORT_PACKAGE_FILES) {
        expect((await stat(join(result.exportDir, file))).isFile()).toBe(true);
      }
      const manifest = await validateExportPackage(result.exportDir);
      expect(manifest.manual_only).toBe(true);
      expect(manifest.checksums.map((entry) => entry.file)).toEqual([
        'video.mp4',
        'cover-16x9.png',
        'cover-3x4.png',
      ]);
      const content = JSON.parse(
        await readFile(join(result.exportDir, 'content.json'), 'utf8'),
      ) as { title: string; body: string; tags: string[] };
      expect(content).toMatchObject({ title: '小红书标题', body: '正文内容', tags: ['话题一', '话题二'] });
      const readme = await readFile(join(result.exportDir, 'README.md'), 'utf8');
      expect(readme).toContain('无公开个人发布 API，请人工上传');
      expect(readme).toContain('不支持自动发布');
    } finally {
      await rm(ws.root, { recursive: true, force: true });
      await rm(ws.mediaDir, { recursive: true, force: true });
    }
  });

  it('封面尺寸不符拒绝；缺视频拒绝', async () => {
    const ws = await makeWorkspace('acc_a');
    try {
      await writeFile(ws.cover16x9Path, png(100, 100));
      const badSize = await exportPackage({
        task: task('acc_a'),
        root: ws.root,
        videoPath: ws.videoPath,
        cover16x9Path: ws.cover16x9Path,
        cover3x4Path: ws.cover3x4Path,
      }).catch((error: unknown) => error);
      expect(badSize).toMatchObject({ code: 'MD_PUBLISH_EXPORT_FAILED' });
      expect((badSize as { message: string }).message).toContain('尺寸');

      await rm(ws.videoPath);
      const missing = await exportPackage({
        task: task('acc_a'),
        root: ws.root,
        videoPath: ws.videoPath,
        cover16x9Path: ws.cover16x9Path,
        cover3x4Path: ws.cover3x4Path,
      }).catch((error: unknown) => error);
      expect(missing).toMatchObject({ code: 'MD_PUBLISH_MEDIA_MISSING' });
    } finally {
      await rm(ws.root, { recursive: true, force: true });
      await rm(ws.mediaDir, { recursive: true, force: true });
    }
  });

  it('完整性校验：缺文件/损坏 manifest 拒绝', async () => {
    const ws = await makeWorkspace('acc_a');
    try {
      const result = await exportPackage({
        task: task('acc_a'),
        root: ws.root,
        videoPath: ws.videoPath,
        cover16x9Path: ws.cover16x9Path,
        cover3x4Path: ws.cover3x4Path,
      });
      await rm(join(result.exportDir, 'tags.json'));
      expect(await validateExportPackage(result.exportDir).catch((error: unknown) => error)).toMatchObject({
        code: 'MD_PUBLISH_EXPORT_FAILED',
      });
      await writeFile(join(result.exportDir, 'tags.json'), '[]\n');
      await writeFile(join(result.exportDir, 'manifest.json'), '{}\n');
      expect(await validateExportPackage(result.exportDir).catch((error: unknown) => error)).toMatchObject({
        code: 'MD_PUBLISH_EXPORT_FAILED',
      });
    } finally {
      await rm(ws.root, { recursive: true, force: true });
      await rm(ws.mediaDir, { recursive: true, force: true });
    }
  });

  it('跨账号隔离：A/B 各自导出到自己的 exports 目录', async () => {
    const ws = await makeWorkspace('acc_a');
    try {
      const a = await exportPackage({
        task: task('acc_a', 'pt_11112222'),
        root: ws.root,
        videoPath: ws.videoPath,
        cover16x9Path: ws.cover16x9Path,
        cover3x4Path: ws.cover3x4Path,
      });
      const b = await exportPackage({
        task: task('acc_b', 'pt_33334444'),
        root: ws.root,
        videoPath: ws.videoPath,
        cover16x9Path: ws.cover16x9Path,
        cover3x4Path: ws.cover3x4Path,
      });
      expect(a.exportDir).toContain(join('workspaces', 'acc_a', 'exports'));
      expect(a.exportDir).not.toContain(join('workspaces', 'acc_b'));
      expect(b.exportDir).toContain(join('workspaces', 'acc_b', 'exports'));
      expect((await stat(a.exportDir)).isDirectory()).toBe(true);
      expect((await stat(b.exportDir)).isDirectory()).toBe(true);
    } finally {
      await rm(ws.root, { recursive: true, force: true });
      await rm(ws.mediaDir, { recursive: true, force: true });
    }
  });
});

describe('小红书/视频号人工发布标记', () => {
  it('prepare 明示无公开个人发布 API；publish 返回 MD_PUBLISH_MANUAL_ONLY', async () => {
    for (const platform of ['xiaohongshu', 'wechat_channels'] as const) {
      const adapter = createFixtureAdapter({ platform });
      const prepared = await adapter.prepare(adapterInput(platform));
      expect(prepared.warnings.join(' ')).toContain('无公开个人发布 API，请人工上传');
      const error = await adapter.publish(adapterInput(platform)).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_PUBLISH_MANUAL_ONLY' });
      expect((error as { message: string }).message).toContain('请人工上传');
    }
  });
});
