import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { MdeskError } from '@mediadesk/core';
import {
  assertMediaSpec,
  parseFfprobeJson,
  parseFrameRate,
  runFfprobe,
  type FfprobeJson,
} from '../src/index.js';

const requireFromHere = createRequire(import.meta.url);
const ffmpegPath = (() => {
  try {
    const value = requireFromHere('ffmpeg-static') as string | null;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
})();
const ffprobePath = (() => {
  try {
    const value = requireFromHere('ffprobe-static') as { path?: string };
    return typeof value.path === 'string' ? value.path : null;
  } catch {
    return null;
  }
})();

const FIXTURE: FfprobeJson = {
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1080,
      height: 1920,
      avg_frame_rate: '30/1',
      pix_fmt: 'yuv420p',
    },
    {
      codec_type: 'audio',
      codec_name: 'aac',
      sample_rate: '48000',
      channels: 2,
    },
  ],
  format: { duration: '1.000' },
};

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('ffprobe 参数、解析与规格阈值', () => {
  it('固定 JSON 参数与帧率/规格断言', () => {
    expect(parseFrameRate('30/1')).toBe(30);
    expect(parseFrameRate('0/0')).toBeUndefined();
    expect(parseFrameRate(undefined)).toBeUndefined();
    const parsed = parseFfprobeJson(FIXTURE);
    const result = assertMediaSpec(parsed, {
      width: 1080,
      height: 1920,
      fps: 30,
      videoCodec: 'h264',
      pixFmt: 'yuv420p',
      audioCodec: 'aac',
      sampleRate: 48000,
      channels: 2,
      targetDurationMs: 1000,
    });
    expect(result.passed).toBe(true);
    expect(result.actual.durationMs).toBe(1000);
    expect(result.actual.video?.width).toBe(1080);
    expect(result.actual.audio?.channels).toBe(2);
  });

  it('规格不符逐项列出 issues', () => {
    const result = assertMediaSpec(FIXTURE, {
      width: 1920,
      height: 1080,
      fps: 25,
      videoCodec: 'hevc',
      pixFmt: 'yuv420p',
      audioCodec: 'mp3',
      sampleRate: 44100,
      channels: 1,
      targetDurationMs: 5000,
      durationToleranceMs: 100,
    });
    expect(result.passed).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        'VIDEO_SIZE',
        'VIDEO_FPS',
        'VIDEO_CODEC',
        'AUDIO_CODEC',
        'AUDIO_SAMPLE_RATE',
        'AUDIO_CHANNELS',
        'DURATION_MISMATCH',
      ]),
    );
  });

  it('非法 JSON 结构 → MD_RENDER_VALIDATION', () => {
    try {
      parseFfprobeJson({ streams: [] });
    } catch (error) {
      expect(error).toBeInstanceOf(MdeskError);
      expect((error as MdeskError).code).toBe('MD_RENDER_VALIDATION');
      return;
    }
    throw new Error('预期抛出 MdeskError，但未抛出');
  });

  it.skipIf(ffmpegPath === null || ffprobePath === null)(
    'lavfi 合成 1080×1920/30fps 样本 → ffprobe 解析正确',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'mdesk-render-ffprobe-'));
      const sample = join(dir, 'sample.mp4');
      try {
        const generated = spawnSync(
          ffmpegPath as string,
          [
            '-y',
            '-f',
            'lavfi',
            '-i',
            'testsrc=size=1080x1920:rate=30',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=1000',
            '-t',
            '1',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-ar',
            '48000',
            '-ac',
            '2',
            '-shortest',
            sample,
          ],
          { encoding: 'utf8', timeout: 120_000 },
        );
        expect(generated.status, generated.stderr).toBe(0);
        const probe = await runFfprobe(sample, { ffprobePath: ffprobePath as string });
        const result = assertMediaSpec(probe, {
          width: 1080,
          height: 1920,
          fps: 30,
          videoCodec: 'h264',
          pixFmt: 'yuv420p',
          audioCodec: 'aac',
          sampleRate: 48000,
          channels: 2,
          targetDurationMs: 1000,
          durationToleranceMs: 250,
        });
        expect(result.passed, JSON.stringify(result.issues)).toBe(true);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it('ffprobe 路径不存在/不可启动 → MD_RENDER_FFPROBE_MISSING', async () => {
    const error = await catchMdesk(
      runFfprobe('missing-input', { ffprobePath: join(tmpdir(), 'mdesk-no-ffprobe-xyz') }),
    );
    expect(error.code).toBe('MD_RENDER_FFPROBE_MISSING');
    expect(error.exitCode).toBe(3);

    const dir = await mkdtemp(join(tmpdir(), 'mdesk-render-not-ffprobe-'));
    try {
      const notExecutable = await catchMdesk(
        runFfprobe('missing-input', { ffprobePath: dir }),
      );
      expect(notExecutable.code).toBe('MD_RENDER_FFPROBE_MISSING');
      expect(notExecutable.details).toMatchObject({ binary: 'ffprobe' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('Node 冒充 ffprobe / 非 JSON 输出 → MD_RENDER_VALIDATION 且详情脱敏', async () => {
    const error = await catchMdesk(
      runFfprobe('missing-input', { ffprobePath: process.execPath }),
    );
    expect(error.code).toBe('MD_RENDER_VALIDATION');
    expect(error.exitCode).toBe(1);
    expect(error.details).toMatchObject({
      binary: 'ffprobe',
      exit_code: 0,
      stderr_present: false,
    });
    expect(error.details).not.toHaveProperty('stdout');
    expect(error.details).not.toHaveProperty('stderr');
    expect(error.message).toBe('ffprobe 输出不是合法 JSON');
  });
});
