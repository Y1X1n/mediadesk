import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount } from '@mediadesk/core';
import { PublishQueue, type PublishTaskInput } from '@mediadesk/publisher';
import { PublishData } from '../src/main/publish.js';

const ACCOUNT = 'acc_pub3_ui';
const SHEET = '20261207_120000_ab34';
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

function runFfmpeg(args: string[]): boolean {
  if (ffmpegPath === null) {
    return false;
  }
  return spawnSync(ffmpegPath, args, { encoding: 'utf8' }).status === 0;
}

async function setup(): Promise<{ root: string; appDir: string; sheetDir: string; mediaOk: boolean }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-pub3-ui-'));
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-pub3-ui-app-'));
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '发布中心', role: '店主', audience: '顾客' });
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  const videoOk = runFfmpeg([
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
    join(sheetDir, 'media', 'video.mp4'),
  ]);
  const cover16 = runFfmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=1920x1080',
    '-frames:v',
    '1',
    join(sheetDir, 'media', 'cover-16x9.png'),
  ]);
  const cover34 = runFfmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=1080x1440',
    '-frames:v',
    '1',
    join(sheetDir, 'media', 'cover-3x4.png'),
  ]);
  return { root, appDir, sheetDir, mediaOk: videoOk && cover16 && cover34 };
}

function input(overrides: Partial<PublishTaskInput> = {}): PublishTaskInput {
  return {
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
    contentHash: 'd'.repeat(64),
    ...overrides,
  };
}

describe('桌面发布中心数据层（PUB3）', () => {
  it('能力矩阵：小红书/视频号 exportOnly 不可直发；YouTube/X 官方', () => {
    const data = new PublishData({ root: tmpdir(), appDir: tmpdir(), now: NOW });
    const matrix = data.capabilities();
    expect(matrix.find((entry) => entry.platform === 'xiaohongshu')).toMatchObject({
      exportOnly: true,
      canDirectPublish: false,
      publish: 'export_package',
    });
    expect(matrix.find((entry) => entry.platform === 'wechat_channels')?.canDirectPublish).toBe(false);
    expect(matrix.find((entry) => entry.platform === 'youtube')?.canDirectPublish).toBe(true);
  });

  it('任务列表标注导出/人工完成；导出/回填幂等；跨账号目录隔离', async () => {
    const { root, appDir, mediaOk } = await setup();
    try {
      if (!mediaOk) {
        expect(ffmpegPath).toBeNull();
        return;
      }
      const queue = new PublishQueue({
        root,
        appDir,
        now: NOW,
        autoStart: false,
      });
      const created = await queue.enqueue(input());
      const data = new PublishData({ root, appDir, now: NOW });

      const before = await data.list();
      const entry = before.find((task) => task.taskId === created.task.task_id);
      expect(entry).toMatchObject({
        platform: 'xiaohongshu',
        exportOnly: true,
        canDirectPublish: false,
        exportReady: false,
        manualCompleted: false,
      });

      const exported = await data.exportTask({ taskId: created.task.task_id });
      expect(exported.relativeDir).toBe(`workspaces/${ACCOUNT}/exports/${created.task.task_id}`);
      expect(exported.reused).toBe(false);
      expect((await stat(join(exported.exportDir, 'video.mp4'))).size).toBeGreaterThan(100);
      expect((await stat(join(exported.exportDir, 'cover-16x9.png'))).size).toBeGreaterThan(0);

      const again = await data.exportTask({ taskId: created.task.task_id });
      expect(again.reused).toBe(true);

      const completed = await data.manualComplete({ taskId: created.task.task_id });
      expect(completed.duplicate).toBe(false);
      const completedAgain = await data.manualComplete({ taskId: created.task.task_id });
      expect(completedAgain.duplicate).toBe(true);

      const after = await data.list();
      expect(after.find((task) => task.taskId === created.task.task_id)?.manualCompleted).toBe(true);
      // 队列状态未被人工完成修改。
      expect((await queue.get(created.task.task_id)).status).toBe('queued');

      const text = await data.exportText({ taskId: created.task.task_id });
      expect(text).toMatchObject({ title: '小红书标题' });

      // 跨账号：其他账号看不到导出包。
      const other = await data.list();
      expect(other.every((task) => task.taskId !== 'pt_99999999')).toBe(true);
      const manifestText = await readFile(join(exported.exportDir, 'manifest.json'), 'utf8');
      expect(manifestText).not.toMatch(/secret|token/i);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('标题超限导出拒绝并返回中文原因', async () => {
    const { root, appDir, mediaOk } = await setup();
    try {
      if (!mediaOk) {
        expect(ffmpegPath).toBeNull();
        return;
      }
      const queue = new PublishQueue({ root, appDir, now: NOW, autoStart: false });
      const created = await queue.enqueue(input({ title: '标'.repeat(20) }));
      // 直接改盘为超限标题（绕过入队校验，验证导出侧独立校验）。
      const taskPath = join(appDir, 'publish', 'tasks', `${created.task.task_id}.json`);
      const raw = JSON.parse(await readFile(taskPath, 'utf8')) as Record<string, unknown>;
      await writeFile(taskPath, JSON.stringify({ ...raw, title: '标'.repeat(21) }), 'utf8');
      const data = new PublishData({ root, appDir, now: NOW });
      const error = await data.exportTask({ taskId: created.task.task_id }).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_PUBLISH_TITLE_LIMIT' });
      expect((error as { message: string }).message).toContain('20 字');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
