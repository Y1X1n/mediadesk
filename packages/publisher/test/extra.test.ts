import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PublishQueue,
  capabilityFor,
  createFixtureAdapter,
  exportPackage,
  type PublishTaskInput,
} from '../src/index.js';
import { parsePublishTask } from '@mediadesk/core';

const CONTENT = 'c'.repeat(64);
const NOW = () => new Date('2026-01-08T00:00:00.000Z');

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

function makeInput(overrides: Partial<PublishTaskInput> = {}): PublishTaskInput {
  return {
    platform: 'youtube',
    accountId: 'acc_extra',
    title: '补充标题',
    body: '正文',
    tags: ['标签'],
    video: 'media/video.mp4',
    cover16x9: 'media/16x9.png',
    cover3x4: 'media/3x4.png',
    original: true,
    scheduleAt: '2026-01-08T00:00:00.000Z',
    timezone: 'Asia/Shanghai',
    contentHash: CONTENT,
    ...overrides,
  };
}

async function makeQueue(): Promise<{
  appDir: string;
  queue: PublishQueue;
  mediaDir: string;
}> {
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-pub-extra-'));
  const mediaDir = await mkdtemp(join(tmpdir(), 'mdesk-pub-extra-media-'));
  const exists = new Set(['media/video.mp4', 'media/16x9.png', 'media/3x4.png']);
  return {
    appDir,
    mediaDir,
    queue: new PublishQueue({
      appDir,
      now: NOW,
      autoStart: false,
      fileExists: async (path) => exists.has(path),
    }),
  };
}

describe('补充分支：能力/适配器/队列边界', () => {
  it('official 平台被 none 覆盖显示不可用原因；非 official 默认导出', () => {
    const none = capabilityFor('youtube', { overrides: { youtube: { adapter: 'none' } } });
    expect(none.adapter).toBe('none');
    expect(none.unavailableReason).toContain('不可用');
    expect(capabilityFor('xiaohongshu').official).toBe(false);
    expect(capabilityFor('xiaohongshu').unavailableReason).toContain('导出包');
    expect(capabilityFor('youtube').unavailableReason).toBeUndefined();
    // official_api 在非 official 平台被降级
    expect(capabilityFor('xiaohongshu', { overrides: { xiaohongshu: { adapter: 'official_api' } } }).adapter).toBe(
      'export_package',
    );
    // 标题上限覆盖
    expect(capabilityFor('douyin', { titleLimits: { douyin: 12 } }).titleLimit).toBe(12);
    expect(capabilityFor('douyin', { overrides: { douyin: { titleLimit: 15 } } }).titleLimit).toBe(15);
  });

  it('fixture 适配器：none 拒绝、标题超限、prepare 警告、status', async () => {
    const none = createFixtureAdapter({ platform: 'youtube', kind: 'none' });
    await expect(
      none.prepare({
        platform: 'youtube', title: 't', body: 'b', tags: [], video: 'v', cover16x9: 'c', cover3x4: 'c',
        original: false, collection: null, section: null, scheduleAt: 'x', timezone: 'UTC', idempotencyKey: 'k',
      }),
    ).rejects.toMatchObject({ code: 'MD_PUBLISH_ADAPTER_UNAVAILABLE' });

    const limited = createFixtureAdapter({ platform: 'youtube', titleLimit: 4 });
    await expect(
      limited.prepare({
        platform: 'youtube', title: '12345', body: 'b', tags: [], video: 'v', cover16x9: 'c', cover3x4: 'c',
        original: false, collection: null, section: null, scheduleAt: 'x', timezone: 'UTC', idempotencyKey: 'k',
      }),
    ).rejects.toMatchObject({ code: 'MD_PUBLISH_TITLE_TOO_LONG' });

    const exportAdapter = createFixtureAdapter({ platform: 'xiaohongshu', kind: 'export_package' });
    const prepared = await exportAdapter.prepare({
      platform: 'xiaohongshu', title: '标题', body: 'b', tags: [], video: 'v', cover16x9: 'c', cover3x4: 'c',
      original: false, collection: null, section: null, scheduleAt: 'x', timezone: 'UTC', idempotencyKey: 'k',
    });
    expect(prepared.warnings.length).toBeGreaterThan(0);
    expect((await exportAdapter.status('fx_1')).status).toBe('published');

    // server 失败注入
    const server = createFixtureAdapter({ platform: 'youtube', failWith: 'server' });
    await expect(
      server.publish({
        platform: 'youtube', title: 't', body: 'b', tags: [], video: 'v', cover16x9: 'c', cover3x4: 'c',
        original: false, collection: null, section: null, scheduleAt: 'x', timezone: 'UTC', idempotencyKey: 'k',
      }),
    ).rejects.toMatchObject({ code: 'MD_PUBLISH_EXPORT_FAILED' });
  });

  it('runDue(onlyDue=false) 强制执行未来任务；readStatus 无 external_id 返回原状态', async () => {
    const { appDir, queue } = await makeQueue();
    try {
      const future = await queue.enqueue(
        makeInput({ title: '未来', scheduleAt: '2026-06-01T00:00:00.000Z' }),
      );
      expect(await queue.runDue()).toHaveLength(0);
      const forced = await queue.runDue({ onlyDue: false });
      expect(forced).toHaveLength(1);
      expect(forced[0]?.status).toBe('succeeded');

      const pending = await queue.enqueue(makeInput({ title: '待发布' }));
      const status = await queue.readStatus(pending.task.task_id);
      expect(status.status).toBe('queued');
      expect(status.readbackUrl).toBeUndefined();
      void future;
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('重试超过上限拒绝；清空/dispose 可用', async () => {
    const { appDir, queue } = await makeQueue();
    try {
      const created = await queue.enqueue(makeInput({ maxAttempts: 1 }));
      // 手动将任务推至失败并耗尽尝试：注入 5xx 需要新队列
      const failing = new PublishQueue({
        appDir: join(appDir, 'f'),
        now: NOW,
        autoStart: false,
        fileExists: async () => true,
        fixtureFailures: { youtube: 'server' },
      });
      const task = await failing.enqueue(makeInput({ maxAttempts: 1 }));
      await failing.runTask(task.task.task_id);
      await expect(failing.retry(task.task.task_id)).rejects.toMatchObject({
        code: 'MD_PUBLISH_TASK_INVALID',
      });
      failing.dispose();
      await queue.clearForTest();
      expect(await queue.list()).toHaveLength(0);
      void created;
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('队列加载跳过损坏 JSON；persist 后磁盘可解析', async () => {
    const { appDir, queue } = await makeQueue();
    try {
      const created = await queue.enqueue(makeInput());
      const disk = parsePublishTask(
        JSON.parse(
          await readFile(join(appDir, 'publish', 'tasks', `${created.task.task_id}.json`), 'utf8'),
        ) as unknown,
      );
      expect(disk.task_id).toBe(created.task.task_id);
      // 写入损坏文件后重建队列：跳过且不抛错
      await writeFile(join(appDir, 'publish', 'tasks', 'pt_deadbeef.json'), '{broken', 'utf8');
      const reloaded = new PublishQueue({
        appDir,
        now: NOW,
        autoStart: false,
        fileExists: async () => true,
      });
      expect(await reloaded.list()).toHaveLength(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('导出：账号 exports 目录生成完整包', async () => {
    const { appDir, queue } = await makeQueue();
    const mediaDir = await mkdtemp(join(tmpdir(), 'mdesk-pub-extra-media-'));
    try {
      const created = await queue.enqueue(makeInput());
      const videoPath = join(mediaDir, 'video.mp4');
      const cover16x9Path = join(mediaDir, 'cover-16x9.png');
      const cover3x4Path = join(mediaDir, 'cover-3x4.png');
      await writeFile(videoPath, 'video-bytes');
      await writeFile(cover16x9Path, png(1920, 1080));
      await writeFile(cover3x4Path, png(1080, 1440));
      const result = await exportPackage({
        task: created.task,
        root: appDir,
        videoPath,
        cover16x9Path,
        cover3x4Path,
      });
      expect(result.files).toContain('content.json');
      expect(result.exportDir).toContain(join('workspaces', 'acc_extra', 'exports', created.task.task_id));
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(mediaDir, { recursive: true, force: true });
    }
  });
});
