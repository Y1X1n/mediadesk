import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  loadSheetRenderManifest,
  planRenderPipeline,
  resolveFfmpegPath,
  runSheetRender,
} from '../src/index.js';

const ACCOUNT = 'acc_svc';
const SHEET = '20260103_120000_abcd';

function ffmpeg(args: string[]): void {
  const result = spawnSync(args[0] as string, args.slice(1), { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`fixture 生成失败: ${result.stderr}`);
  }
}

async function makeWorkspace(): Promise<{ root: string; sheetDir: string; ffmpegPath: string }> {
  const ffmpegPath = await resolveFfmpegPath({ allowPathFallback: false });
  const root = await mkdtemp(join(tmpdir(), 'mdesk-render-svc-'));
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  await mkdir(join(sheetDir, 'plans'), { recursive: true });
  ffmpeg([
    ffmpegPath,
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x305080:s=540x960:r=30:d=2',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '30',
    '-pix_fmt',
    'yuv420p',
    join(sheetDir, 'media', 'raw.mp4'),
  ]);
  return { root, sheetDir, ffmpegPath };
}

function sheetJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    sheet_id: SHEET,
    account_id: ACCOUNT,
    status: '5_edited',
    created_at: '2026-01-03T12:00:00.000Z',
    updated_at: '2026-01-03T12:00:00.000Z',
    status_history: [{ from: null, to: '5_edited', at: '2026-01-03T12:00:00.000Z' }],
    step1_brief: { core_story: '服务层测试' },
    step5_edit: { edit_plan_path: 'plans/edit_plan.json' },
    ...overrides,
  };
}

function editPlan(): Record<string, unknown> {
  return {
    schema_version: 1,
    sheet_id: SHEET,
    account_id: ACCOUNT,
    template_draft: 'templates/master',
    source_media: { raw: 'media/raw.mp4' },
    director_summary: '单段无音轨。',
    timeline: [{ order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 1500 }],
  };
}

async function writeSheet(sheetDir: string, overrides: Record<string, unknown> = {}): Promise<void> {
  await writeFile(join(sheetDir, 'sheet.json'), JSON.stringify(sheetJson(overrides)), 'utf8');
  await writeFile(join(sheetDir, 'plans', 'edit_plan.json'), JSON.stringify(editPlan()), 'utf8');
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

describe('视频能力默认禁用（v3.0）', () => {
  it('默认 capabilities 关闭：runSheetRender 抛 MD_CAPABILITY_DISABLED，且不写 render 目录', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      await writeSheet(sheetDir);
      let error: unknown;
      try {
        await runSheetRender({ root, accountId: ACCOUNT, sheetId: SHEET, runId: 'run_off1' });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(MdeskError);
      const mdesk = error as MdeskError;
      expect(mdesk.code).toBe('MD_CAPABILITY_DISABLED');
      expect(mdesk.exitCode).toBe(2);
      expect(mdesk.message).toContain('MEDIADESK_VIDEO_ENABLED=1');
      await expect(stat(join(sheetDir, 'render'))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('loadSheetRenderManifest：edit_plan → manifest 与服务层校验', () => {
  it('按账号+sheet 定位；edit_plan 转换；自动探测 asr.ass', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      await writeSheet(sheetDir);
      await writeFile(join(sheetDir, 'asr.ass'), '[Script Info]' + String.fromCharCode(10), 'utf8');
      const { manifest, reference } = await loadSheetRenderManifest({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
      });
      expect(reference.accountId).toBe(ACCOUNT);
      expect(manifest.sheet_id).toBe(SHEET);
      expect(manifest.timeline).toHaveLength(1);
      expect(manifest.subtitle_file).toBe('asr.ass');
      expect(manifest.ffmpeg_version.length).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('缺省账号自动扫描；显式 manifest 优先；--subtitle 覆盖', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      await writeSheet(sheetDir);
      await writeFile(
        join(sheetDir, 'render_manifest.json'),
        JSON.stringify({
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
          sources: { raw: 'media/raw.mp4' },
          timeline: [{ order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 1000 }],
          ffmpeg_version: '6.1.1',
          generated_at: '2026-01-03T12:00:00.000Z',
        }),
        'utf8',
      );
      await writeFile(join(sheetDir, 'custom.ass'), '[Script Info]' + String.fromCharCode(10), 'utf8');
      const auto = await loadSheetRenderManifest({ root, sheetId: SHEET, subtitleFile: 'custom.ass' });
      expect(auto.reference.accountId).toBe(ACCOUNT);
      expect(auto.manifest.subtitle_file).toBe('custom.ass');
      const explicit = await loadSheetRenderManifest({
        root,
        sheetId: SHEET,
        manifestPath: 'render_manifest.json',
      });
      expect(explicit.manifest.subtitle_file).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('缺 edit_plan/render_manifest、账号不一致、sheet 非法：MD_RENDER_VALIDATION', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      await writeFile(join(sheetDir, 'sheet.json'), JSON.stringify(sheetJson({ step5_edit: {} })), 'utf8');
      const missing = await catchMdesk(
        loadSheetRenderManifest({ root, accountId: ACCOUNT, sheetId: SHEET }),
      );
      expect(missing.code).toBe('MD_RENDER_VALIDATION');

      await writeSheet(sheetDir);
      const mismatch = await catchMdesk(
        loadSheetRenderManifest({ root, accountId: 'acc_other', sheetId: SHEET }),
      );
      expect(mismatch.code).toBe('MD_RENDER_VALIDATION');

      const badId = await catchMdesk(
        loadSheetRenderManifest({ root, sheetId: 'not-a-sheet' }),
      );
      expect(badId.code).toBe('MD_RENDER_VALIDATION');

      const notFound = await catchMdesk(
        loadSheetRenderManifest({ root, sheetId: '20260103_120000_ffff' }),
      );
      expect(notFound.code).toBe('MD_RENDER_VALIDATION');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('runSheetRender 端到端（无音轨静音轨）返回相对产物路径', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      await writeSheet(sheetDir);
      const result = await runSheetRender({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        runId: 'run_svc1',
        retries: 0,
        capabilities: { video_render: true, jianying_export: true },
      });
      expect(result.specPassed).toBe(true);
      expect(result.subtitleUsed).toBe(false);
      expect(result.outputFile).toBe('render/run_svc1/final.mp4');
      expect(result.durationMs).toBeGreaterThanOrEqual(1300);
      expect(result.durationMs).toBeLessThanOrEqual(1700);
      expect((await readFile(join(sheetDir, 'render', 'run_svc1', 'loudness.json'), 'utf8')).length).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('pipeline 分支：缩放/贴图动效/转场拒绝', () => {
  it('scale>1、scale<1 与 zoompan 动效进入滤镜链；非硬切转场拒绝', async () => {
    const { root, sheetDir } = await makeWorkspace();
    try {
      const ffmpegPath = await resolveFfmpegPath({ allowPathFallback: false });
      ffmpeg([
        ffmpegPath,
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x00ff00:s=540x960:d=1',
        '-frames:v',
        '1',
        join(sheetDir, 'media', 'cover.png'),
      ]);
      const base = {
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
        sources: { raw: 'media/raw.mp4', cover: 'media/cover.png' },
        timeline: [
          {
            order: 1,
            role: 'body',
            source: 'raw',
            start_ms: 0,
            end_ms: 1000,
            scale: 1.2,
            overlay: { media: 'cover', offset_ms: 100, duration_ms: 400, motion: 'slow_zoom_in' },
          },
          {
            order: 2,
            role: 'cta',
            source: 'raw',
            start_ms: 1000,
            end_ms: 1800,
            scale: 0.9,
            overlay: { media: 'cover', offset_ms: 0, duration_ms: 300, motion: 'slow_zoom_out' },
          },
        ],
        ffmpeg_version: '6.1.1',
        generated_at: '2026-01-03T12:00:00.000Z',
      };
      const { parseRenderManifest } = await import('@mediadesk/core');
      const plan = await planRenderPipeline({
        root,
        manifest: parseRenderManifest(base),
        runId: 'run_filters',
      });
      const filter = plan.renderCommandFor(null).filterComplex;
      expect(filter).toContain('zoompan');
      expect(filter).toContain('pad=1080:1920');
      expect(filter).toContain('overlay=');
      // 同一贴图素材只接入一个输入；两段各一次 overlay 合成。
      expect(plan.overlayCount).toBe(1);
      expect(filter.match(/overlay=/g)).toHaveLength(2);
      expect(plan.silentAudio).toBe(true);
      expect(plan.measureCommand).toBeUndefined();

      const bad = {
        ...base,
        timeline: [
          { order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 1000, transition: { type: 'xfade' } },
        ],
      };
      const rejected = await catchMdesk(
        planRenderPipeline({ root, manifest: parseRenderManifest(bad), runId: 'run_xfade' }),
      );
      expect(rejected.code).toBe('MD_RENDER_VALIDATION');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
