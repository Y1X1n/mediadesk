import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import { requireJianyingExport, requireVideoRender } from '../src/index.js';

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('成片/剪映能力门（默认禁用、零副作用）', () => {
  it('默认关闭：两个入口均抛 MD_CAPABILITY_DISABLED（退出 2），不创建目录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-cap-gate-'));
    try {
      const video = await catchMdesk(requireVideoRender(root, {} as NodeJS.ProcessEnv));
      expect(video.code).toBe('MD_CAPABILITY_DISABLED');
      expect(video.exitCode).toBe(2);
      expect(video.message).toContain('视频生成能力已禁用');
      expect(video.message).toContain('MEDIADESK_VIDEO_ENABLED=1');

      const jianying = await catchMdesk(requireJianyingExport(root, {} as NodeJS.ProcessEnv));
      expect(jianying.code).toBe('MD_CAPABILITY_DISABLED');
      expect(jianying.exitCode).toBe(2);
      expect(jianying.message).toContain('剪映草稿导出能力已禁用');

      // 零副作用：root 下不会出现 render/templates 等任何目录。
      const { readdir } = await import('node:fs/promises');
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('显式开启后返回能力对象；单项开关互不影响', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-cap-gate-'));
    try {
      const videoOnly = { video_render: true, jianying_export: false };
      expect(await requireVideoRender(root, {} as NodeJS.ProcessEnv, videoOnly)).toEqual(videoOnly);
      expect(
        (await catchMdesk(requireJianyingExport(root, {} as NodeJS.ProcessEnv, videoOnly))).code,
      ).toBe('MD_CAPABILITY_DISABLED');

      const envOn = { MEDIADESK_VIDEO_ENABLED: '1' } as NodeJS.ProcessEnv;
      expect(await requireJianyingExport(root, envOn)).toEqual({
        video_render: true,
        jianying_export: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
