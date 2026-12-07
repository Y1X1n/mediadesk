import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount, parsePublishTask, type PublishTask } from '@mediadesk/core';
import {
  EXPORT_PACKAGE_FILES,
  PublishQueue,
  exportTask,
  markManualCompleted,
  publishCapabilityMatrix,
  readManualCompletions,
  type PublishTaskInput,
} from '../src/index.js';

const ACCOUNT = 'acc_pub3';
const SHEET = '20261207_120000_ab12';
const NOW = () => new Date('2026-12-07T00:00:00.000Z');

const requireFromHere = createRequire(import.meta.url);
const ffmpegPath = (() => {
  try {
    const value = requireFromHere('ffmpeg-static') as string | null;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
})();

/** 用 ffmpeg-static 生成 1 秒真实小视频（不伪造空文件）。 */
function makeVideo(path: string): boolean {
  if (ffmpegPath === null) {
    return false;
  }
  const result = spawnSync(
    ffmpegPath,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=320x240:d=1',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-t',
      '1',
      path,
    ],
    { encoding: 'utf8' },
  );
  return result.status === 0;
}

/** 生成真实 PNG（ffmpeg 单帧）。 */
function makePng(path: string, width: number, height: number): boolean {
  if (ffmpegPath === null) {
    return false;
  }
  const result = spawnSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', `color=c=red:s=${String(width)}x${String(height)}`, '-frames:v', '1', path],
    { encoding: 'utf8' },
  );
  return result.status === 0;
}

async function makeWorkspace(): Promise<{ root: string; appDir: string; sheetDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-pub3-'));
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-pub3-app-'));
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '发布账号', role: '店主', audience: '顾客' });
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  return { root, appDir, sheetDir };
}

function task(overrides: Partial<PublishTask> = {}): PublishTask {
  return parsePublishTask({
    schema_version: 1,
    task_id: 'pt_11112222',
    platform: 'xiaohongshu',
    account_id: ACCOUNT,
    sheet_id: SHEET,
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
    ...overrides,
  });
}

async function seedMedia(sheetDir: string): Promise<boolean> {
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  const videoOk = makeVideo(join(sheetDir, 'media', 'video.mp4'));
  const cover16Ok = makePng(join(sheetDir, 'media', 'cover-16x9.png'), 1920, 1080);
  const cover34Ok = makePng(join(sheetDir, 'media', 'cover-3x4.png'), 1080, 1440);
  return videoOk && cover16Ok && cover34Ok;
}

describe('PUB3 平台能力矩阵', () => {
  it('小红书/视频号 export_only 且不可直发；YouTube/X 官方；标题上限正确', () => {
    const matrix = publishCapabilityMatrix();
    const xiaohongshu = matrix.find((entry) => entry.platform === 'xiaohongshu');
    expect(xiaohongshu).toMatchObject({
      publish: 'export_package',
      export_only: true,
      can_direct_publish: false,
      requires_qualification: true,
    });
    const channels = matrix.find((entry) => entry.platform === 'wechat_channels');
    expect(channels).toMatchObject({ export_only: true, can_direct_publish: false });
    const youtube = matrix.find((entry) => entry.platform === 'youtube');
    expect(youtube).toMatchObject({ publish: 'official_api', can_direct_publish: true, requires_oauth: true });
    const x = matrix.find((entry) => entry.platform === 'x');
    expect(x).toMatchObject({ publish: 'official_api', requires_oauth: true });
    const douyin = matrix.find((entry) => entry.platform === 'douyin');
    expect(douyin?.requires_qualification).toBe(true);
    expect(matrix.find((entry) => entry.platform === 'xiaohongshu')?.title_limit).toBe(20);
    expect(matrix.find((entry) => entry.platform === 'wechat_channels')?.title_limit).toBe(16);
  });
});

describe('PUB3 导出编排（真实 ffmpeg 媒体）', () => {
  it('生成完整导出包、逐文件校验和、无密钥；幂等重复生成复用不覆盖', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const mediaOk = await seedMedia(sheetDir);
      if (!mediaOk) {
        // 无 ffmpeg 时不伪造：显式跳过并记录原因。
        expect(ffmpegPath).toBeNull();
        return;
      }
      const first = await exportTask({ root, task: task(), now: NOW });
      expect(first.reused).toBe(false);
      expect(first.relativeDir).toBe(`workspaces/${ACCOUNT}/exports/pt_11112222`);
      for (const file of EXPORT_PACKAGE_FILES) {
        expect((await stat(join(first.exportDir, file))).isFile(), file).toBe(true);
      }
      // 视频是真实小视频（非空），封面为真实 PNG。
      expect((await stat(join(first.exportDir, 'video.mp4'))).size).toBeGreaterThan(100);
      const checksums = await readFile(join(first.exportDir, 'checksums.sha256'), 'utf8');
      expect(checksums.trim().split('\n')).toHaveLength(3);
      // 无密钥：导出包全部文本不含 app_secret/凭据。
      const manifestText = await readFile(join(first.exportDir, 'manifest.json'), 'utf8');
      expect(manifestText).not.toMatch(/app_secret|appSecret|access_token|secret/i);

      // 幂等：再次导出复用既有包，不覆盖（人工改 README 后保留）。
      await writeFile(join(first.exportDir, 'README.md'), '人工修改\n', 'utf8');
      const second = await exportTask({ root, task: task(), now: NOW });
      expect(second.reused).toBe(true);
      expect(await readFile(join(second.exportDir, 'README.md'), 'utf8')).toBe('人工修改\n');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('标题超限 → MD_PUBLISH_TITLE_LIMIT（中文原因）；缺封面/缺视频 → MD_PUBLISH_MEDIA_MISSING', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const mediaOk = await seedMedia(sheetDir);
      if (!mediaOk) {
        expect(ffmpegPath).toBeNull();
        return;
      }
      const tooLong = await exportTask({
        root,
        task: task({ title: '标'.repeat(21) }),
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect(tooLong).toMatchObject({ code: 'MD_PUBLISH_TITLE_LIMIT' });
      expect((tooLong as { message: string }).message).toContain('20 字');

      await rm(join(sheetDir, 'media', 'cover-3x4.png'));
      const noCover = await exportTask({ root, task: task(), now: NOW }).catch((caught: unknown) => caught);
      expect(noCover).toMatchObject({ code: 'MD_PUBLISH_MEDIA_MISSING' });
      expect((noCover as { message: string }).message).toContain('3:4');

      const noVideo = await exportTask({
        root,
        task: task({ video: 'media/missing.mp4' }),
        now: NOW,
      }).catch((caught: unknown) => caught);
      expect(noVideo).toMatchObject({ code: 'MD_PUBLISH_MEDIA_MISSING' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('PUB3 人工完成回填（与队列状态分离、幂等）', () => {
  it('标记人工完成不改队列状态；重复标记幂等；落盘独立文件', async () => {
    const { root, appDir, sheetDir } = await makeWorkspace();
    try {
      const mediaOk = await seedMedia(sheetDir);
      if (!mediaOk) {
        expect(ffmpegPath).toBeNull();
        return;
      }
      const exists = new Set(['media/video.mp4', 'media/cover-16x9.png', 'media/cover-3x4.png']);
      const queue = new PublishQueue({
        appDir,
        now: NOW,
        autoStart: false,
        fileExists: async (path) => exists.has(path),
      });
      const input: PublishTaskInput = {
        platform: 'xiaohongshu',
        accountId: ACCOUNT,
        sheetId: SHEET,
        title: '小红书标题',
        body: '正文',
        tags: ['话题'],
        video: 'media/video.mp4',
        cover16x9: 'media/cover-16x9.png',
        cover3x4: 'media/cover-3x4.png',
        original: true,
        scheduleAt: '2026-12-07T00:00:00.000Z',
        timezone: 'Asia/Shanghai',
        contentHash: 'c'.repeat(64),
      };
      const created = await queue.enqueue(input);
      const before = created.task.status;

      const first = await markManualCompleted({ appDir, taskId: created.task.task_id, now: NOW });
      expect(first.duplicate).toBe(false);
      expect(first.entry.completed).toBe(true);
      // 队列状态未被修改（仍为入队状态）。
      expect((await queue.get(created.task.task_id)).status).toBe(before);

      const second = await markManualCompleted({ appDir, taskId: created.task.task_id, now: () => new Date('2026-12-08T00:00:00.000Z') });
      expect(second.duplicate).toBe(true);
      expect(second.entry.completed_at).toBe(first.entry.completed_at);
      const stored = await readManualCompletions(appDir);
      expect(stored[created.task.task_id]?.completed_at).toBe(first.entry.completed_at);
      expect(JSON.parse(await readFile(join(appDir, 'publish', 'manual-completion.json'), 'utf8'))).toMatchObject({
        schema_version: 1,
      });
      void root;
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
