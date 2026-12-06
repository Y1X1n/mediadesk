import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { MdeskError, parseRenderManifest } from '@mediadesk/core';
import {
  parseLoudnormMeasurement,
  parseOutputLoudness,
  planRenderPipeline,
  resolveFfmpegPath,
  resolveFfprobePath,
  runFfprobe,
  runRenderPipeline,
  assertMediaSpec,
} from '../src/index.js';

const ACCOUNT = 'acc_render';
const SHEET = '20260101_120000_abcd';
const GENERATED = '2026-01-02T00:00:00.000Z';

async function ffmpegPath(): Promise<string> {
  return resolveFfmpegPath({ allowPathFallback: false });
}

async function ffprobePath(): Promise<string> {
  return resolveFfprobePath({ allowPathFallback: false });
}

function makeSource(args: string[], _path: string): void {
  const result = spawnSync(args[0] as string, args.slice(1), { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`fixture 生成失败: ${result.stderr}`);
  }
}

async function makeWorkspace(): Promise<{ root: string; sheetDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-render-pipeline-'));
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  return { root, sheetDir };
}

/** 3 秒 540×960 源，带 440Hz 音轨。 */
async function makeVideo(sheetDir: string, ffmpeg: string): Promise<string> {
  const target = join(sheetDir, 'media', '素材 一.mp4');
  makeSource(
    [
      ffmpeg,
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x203060:s=540x960:r=30:d=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '30',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-shortest',
      target,
    ],
    target,
  );
  return target;
}

async function makePng(sheetDir: string, ffmpeg: string): Promise<string> {
  const target = join(sheetDir, 'media', 'cover.png');
  makeSource(
    [
      ffmpeg,
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xff0000:s=540x960:d=1',
      '-frames:v',
      '1',
      target,
    ],
    target,
  );
  return target;
}

async function makeBgm(sheetDir: string, ffmpeg: string): Promise<string> {
  const target = join(sheetDir, 'media', 'bgm.mp3');
  makeSource(
    [
      ffmpeg,
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:duration=5',
      '-c:a',
      'libmp3lame',
      target,
    ],
    target,
  );
  return target;
}

async function makeAss(sheetDir: string): Promise<string> {
  const path = join(sheetDir, 'asr.ass');
  const content = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,56,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,60,60,80,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,字幕烧录测试',
  ].join('\n');
  await writeFile(path, content + String.fromCharCode(10), 'utf8');
  return path;
}

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
    sources: { raw: 'media/素材 一.mp4' },
    timeline: [{ order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 2000 }],
    ffmpeg_version: '6.1.1',
    generated_at: GENERATED,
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
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('S3-5 成片管线：合成素材 → 1080×1920/30fps/h264/aac', () => {
  it('单片段 + ASS 字幕 + 双遍 loudnorm：ffprobe 严格通过、时长 ±200ms、响度 -14±1', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      await makeVideo(sheetDir, ffmpeg);
      await makeAss(sheetDir);
      const result = await runRenderPipeline({
        root,
        manifest: parseRenderManifest(manifest({ subtitle_file: 'asr.ass' })),
        runId: 'run_case1',
        retries: 0,
      });
      expect(result.specPassed).toBe(true);
      expect(result.attempts).toBe(1);
      expect(result.durationMs).toBeGreaterThanOrEqual(1800);
      expect(result.durationMs).toBeLessThanOrEqual(2200);
      expect(Math.abs((result.loudness.output_i ?? 0) + 14)).toBeLessThanOrEqual(1);
      const finalPath = join(sheetDir, 'render', 'run_case1', 'final.mp4');
      expect((await stat(finalPath)).size).toBeGreaterThan(0);
      const probe = await runFfprobe(finalPath, { ffprobePath: await ffprobePath() });
      const spec = assertMediaSpec(probe, {
        width: 1080,
        height: 1920,
        fps: 30,
        videoCodec: 'h264',
        pixFmt: 'yuv420p',
        audioCodec: 'aac',
        sampleRate: 48000,
        channels: 2,
        targetDurationMs: 2000,
        durationToleranceMs: 200,
      });
      expect(spec.issues).toEqual([]);
      const log = await readFile(join(sheetDir, 'render', 'run_case1', 'ffmpeg.log'), 'utf8');
      expect(log).toContain('# loudnorm measurement');
      const probeJson = await readFile(join(sheetDir, 'render', 'run_case1', 'ffprobe.json'), 'utf8');
      expect(probeJson).not.toContain(sheetDir);
      expect(probeJson).not.toContain('filename');
      const used = JSON.parse(
        await readFile(join(sheetDir, 'render', 'run_case1', 'manifest.used.json'), 'utf8'),
      ) as { subtitle_used: boolean; run_id: string };
      expect(used.subtitle_used).toBe(true);
      expect(used.run_id).toBe('run_case1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('多片段 + 贴图区间 + BGM 混音：产物合规且日志含 amix/overlay', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      await makeVideo(sheetDir, ffmpeg);
      await makePng(sheetDir, ffmpeg);
      await makeBgm(sheetDir, ffmpeg);
      const multi = manifest({
        sources: { raw: 'media/素材 一.mp4', cover: 'media/cover.png', bgm: 'media/bgm.mp3' },
        timeline: [
          {
            order: 1,
            role: 'hook_reordered',
            source: 'raw',
            start_ms: 0,
            end_ms: 1000,
            overlay: { media: 'cover', offset_ms: 0, duration_ms: 500, motion: 'none' },
          },
          { order: 2, role: 'cta', source: 'raw', start_ms: 1500, end_ms: 2500 },
        ],
        audio: { bgm_source: 'bgm', bgm_volume: 0.18 },
      });
      const result = await runRenderPipeline({
        root,
        manifest: parseRenderManifest(multi),
        runId: 'run_case2',
        retries: 0,
      });
      expect(result.specPassed).toBe(true);
      expect(result.targetDurationMs).toBe(2000);
      expect(result.durationMs).toBeGreaterThanOrEqual(1800);
      expect(result.durationMs).toBeLessThanOrEqual(2200);
      const used = JSON.parse(
        await readFile(join(sheetDir, 'render', 'run_case2', 'manifest.used.json'), 'utf8'),
      ) as { filter_complex: string; overlay_count: number };
      expect(used.filter_complex).toContain('amix');
      expect(used.filter_complex).toContain('overlay');
      expect(used.overlay_count).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('无音轨源：生成静音轨并通过音频断言', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      const target = join(sheetDir, 'media', 'mute.mp4');
      makeSource(
        [
          ffmpeg,
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=0x102030:s=540x960:r=30:d=2',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '30',
          '-pix_fmt',
          'yuv420p',
          target,
        ],
        target,
      );
      const result = await runRenderPipeline({
        root,
        manifest: parseRenderManifest(
          manifest({ sources: { raw: 'media/mute.mp4' } }),
        ),
        runId: 'run_mute',
        retries: 0,
      });
      expect(result.specPassed).toBe(true);
      expect(result.loudness.measured).toBe(false);
      expect(result.durationMs).toBeGreaterThanOrEqual(1800);
      expect(result.durationMs).toBeLessThanOrEqual(2200);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('原声静音 + BGM：仍执行 loudnorm，响度接近 -14（非假成功）', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      const mute = join(sheetDir, 'media', 'mute.mp4');
      makeSource(
        [
          ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'color=c=0x102030:s=540x960:r=30:d=2',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
          mute,
        ],
        mute,
      );
      await makeBgm(sheetDir, ffmpeg);
      const result = await runRenderPipeline({
        root,
        manifest: parseRenderManifest(
          manifest({
            sources: { raw: 'media/mute.mp4', bgm: 'media/bgm.mp3' },
            audio: { bgm_source: 'bgm', bgm_volume: 0.18 },
          }),
        ),
        runId: 'run_mute_bgm',
        retries: 0,
      });
      expect(result.specPassed).toBe(true);
      expect(result.loudness.measured).toBe(true);
      expect(result.loudness.output_i).not.toBeNull();
      expect(Math.abs((result.loudness.output_i ?? 0) + 14)).toBeLessThanOrEqual(1);
      expect(result.durationMs).toBeGreaterThanOrEqual(1800);
      expect(result.durationMs).toBeLessThanOrEqual(2200);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('bgm_volume 0/0.18/1 进入滤镜串（原声存在时均归一达标）', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      await makeVideo(sheetDir, ffmpeg);
      await makeBgm(sheetDir, ffmpeg);
      const filters: string[] = [];
      for (const [index, volume] of [0, 0.18, 1].entries()) {
        const plan = await planRenderPipeline({
          root,
          manifest: parseRenderManifest(
            manifest({
              sources: { raw: 'media/素材 一.mp4', bgm: 'media/bgm.mp3' },
              audio: { bgm_source: 'bgm', bgm_volume: volume },
            }),
          ),
          runId: `run_vol_${String(index)}`,
          retries: 0,
        });
        const filter = plan.renderCommandFor(null).filterComplex;
        expect(filter).toContain(`volume=${volume.toFixed(3)}[bgmvol]`);
        filters.push(filter);
      }
      expect(filters[0]).toContain('volume=0.000[bgmvol]');
      expect(filters[1]).toContain('volume=0.180[bgmvol]');
      expect(filters[2]).toContain('volume=1.000[bgmvol]');

      // 0 档 BGM 被静音，与 1 档实测响度应有可测差异（原声相同）。
      const muted = await runRenderPipeline({
        root,
        manifest: parseRenderManifest(
          manifest({
            sources: { raw: 'media/素材 一.mp4', bgm: 'media/bgm.mp3' },
            audio: { bgm_source: 'bgm', bgm_volume: 0 },
          }),
        ),
        runId: 'run_vol0',
        retries: 0,
      });
      const full = await runRenderPipeline({
        root,
        manifest: parseRenderManifest(
          manifest({
            sources: { raw: 'media/素材 一.mp4', bgm: 'media/bgm.mp3' },
            audio: { bgm_source: 'bgm', bgm_volume: 1 },
          }),
        ),
        runId: 'run_vol1',
        retries: 0,
      });
      expect(muted.specPassed && full.specPassed).toBe(true);
      // 原声存在，故 0/1 档都归一到达标；音量差异体现在滤镜串（上面已断言）。
      expect(muted.loudness.measured && full.loudness.measured).toBe(true);
      expect(Math.abs((muted.loudness.output_i ?? 0) + 14)).toBeLessThanOrEqual(1);
      expect(Math.abs((full.loudness.output_i ?? 0) + 14)).toBeLessThanOrEqual(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 180_000);

  it('无原声且无 BGM：跳过 loudnorm（measured=false）', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      const mute = join(sheetDir, 'media', 'mute.mp4');
      makeSource(
        [
          ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'color=c=0x102030:s=540x960:r=30:d=2',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
          mute,
        ],
        mute,
      );
      const plan = await planRenderPipeline({
        root,
        manifest: parseRenderManifest(manifest({ sources: { raw: 'media/mute.mp4' } })),
        runId: 'run_silent_only',
        retries: 0,
      });
      expect(plan.silentAudio).toBe(true);
      expect(plan.needsLoudnorm).toBe(false);
      expect(plan.measureCommand).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('非法 manifest / 缺失素材 / 字幕不存在：MD_RENDER_VALIDATION 且零产物', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      await makeVideo(sheetDir, ffmpeg);

      const missing = await catchMdesk(
        runRenderPipeline({
          root,
          manifest: parseRenderManifest(manifest({ sources: { raw: 'media/不存在.mp4' } })),
          runId: 'run_missing',
          retries: 0,
        }),
      );
      expect(missing.code).toBe('MD_RENDER_VALIDATION');
      expect(missing.exitCode).toBe(1);

      const noSubtitle = await catchMdesk(
        runRenderPipeline({
          root,
          manifest: parseRenderManifest(manifest({ subtitle_file: 'asr.ass' })),
          runId: 'run_nosub',
          retries: 0,
        }),
      );
      expect(noSubtitle.code).toBe('MD_RENDER_VALIDATION');

      const badRun = await catchMdesk(
        runRenderPipeline({
          root,
          manifest: parseRenderManifest(manifest()),
          runId: '../escape',
          retries: 0,
        }),
      );
      expect(badRun.code).toBe('MD_RENDER_VALIDATION');

      await expect(stat(join(sheetDir, 'render', 'run_missing', 'final.mp4'))).rejects.toThrow();
      await expect(stat(join(sheetDir, 'render', 'run_nosub', 'final.mp4'))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('ffprobe 验收不符（时长越界）→ 重试 1 次后失败，不产出 final.mp4，保留中间件', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      const ffprobe = await ffprobePath();
      await makeVideo(sheetDir, ffmpeg);
      let attempts = 0;
      const failing = await catchMdesk(
        runRenderPipeline({
          root,
          manifest: parseRenderManifest(manifest()),
          runId: 'run_retry',
          retries: 1,
          runCommand: async (command) => {
            if (command.outputPath === '') {
              // loudnorm 测量：返回可解析结果，确保进入渲染重试路径。
              return {
                stdout: '',
                stderr:
                  '{"input_i":"-14.0","input_tp":"-9.0","input_lra":"0.0","input_thresh":"-24.0","target_offset":"0.0"}',
              };
            }
            attempts += 1;
            return { stdout: '', stderr: '' };
          },
          probe: async (path) => {
            if (path.endsWith('final.tmp.mp4')) {
              return {
                streams: [
                  {
                    codec_type: 'video',
                    codec_name: 'h264',
                    width: 1080,
                    height: 1920,
                    avg_frame_rate: '30/1',
                    pix_fmt: 'yuv420p',
                  },
                  { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2 },
                ],
                format: { duration: '9.000' },
              };
            }
            return runFfprobe(path, { ffprobePath: ffprobe });
          },
        }),
      );
      expect(attempts).toBe(2);
      expect(failing.code).toBe('MD_RENDER_FAILED');
      await expect(stat(join(sheetDir, 'render', 'run_retry', 'final.mp4'))).rejects.toThrow();
      // 中间件保留：manifest.used.json + ffmpeg.log
      expect((await stat(join(sheetDir, 'render', 'run_retry', 'manifest.used.json'))).size).toBeGreaterThan(0);
      expect((await stat(join(sheetDir, 'render', 'run_retry', 'ffmpeg.log'))).size).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  it('planRenderPipeline：ASS 走 cwd 相对文件名，规避 Windows 中文路径', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpeg = await ffmpegPath();
      await makeVideo(sheetDir, ffmpeg);
      await makeAss(sheetDir);
      const plan = await planRenderPipeline({
        root,
        manifest: parseRenderManifest(manifest({ subtitle_file: 'asr.ass' })),
        runId: 'run_plan',
        retries: 0,
      });
      expect(plan.subtitleUsed).toBe(true);
      expect(plan.measureCommand).toBeDefined();
      const render = plan.renderCommandFor(null);
      expect(render.cwd).toBe(sheetDir);
      expect(render.filterComplex).toContain('ass=asr.ass');
      expect(render.filterComplex).not.toContain(sheetDir);
      expect(render.filterComplex).not.toContain(String.fromCharCode(92));
      expect(render.shell).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('loudnorm JSON 解析（失败路径不假成功）', () => {
  it('解析测量与输出；非法 JSON 返回 null', () => {
    const measurement = parseLoudnormMeasurement(
      'noise\n{\n"input_i" : "-14.07",\n"input_tp" : "-9.77",\n"input_lra" : "0.00",\n"input_thresh" : "-24.07",\n"target_offset" : "0.01"\n}',
    );
    expect(measurement).toEqual({
      input_i: -14.07,
      input_tp: -9.77,
      input_lra: 0,
      input_thresh: -24.07,
      target_offset: 0.01,
    });
    const output = parseOutputLoudness('{"output_i" : "-14.01", "output_tp" : "-9.75"}');
    expect(output).toEqual({ output_i: -14.01, output_tp: -9.75 });
    expect(parseLoudnormMeasurement('no json')).toBeNull();
    expect(parseOutputLoudness('{"output_i" : "-inf"}')).toEqual({ output_i: null, output_tp: null });
  });
});
