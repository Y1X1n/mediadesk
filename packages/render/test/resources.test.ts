import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  checkRenderResources,
  findOnPath,
  platformKey,
  renderBinaryName,
  renderDiagnosticsPath,
  resolveFfmpegPath,
  resolveFfprobePath,
  resolveRenderBinary,
  staticRenderBinary,
  writeRenderDiagnostics,
} from '../src/index.js';

async function requireWriteFile(path: string, content: string): Promise<void> {
  await writeFile(path, content);
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('FFmpeg/ffprobe 资源定位与自检', () => {
  it('平台文件名与诊断路径稳定', () => {
    expect(platformKey('win32', 'x64')).toBe('win32-x64');
    expect(renderBinaryName('ffmpeg', 'win32')).toBe('ffmpeg.exe');
    expect(renderBinaryName('ffprobe', 'linux')).toBe('ffprobe');
    expect(renderDiagnosticsPath('/tmp/mdesk')).toBe(join('/tmp/mdesk', 'diagnostics', 'ffmpeg.json'));
  });

  it('显式路径缺失 → 对应 MISSING 错误码', async () => {
    const missing = join(tmpdir(), 'mdesk-render-no-binary-xyz');
    const ffmpegError = await catchMdesk(resolveRenderBinary('ffmpeg', { ffmpegPath: missing }));
    expect(ffmpegError.code).toBe('MD_RENDER_FFMPEG_MISSING');
    expect(ffmpegError.exitCode).toBe(3);
    const ffprobeError = await catchMdesk(resolveRenderBinary('ffprobe', { ffprobePath: `${missing}.probe` }));
    expect(ffprobeError.code).toBe('MD_RENDER_FFPROBE_MISSING');
  });

  it('静态依赖与 PATH 查找分支可用', async () => {
    expect(staticRenderBinary('ffmpeg')).toMatch(/ffmpeg/);
    expect(staticRenderBinary('ffprobe')).toMatch(/ffprobe/);
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-render-path-'));
    try {
      const name = renderBinaryName('ffmpeg', process.platform);
      await requireWriteFile(join(dir, name), 'binary');
      const found = await findOnPath('ffmpeg', {
        PATH: dir,
        PATHEXT: '.EXE;.CMD;.BAT;.COM',
      });
      expect(found?.toLowerCase()).toBe(join(dir, name).toLowerCase());
      expect(await findOnPath('ffprobe', { PATH: dir, PATHEXT: '.EXE;.CMD;.BAT;.COM' })).toBeNull();
      expect(await resolveFfmpegPath()).toMatch(/ffmpeg/);
      expect(await resolveFfprobePath()).toMatch(/ffprobe/);
      const noPathFallback = await resolveRenderBinary('ffmpeg', {
        env: { PATH: dir, PATHEXT: '.EXE;.CMD;.BAT;.COM' },
        allowPathFallback: false,
      });
      expect(noPathFallback.source).not.toBe('path');
      expect(noPathFallback.path.toLowerCase()).not.toBe(join(dir, name).toLowerCase());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('版本检查失败暴露稳定错误码', async () => {
    const error = await catchMdesk(
      checkRenderResources({ ffmpegPath: process.execPath, ffprobePath: process.execPath }),
    );
    expect(error.code).toBe('MD_RENDER_FAILED');
    expect(error.exitCode).toBe(6);
  });

  it('自检返回实测版本/字节/SHA-256，不伪造资源', async () => {
    const resources = await checkRenderResources();
    expect(resources.ffmpeg.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(resources.ffprobe.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(resources.ffmpeg.bytes).toBeGreaterThan(1_000_000);
    expect(resources.ffprobe.bytes).toBeGreaterThan(1_000_000);
    expect(resources.ffmpeg.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(resources.ffprobe.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(resources.ffmpeg.license).toBe('GPL-3.0-or-later');
    expect(resources.ffprobe.version_line).toContain('ffprobe version');
  });

  it('诊断 JSON 不写入二进制绝对路径', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-render-diag-'));
    try {
      const resources = await checkRenderResources();
      const path = await writeRenderDiagnostics(resources, { appDir });
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      expect(parsed['schema_version']).toBe(1);
      expect(raw).not.toContain(resources.ffmpeg.path);
      expect(raw).not.toContain(resources.ffprobe.path);
      expect(raw).toContain('GPL-3.0-or-later');
      const ffprobe = parsed['ffprobe'] as { version: string; package: string };
      expect(ffprobe.package).toBe('ffprobe-static@3.1.0');
      expect(ffprobe.version).not.toBe('3.1.0');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
