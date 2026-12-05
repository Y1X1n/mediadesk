import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import { buildRenderCommand, parseRenderManifest, resolveFfmpegPath, runRenderCommand, RENDER_TIMEOUT_MS, type RenderCommand } from '../src/index.js';

const ACCOUNT = 'acc_main';
const SHEET = '20260101_120000_abcd';
const GENERATED = '2026-01-02T00:00:00.000Z';

function manifest(sourcePath = 'media/素材 一.mp4'): Record<string, unknown> {
  return {
    schema_version: 1,
    sheet_id: SHEET,
    account_id: ACCOUNT,
    output: {
      width: 1080,
      height: 1920,
      fps: 30,
      video_codec: 'h264',
      crf: 20,
      pix_fmt: 'yuv420p',
      audio_codec: 'aac',
      audio_bitrate_kbps: 192,
      sample_rate: 48000,
      channels: 2,
    },
    sources: { raw: sourcePath },
    timeline: [{ order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 1000 }],
    ffmpeg_version: '6.1.1-essentials_build-www.gyan.dev',
    generated_at: GENERATED,
  };
}

async function makeWorkspace(): Promise<{ root: string; sheetDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-render-command-'));
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  await writeFile(join(sheetDir, 'media', '素材 一.mp4'), 'fixture');
  return { root, sheetDir };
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

describe('render 命令构建：参数数组、路径与校验', () => {
  it('路径含空格/中文仍作为独立参数，无 shell', async () => {
    const workspace = await makeWorkspace();
    try {
      const command = await buildRenderCommand(parseRenderManifest(manifest()), {
        root: workspace.root,
        outputPath: 'render/run 1/final.mp4',
        ffmpegPath: join(tmpdir(), 'mdesk ffmpeg tools', 'ffmpeg.exe'),
      });
      expect(command.command).toBe(join(tmpdir(), 'mdesk ffmpeg tools', 'ffmpeg.exe'));
      expect(command.shell).toBe(false);
      expect(command.args).toContain(join(workspace.sheetDir, 'media', '素材 一.mp4'));
      expect(command.args).toContain(join(workspace.sheetDir, 'render', 'run 1', 'final.mp4'));
      expect(command.args).toContain('-filter_complex');
      expect(command.filterComplex).toContain('scale=1080:1920');
      expect(command.filterComplex).toContain('fps=30');
      expect(command.args).toContain('libx264');
      expect(command.args).toContain('192k');
      expect(command.args).toContain('+faststart');
      expect(command.timeoutMs).toBe(20 * 60 * 1000);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('多片段生成 concat 过滤链与默认输出路径', async () => {
    const workspace = await makeWorkspace();
    try {
      const multi = manifest();
      multi['timeline'] = [
        { order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 500 },
        { order: 2, role: 'cta', source: 'raw', start_ms: 600, end_ms: 1000 },
      ];
      const command = await buildRenderCommand(parseRenderManifest(multi), {
        root: workspace.root,
        runId: 'run-2',
      });
      expect(command.filterComplex).toContain('concat=n=2:v=1:a=1');
      const outputPath = join(workspace.sheetDir, 'render', 'run-2', 'final.mp4');
      expect(command.args).toContain(outputPath);
      expect(await resolveFfmpegPath({ allowPathFallback: false })).toBe(command.command);
      expect(command.command).not.toBe('ffmpeg');
      expect((await stat(dirname(outputPath))).isDirectory()).toBe(true);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('runRenderCommand：成功、非零、超时与启动失败', async () => {
    const base: RenderCommand = {
      command: process.execPath,
      args: ['-e', 'process.stdout.write("ok")'],
      timeoutMs: 5000,
      filterComplex: '',
      outputPath: '',
      shell: false,
    };
    const ok = await runRenderCommand(base);
    expect(ok.stdout).toBe('ok');

    const failed = await catchMdesk(
      runRenderCommand({ ...base, args: ['-e', 'process.exit(3)'] }),
    );
    expect(failed.code).toBe('MD_RENDER_FAILED');
    expect(failed.exitCode).toBe(6);

    const timedOut = await catchMdesk(
      runRenderCommand({ ...base, args: ['-e', 'setTimeout(() => {}, 1000)'], timeoutMs: 10 }),
    );
    expect(timedOut.code).toBe('MD_RENDER_TIMEOUT');
    expect(timedOut.exitCode).toBe(6);

    const missing = await catchMdesk(
      runRenderCommand({ ...base, command: 'mdesk-no-ffmpeg-xyz', args: [] }),
    );
    expect(missing.code).toBe('MD_RENDER_FFMPEG_MISSING');
    expect(missing.exitCode).toBe(3);
    expect(RENDER_TIMEOUT_MS).toBe(20 * 60 * 1000);
  });

  it('非法 manifest / 缺失素材均拒绝且不生成命令', async () => {
    const workspace = await makeWorkspace();
    try {
      const invalid = manifest();
      (invalid['timeline'] as Array<Record<string, unknown>>)[0]!['end_ms'] = 0;
      const invalidError = await catchMdesk(
        Promise.resolve().then(() =>
          buildRenderCommand(parseRenderManifest(invalid), { root: workspace.root }),
        ),
      );
      expect(invalidError.code).toBe('MD_RENDER_VALIDATION');

      const missing = manifest('media/missing.mp4');
      const missingError = await catchMdesk(
        buildRenderCommand(parseRenderManifest(missing), { root: workspace.root }),
      );
      expect(missingError.code).toBe('MD_RENDER_VALIDATION');
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });
});
