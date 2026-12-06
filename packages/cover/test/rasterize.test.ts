import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import { buildCoverPlan, cjkFontCandidates, displayHomePath, hasCjkFont, renderCover } from '../src/index.js';

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('封面渲染器边界', () => {
  it('cjkFontCandidates 按平台返回候选；displayHomePath 折叠家目录', () => {
    expect(cjkFontCandidates('win32').every((path) => path.endsWith('.ttc') || path.endsWith('.ttf'))).toBe(true);
    expect(cjkFontCandidates('darwin').some((path) => path.includes('PingFang'))).toBe(true);
    expect(cjkFontCandidates('linux').some((path) => path.includes('NotoSansCJK'))).toBe(true);
    expect(displayHomePath('C:/somewhere/file.svg')).toContain('file.svg');
  });

  it('ffmpeg 缺失 → MD_COVER_TEMPLATE_INVALID（不静默成功）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-cover-edge-'));
    try {
      const plan = buildCoverPlan({ preset: 'wechat_head', title: '缺 ffmpeg' });
      const error = await catchMdesk(
        renderCover(
          plan,
          { svgPath: join(dir, 'a.svg'), pngPath: join(dir, 'a.png') },
          { ffmpegPath: join(dir, 'missing-ffmpeg.exe'), env: {} as NodeJS.ProcessEnv },
        ),
      );
      expect(error.code).toBe('MD_COVER_TEMPLATE_INVALID');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('系统无中文字体 → MD_COVER_TEMPLATE_INVALID', async () => {
    // 仅有字体时才能可靠模拟「缺字体」；无字体环境由默认渲染器自然覆盖。
    if (!(await hasCjkFont())) {
      return;
    }
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-cover-font-'));
    const original = process.env['WINDIR'];
    try {
      process.env['WINDIR'] = join(dir, 'no-fonts-here');
      const plan = buildCoverPlan({ preset: 'video_vertical', title: '无字体' });
      const error = await catchMdesk(
        renderCover(plan, { svgPath: join(dir, 'b.svg'), pngPath: join(dir, 'b.png') }),
      );
      expect(error.code).toBe('MD_COVER_TEMPLATE_INVALID');
    } finally {
      if (original === undefined) {
        delete process.env['WINDIR'];
      } else {
        process.env['WINDIR'] = original;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('渲染器抛错向上传播，SVG 已落盘', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-cover-err-'));
    try {
      const plan = buildCoverPlan({ preset: 'video_horizontal', title: '渲染失败' });
      const error = await catchMdesk(
        renderCover(plan, { svgPath: join(dir, 'c.svg'), pngPath: join(dir, 'c.png') }, {
          rasterizer: async () => {
            throw new Error('raster failed');
          },
        }),
      );
      expect(error.code).toBe('MD_COVER_TEMPLATE_INVALID');
      expect((error.cause as Error).message).toBe('raster failed');
      const { readFile } = await import('node:fs/promises');
      expect(await readFile(join(dir, 'c.svg'), 'utf8')).toContain('渲染失败');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
