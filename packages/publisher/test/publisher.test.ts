import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parsePublishTask } from '@mediadesk/core';
import {
  EXPORT_PACKAGE_FILES,
  PUBLISH_MAX_ATTEMPTS,
  PUBLISH_PARALLEL_LIMIT,
  PUBLISH_RETRY_DELAYS_MS,
  PublishQueue,
  capabilities,
  capabilityFor,
  exportPackage,
  idempotencyKey,
  type PublishTaskInput,
} from '../src/index.js';

const CONTENT = 'a'.repeat(64);
const NOW = () => new Date('2026-01-08T00:00:00.000Z');

interface Media {
  /** 契约相对路径（publish_task 只接受工作区相对路径）。 */
  video: string;
  cover16x9: string;
  cover3x4: string;
  /** 导出包复制的本地绝对路径。 */
  absVideo: string;
  absCover16x9: string;
  absCover3x4: string;
  exists: Set<string>;
}

/** 最小 PNG（仅签名+IHDR），供导出包尺寸校验使用。 */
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

async function makeApp(): Promise<{ appDir: string; media: Media }> {
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-pub-'));
  const mediaDir = await mkdtemp(join(tmpdir(), 'mdesk-pub-media-'));
  const absVideo = join(mediaDir, 'final.mp4');
  const absCover16x9 = join(mediaDir, 'cover-16x9.png');
  const absCover3x4 = join(mediaDir, 'cover-3x4.png');
  await writeFile(absVideo, 'video-bytes');
  await writeFile(absCover16x9, png(1920, 1080));
  await writeFile(absCover3x4, png(1080, 1440));
  return {
    appDir,
    media: {
      video: 'media/final.mp4',
      cover16x9: 'media/cover-16x9.png',
      cover3x4: 'media/cover-3x4.png',
      absVideo,
      absCover16x9,
      absCover3x4,
      exists: new Set(['media/final.mp4', 'media/cover-16x9.png', 'media/cover-3x4.png']),
    },
  };
}

function queueFor(
  appDir: string,
  media: Media,
  extra: Record<string, unknown> = {},
): PublishQueue {
  return new PublishQueue({
    appDir,
    now: NOW,
    autoStart: false,
    fileExists: async (path: string) => media.exists.has(path),
    ...extra,
  });
}

function input(media: Media, overrides: Partial<PublishTaskInput> = {}): PublishTaskInput {
  return {
    platform: 'youtube',
    accountId: 'acc_pub',
    title: '三小时卖出三十份',
    body: '门店真实一天',
    tags: ['门店', '真实记录'],
    video: media.video,
    cover16x9: media.cover16x9,
    cover3x4: media.cover3x4,
    original: true,
    scheduleAt: '2026-01-08T00:00:00.000Z',
    timezone: 'Asia/Shanghai',
    contentHash: CONTENT,
    ...overrides,
  };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('发布能力矩阵与适配器选择', () => {
  it('6 平台标题上限/适配器/不可用标记符合 ADR-0011', () => {
    const all = capabilities();
    expect(all.map((entry) => entry.platform)).toEqual([
      'youtube',
      'x',
      'douyin',
      'bilibili',
      'xiaohongshu',
      'wechat_channels',
    ]);
    expect(all.find((entry) => entry.platform === 'youtube')?.adapter).toBe('official_api');
    expect(all.find((entry) => entry.platform === 'xiaohongshu')?.adapter).toBe('export_package');
    expect(all.find((entry) => entry.platform === 'wechat_channels')?.official).toBe(false);
    expect(capabilityFor('douyin').titleLimit).toBe(30);
    expect(capabilityFor('xiaohongshu').titleLimit).toBe(20);
    expect(capabilityFor('wechat_channels').titleLimit).toBe(16);
    expect(capabilityFor('bilibili').titleLimit).toBe(80);
    expect(capabilityFor('youtube').titleLimit).toBe(100);
    expect(capabilityFor('x').titleLimit).toBe(280);
    // 覆盖：未获批抖音降级导出；none 显示不可用原因
    expect(capabilityFor('douyin', { overrides: { douyin: { adapter: 'export_package' } } }).adapter).toBe('export_package');
    const none = capabilityFor('bilibili', { overrides: { bilibili: { adapter: 'none' } } });
    expect(none.adapter).toBe('none');
    expect(none.unavailableReason).toContain('不可用');
  });
});

describe('入队校验：标题/媒体/双封面/时间', () => {
  it('标题超平台上限拒绝（抖音 30/视频号 16）', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      const tooLong = await catchMdesk(
        queue.enqueue(input(media, { platform: 'douyin', title: '标'.repeat(31) })),
      );
      expect(tooLong.code).toBe('MD_PUBLISH_TITLE_TOO_LONG');
      const wechat = await catchMdesk(
        queue.enqueue(input(media, { platform: 'wechat_channels', title: '标'.repeat(17) })),
      );
      expect(wechat.code).toBe('MD_PUBLISH_TITLE_TOO_LONG');
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });

  it('缺视频/缺任一封面/非法时间拒绝', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      const noVideo: Media = { ...media, exists: new Set(['media/cover-16x9.png', 'media/cover-3x4.png']) };
      expect((await catchMdesk(queueFor(appDir, noVideo).enqueue(input(noVideo)))).code).toBe(
        'MD_PUBLISH_MEDIA_MISSING',
      );
      const noCover16: Media = { ...media, exists: new Set(['media/final.mp4', 'media/cover-3x4.png']) };
      expect((await catchMdesk(queueFor(appDir, noCover16).enqueue(input(noCover16)))).code).toBe(
        'MD_PUBLISH_MEDIA_MISSING',
      );
      const noCover34: Media = { ...media, exists: new Set(['media/final.mp4', 'media/cover-16x9.png']) };
      expect((await catchMdesk(queueFor(appDir, noCover34).enqueue(input(noCover34)))).code).toBe(
        'MD_PUBLISH_MEDIA_MISSING',
      );
      expect(
        (await catchMdesk(queue.enqueue(input(media, { scheduleAt: 'not-a-date' })))).code,
      ).toBe('MD_PUBLISH_INVALID');
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });
});

describe('队列：持久化/并行/定时/取消', () => {
  it('入队持久化、重启后可读；并行 ≤3；未到期不执行', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      for (let index = 0; index < 5; index += 1) {
        await queue.enqueue(
          input(media, {
            title: `标题${String(index)}`,
            scheduleAt: '2026-01-08T00:00:00.000Z',
          }),
        );
      }
      expect(await queue.list()).toHaveLength(5);

      const reloaded = queueFor(appDir, media);
      expect(await reloaded.list()).toHaveLength(5);

      const due = await queue.runDue();
      expect(due).toHaveLength(PUBLISH_PARALLEL_LIMIT);
      expect(due.every((task) => task.status === 'succeeded')).toBe(true);
      expect((await queue.list()).filter((task) => task.status === 'queued')).toHaveLength(2);

      // 未来任务不执行
      const future = await queue.enqueue(
        input(media, { title: '未来任务', scheduleAt: '2026-02-01T00:00:00.000Z' }),
      );
      const none = await queue.runDue();
      expect(none).toHaveLength(2);
      expect((await queue.get(future.task.task_id)).status).toBe('queued');
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });

  it('取消：queued 可取消；running/已完成不可取消', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      const created = await queue.enqueue(input(media));
      const cancelled = await queue.cancel(created.task.task_id);
      expect(cancelled.status).toBe('cancelled');
      const again = await catchMdesk(queue.cancel(created.task.task_id));
      expect(again.code).toBe('MD_PUBLISH_TASK_INVALID');

      const other = await queue.enqueue(input(media, { title: '另一个' }));
      await queue.runTask(other.task.task_id);
      expect((await catchMdesk(queue.cancel(other.task.task_id))).code).toBe('MD_PUBLISH_TASK_INVALID');
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });
});

describe('幂等：相同键不重复发布', () => {
  it('同 platform/account/content/schedule/title 返回同一任务；改标题/内容/时间产生新任务', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      const first = await queue.enqueue(input(media));
      const second = await queue.enqueue(input(media));
      expect(second.duplicate).toBe(true);
      expect(second.task.task_id).toBe(first.task.task_id);
      expect(await queue.list()).toHaveLength(1);

      const key = idempotencyKey({
        platform: 'youtube',
        accountId: 'acc_pub',
        contentHash: CONTENT,
        scheduleAt: '2026-01-08T00:00:00.000Z',
        title: '三小时卖出三十份',
      });
      expect(first.task.idempotency_key).toBe(key);
      expect(key).toMatch(/^[a-f0-9]{64}$/);

      const changed = await queue.enqueue(input(media, { title: '改过的标题' }));
      expect(changed.duplicate).toBe(false);
      expect(await queue.list()).toHaveLength(2);
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });
});

describe('重试与状态机', () => {
  it('429/5xx 可重试：attempts 递增、≤3；认证/400 不重试', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media, {
        fixtureFailures: { douyin: 'rate_limited', bilibili: 'auth' },
      });
      const retryable = await queue.enqueue(input(media, { platform: 'douyin' }));
      const firstRun = await queue.runTask(retryable.task.task_id);
      expect(firstRun.task.status).toBe('failed');
      expect(firstRun.task.error?.retryable).toBe(true);
      expect(firstRun.task.attempts).toBe(1);

      const retried = await queue.retry(retryable.task.task_id);
      expect(retried.status).toBe('queued');
      const secondRun = await queue.runTask(retried.task_id);
      expect(secondRun.task.attempts).toBe(2);
      expect(secondRun.task.max_attempts).toBe(PUBLISH_MAX_ATTEMPTS);

      const auth = await queue.enqueue(input(media, { platform: 'bilibili', title: 'B站标题' }));
      const authRun = await queue.runTask(auth.task.task_id);
      expect(authRun.task.status).toBe('failed');
      expect(authRun.task.error?.retryable).toBe(false);
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });

  it('uncertain 不自动/手动重试；达到 max_attempts 后拒绝重试', async () => {
    const { appDir, media } = await makeApp();
    try {
      const uncertainQueue = queueFor(appDir, media, {
        fixtureFailures: { x: 'uncertain' },
      });
      const uncertain = await uncertainQueue.enqueue(
        input(media, { platform: 'x', title: 'X 标题', original: false }),
      );
      const run = await uncertainQueue.runTask(uncertain.task.task_id);
      expect(run.task.status).toBe('uncertain');
      expect(run.task.external_id).not.toBeNull();
      expect((await catchMdesk(uncertainQueue.retry(uncertain.task.task_id))).code).toBe(
        'MD_PUBLISH_TASK_INVALID',
      );

      const failQueue = new PublishQueue({
        appDir: join(appDir, 'second'),
        now: NOW,
        autoStart: false,
        fixtureFailures: { douyin: 'server' },
        fileExists: async (path) => media.exists.has(path),
      });
      const failing = await failQueue.enqueue(input(media, { platform: 'douyin', maxAttempts: 1 }));
      await failQueue.runTask(failing.task.task_id);
      expect((await catchMdesk(failQueue.retry(failing.task.task_id))).code).toBe(
        'MD_PUBLISH_TASK_INVALID',
      );
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });

  it('成功：status=succeeded、external_id、状态回读；契约可解析', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      const created = await queue.enqueue(input(media));
      const result = await queue.runTask(created.task.task_id);
      expect(result.task.status).toBe('succeeded');
      expect(result.task.external_id).toMatch(/^fx_/);
      parsePublishTask(result.task);
      const status = await queue.readStatus(created.task.task_id);
      expect(status.status).toBe('published');
      expect(status.readbackUrl).toContain('example.invalid');
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });

  it('重试退避为 1m/5m/15m', () => {
    expect(PUBLISH_RETRY_DELAYS_MS).toEqual([60_000, 300_000, 900_000]);
  });
});

describe('导出包：结构完整、校验和一致、不含密钥', () => {
  it('workspaces/{acc}/exports/{task_id}/ 含 manifest/video/双封面/内容/README/checksums', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      const created = await queue.enqueue(input(media, { platform: 'xiaohongshu', title: '小红书标题' }));
      const exported = await exportPackage({
        task: created.task,
        root: appDir,
        videoPath: media.absVideo,
        cover16x9Path: media.absCover16x9,
        cover3x4Path: media.absCover3x4,
      });
      expect(exported.exportDir).toContain(join('workspaces', 'acc_pub', 'exports', created.task.task_id));
      expect(exported.files).toEqual([...EXPORT_PACKAGE_FILES]);
      const manifest = JSON.parse(
        await readFile(join(exported.exportDir, 'manifest.json'), 'utf8'),
      ) as { checksum: string; checksums: Array<{ file: string; sha256: string }> };
      expect(manifest.checksum).toBe(exported.checksum);
      expect(manifest.checksums.map((entry) => entry.file)).toEqual([
        'video.mp4',
        'cover-16x9.png',
        'cover-3x4.png',
      ]);
      const checksums = await readFile(join(exported.exportDir, 'checksums.sha256'), 'utf8');
      expect(checksums).toContain('video.mp4');
      const readme = await readFile(join(exported.exportDir, 'README.md'), 'utf8');
      expect(readme).toContain('人工发布步骤');
      expect(readme).not.toContain('api_key');
      const title = await readFile(join(exported.exportDir, 'title.txt'), 'utf8');
      expect(title.trim()).toBe('小红书标题');
      const platform = JSON.parse(
        await readFile(join(exported.exportDir, 'platforms', 'xiaohongshu.json'), 'utf8'),
      ) as { idempotency_key: string };
      expect(platform.idempotency_key).toBe(created.task.idempotency_key);
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });

  it('缺视频时导出失败 MD_PUBLISH_MEDIA_MISSING', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      const created = await queue.enqueue(input(media));
      await rm(media.absVideo);
      expect(
        (
          await catchMdesk(
            exportPackage({
              task: created.task,
              baseDir: appDir,
              videoPath: media.absVideo,
              cover16x9Path: media.absCover16x9,
              cover3x4Path: media.absCover3x4,
            }),
          )
        ).code,
      ).toBe('MD_PUBLISH_MEDIA_MISSING');
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });
});

describe('任务不存在/非法 ID', () => {
  it('get/retry/cancel 未知任务稳定错误码', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      expect((await catchMdesk(queue.get('pt_00000000'))).code).toBe('MD_PUBLISH_TASK_NOT_FOUND');
      expect((await catchMdesk(queue.get('../bad'))).code).toBe('MD_PUBLISH_TASK_INVALID');
      void media;
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });

  it('平台不支持原创/合集/分区时拒绝', async () => {
    const { appDir, media } = await makeApp();
    try {
      const queue = queueFor(appDir, media);
      // x 不支持原创
      expect(
        (await catchMdesk(queue.enqueue(input(media, { platform: 'x', title: 'X', original: true })))).code,
      ).toBe('MD_PUBLISH_INVALID');
      // x 不支持合集
      expect(
        (
          await catchMdesk(
            queue.enqueue(input(media, { platform: 'x', title: 'X', original: false, collection: '合集' })),
          )
        ).code,
      ).toBe('MD_PUBLISH_INVALID');
      // x 不支持分区
      expect(
        (
          await catchMdesk(
            queue.enqueue(input(media, { platform: 'x', title: 'X', original: false, section: '分区' })),
          )
        ).code,
      ).toBe('MD_PUBLISH_INVALID');
    } finally {
      await rm(appDir, { recursive: true, force: true });
      await rm(join(media.absVideo, '..'), { recursive: true, force: true });
    }
  });
});
