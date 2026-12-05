import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseEditPlan, MdeskError } from '@mediadesk/core';
import {
  editPlanToRenderManifest,
  parseRenderManifest,
  validateRenderManifest,
} from '../src/index.js';

const ACCOUNT = 'acc_main';
const SHEET = '20260101_120000_abcd';
const GENERATED = '2026-01-02T00:00:00.000Z';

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
    sources: { raw: 'media/raw.mp4' },
    timeline: [
      { order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 1000 },
    ],
    ffmpeg_version: '6.1.1-essentials_build-www.gyan.dev',
    generated_at: GENERATED,
    ...overrides,
  };
}

async function makeWorkspace(): Promise<{ root: string; sheetDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-render-manifest-'));
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'media'), { recursive: true });
  await writeFile(join(sheetDir, 'media', 'raw.mp4'), 'not-real-video');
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

describe('render_manifest 解析与素材校验', () => {
  it('合法 manifest 通过并解析出 source 绝对路径', async () => {
    const workspace = await makeWorkspace();
    try {
      const parsed = parseRenderManifest(manifest());
      expect(parsed.output.width).toBe(1080);
      const validated = await validateRenderManifest(manifest(), { root: workspace.root });
      expect(validated.sourcePaths['raw']).toBe(join(workspace.sheetDir, 'media', 'raw.mp4'));
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('素材缺失 → MD_RENDER_VALIDATION，不产生 sourcePaths', async () => {
    const workspace = await makeWorkspace();
    try {
      await rm(join(workspace.sheetDir, 'media', 'raw.mp4'), { force: true });
      const error = await catchMdesk(
        validateRenderManifest(manifest(), { root: workspace.root }),
      );
      expect(error.code).toBe('MD_RENDER_VALIDATION');
      expect(error.exitCode).toBe(1);
      expect((error.details as { issues: Array<{ path: string }> }).issues[0]?.path).toBe(
        'sources.raw',
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('BGM、public_pool 素材与目录素材分别校验', async () => {
    const workspace = await makeWorkspace();
    try {
      await writeFile(join(workspace.sheetDir, 'media', 'bgm.mp3'), 'bgm');
      const withBgm = manifest({
        sources: { raw: 'media/raw.mp4', bgm: 'media/bgm.mp3' },
        audio: { bgm_source: 'bgm', bgm_volume: 0.2 },
      });
      const validated = await validateRenderManifest(withBgm, { root: workspace.root });
      expect(validated.bgmPath).toBe(join(workspace.sheetDir, 'media', 'bgm.mp3'));

      const publicRoot = join(workspace.root, 'public_pool', 'materials', 'assets', 'a.mp4');
      await mkdir(dirname(publicRoot), { recursive: true });
      await writeFile(publicRoot, 'asset');
      const publicManifest = manifest({ sources: { raw: 'public_pool/materials/assets/a.mp4' } });
      const publicValidated = await validateRenderManifest(publicManifest, { root: workspace.root });
      expect(publicValidated.sourcePaths['raw']).toBe(publicRoot);

      await mkdir(join(workspace.sheetDir, 'media', 'dir-asset'), { recursive: true });
      const dirManifest = manifest({
        sources: { raw: 'media/raw.mp4', dir: 'media/dir-asset' },
        timeline: [{ order: 1, role: 'body', source: 'dir', start_ms: 0, end_ms: 1000 }],
      });
      const dirError = await catchMdesk(validateRenderManifest(dirManifest, { root: workspace.root }));
      expect(dirError.code).toBe('MD_RENDER_VALIDATION');
      expect((dirError.details as { issues: Array<{ code: string }> }).issues[0]?.code).toBe(
        'SOURCE_NOT_FILE',
      );

      const missingBgm = manifest({
        sources: { raw: 'media/raw.mp4', bgm: 'media/missing-bgm.mp3' },
        audio: { bgm_source: 'bgm', bgm_volume: 0.2 },
      });
      const bgmError = await catchMdesk(validateRenderManifest(missingBgm, { root: workspace.root }));
      expect(bgmError.code).toBe('MD_RENDER_VALIDATION');
      expect((bgmError.details as { issues: Array<{ code: string }> }).issues[0]?.code).toBe(
        'SOURCE_MISSING',
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('edit_plan → manifest 保留 timeline 顺序、overlay 与 subtitle', async () => {
    const plan = parseEditPlan(
      JSON.parse(
        await readFile(new URL('../../core/test/fixtures/edit_plan.valid.json', import.meta.url), 'utf8'),
      ) as unknown,
    );
    const converted = editPlanToRenderManifest(plan, {
      ffmpegVersion: '6.1.1-essentials_build-www.gyan.dev',
      generatedAt: GENERATED,
    });
    expect(converted.timeline[1]?.subtitle).toBe('关注我领模板');
    expect(converted.timeline[0]?.overlay?.media).toBe('overlay');
    expect(converted.timeline[0]?.order).toBe(1);
    expect(converted.output.crf).toBe(20);
    expect(converted.sources).toEqual(plan.source_media);
  });

  it('非法规格/时间戳/引用 source 统一 MD_RENDER_VALIDATION', () => {
    for (const value of [
      manifest({ output: { ...(manifest()['output'] as object), crf: 30 } }),
      manifest({
        timeline: [{ order: 1, role: 'body', source: 'raw', start_ms: 1000, end_ms: 1000 }],
      }),
      manifest({
        timeline: [{ order: 1, role: 'body', source: 'ghost', start_ms: 0, end_ms: 1000 }],
      }),
    ]) {
      const error = (() => {
        try {
          parseRenderManifest(value);
        } catch (caught) {
          expect(caught).toBeInstanceOf(MdeskError);
          return caught as MdeskError;
        }
        throw new Error('预期抛出 MdeskError，但未抛出');
      })();
      expect(error.code).toBe('MD_RENDER_VALIDATION');
      expect(error.exitCode).toBe(1);
    }
  });
});
