import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MdeskError, parseRenderManifest } from '@mediadesk/core';
import {
  JianyingAdapter,
  assertSupportedVersion,
  detectDraftVersion,
  exportJianyingDraft,
  findDraftByName,
  jianyingCapabilities,
  listDrafts,
  loadJianyingVersions,
  locateDraftRoot,
  parseJianyingVersions,
  readDraftContent,
} from '../src/index.js';

const ACCOUNT = 'acc_jy';
const SHEET = '20260105_120000_abcd';

function versions(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    jianying: {
      enabled: true,
      versions: [{ version: '5.9.0', app_version: '5.9.0' }],
    },
    ...overrides,
  };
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
    sources: { raw: 'media/raw.mp4', broll: 'media/broll.mp4', sticker: 'media/sticker.png' },
    timeline: [
      { order: 1, role: 'body', source: 'raw', start_ms: 0, end_ms: 1200, subtitle: '第一句。' },
      {
        order: 2,
        role: 'broll',
        source: 'broll',
        start_ms: 500,
        end_ms: 1800,
        scale: 1.2,
        overlay: { media: 'sticker', offset_ms: 200, duration_ms: 600, motion: 'slow_zoom_in' },
      },
      { order: 3, role: 'cta', source: 'raw', start_ms: 2000, end_ms: 3200, subtitle: '关注我。' },
    ],
    ffmpeg_version: '6.1.1',
    generated_at: '2026-01-05T12:00:00.000Z',
    ...overrides,
  };
}

function draftContent(version: string | number = '5.9.0', appVersion = '5.9.0'): Record<string, unknown> {
  return {
    version,
    app_version: appVersion,
    canvas_config: { width: 1080, height: 1920 },
    materials: { videos: [], texts: [] },
    tracks: [],
  };
}

async function makeTemplate(
  root: string,
  name = 'master',
  content: Record<string, unknown> = draftContent(),
): Promise<string> {
  const templateDir = join(root, 'templates', name);
  await mkdir(join(templateDir, 'Resources'), { recursive: true });
  await writeFile(join(templateDir, 'draft_content.json'), JSON.stringify(content, null, 2));
  await writeFile(join(templateDir, 'draft_meta_info.json'), JSON.stringify({ name }));
  await writeFile(join(templateDir, 'Resources', 'placeholder.txt'), 'master-asset');
  return templateDir;
}

async function makeWorkspace(): Promise<{ root: string; draftRoot: string; templateDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-jy-'));
  const draftRoot = join(root, 'drafts');
  await mkdir(draftRoot, { recursive: true });
  const templateDir = await makeTemplate(root);
  return { root, draftRoot, templateDir };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

describe('剪映版本白名单', () => {
  it('白名单命中；未知版本/app_version 不符/缺版本 → MD_JIANYING_VERSION_UNSUPPORTED', () => {
    const parsed = parseJianyingVersions(versions());
    expect(assertSupportedVersion({ version: '5.9.0', appVersion: '5.9.0' }, parsed).version).toBe('5.9.0');

    for (const info of [
      { version: '9.9.9', appVersion: '9.9.9' },
      { version: '5.9.0', appVersion: '5.9.1' },
      { version: '', appVersion: '5.9.0' },
    ]) {
      try {
        assertSupportedVersion(info, parsed);
        throw new Error('预期拒绝');
      } catch (error) {
        expect((error as MdeskError).code).toBe('MD_JIANYING_VERSION_UNSUPPORTED');
        expect((error as MdeskError).details).toMatchObject({ mp4_retained: true });
      }
    }
  });

  it('白名单未声明 app_version 时只比对 version', () => {
    const parsed = parseJianyingVersions({
      schema_version: 1,
      jianying: { enabled: true, versions: [{ version: '5.9.0' }] },
    });
    expect(assertSupportedVersion({ version: '5.9.0', appVersion: 'whatever' }, parsed).version).toBe('5.9.0');
  });

  it('配置文件非法/缺失/非 JSON → MD_JIANYING_EXPORT_INVALID；示例配置可解析', async () => {
    expect(() => parseJianyingVersions({ schema_version: 2 })).toThrow(MdeskError);
    const root = await mkdtemp(join(tmpdir(), 'mdesk-jy-cfg-'));
    try {
      expect((await catchMdesk(loadJianyingVersions(join(root, 'nope.json')))).code).toBe(
        'MD_JIANYING_EXPORT_INVALID',
      );
      const broken = join(root, 'broken.json');
      await writeFile(broken, '{oops');
      expect((await catchMdesk(loadJianyingVersions(broken))).code).toBe('MD_JIANYING_EXPORT_INVALID');

      const example = new URL('../../../config/jianying_versions.example.json', import.meta.url);
      const loaded = await loadJianyingVersions(fileURLToPath(example));
      expect(loaded.jianying.enabled).toBe(false);
      expect(loaded.jianying.versions.length).toBeGreaterThan(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('detectDraftVersion 读取 version/app_version；缺失/非法 JSON → MD_JIANYING_VERSION_UNSUPPORTED', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-jy-ver-'));
    try {
      const file = join(root, 'draft_content.json');
      await writeFile(file, JSON.stringify(draftContent(123, '1.0')));
      expect(await detectDraftVersion(file)).toEqual({ version: '123', appVersion: '1.0' });

      await writeFile(file, JSON.stringify({ version: '5.9.0' }));
      expect(await detectDraftVersion(file)).toEqual({ version: '5.9.0' });

      await writeFile(file, '{bad');
      expect((await catchMdesk(detectDraftVersion(file))).code).toBe('MD_JIANYING_VERSION_UNSUPPORTED');

      await writeFile(file, JSON.stringify({ no: 'version' }));
      expect((await catchMdesk(detectDraftVersion(file))).code).toBe('MD_JIANYING_VERSION_UNSUPPORTED');

      await writeFile(file, JSON.stringify(['array']));
      expect((await catchMdesk(detectDraftVersion(file))).code).toBe('MD_JIANYING_VERSION_UNSUPPORTED');

      expect((await catchMdesk(detectDraftVersion(join(root, 'missing.json')))).code).toBe(
        'MD_JIANYING_VERSION_UNSUPPORTED',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('剪映草稿目录定位（只读）', () => {
  it('配置覆盖 > 环境变量 > 平台默认；找不到 → MD_JIANYING_DIR_NOT_FOUND', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-jy-loc-'));
    try {
      const override = join(root, 'override');
      const envDir = join(root, 'env');
      const home = join(root, 'home');
      const platformDefault = join(home, 'AppData', 'Local', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft');
      await mkdir(override, { recursive: true });
      await mkdir(envDir, { recursive: true });
      await mkdir(platformDefault, { recursive: true });

      expect(await locateDraftRoot({ overrideDir: override, env: { JIANYING_DRAFT_DIR: envDir }, homeDir: home, platform: 'win32' })).toEqual({
        dir: override,
        source: 'override',
      });
      expect(await locateDraftRoot({ env: { JIANYING_DRAFT_DIR: envDir }, homeDir: home, platform: 'win32' })).toEqual({
        dir: envDir,
        source: 'env',
      });
      expect(await locateDraftRoot({ env: {}, homeDir: home, platform: 'win32' })).toEqual({
        dir: platformDefault,
        source: 'default',
      });

      const missing = await catchMdesk(
        locateDraftRoot({ env: {}, homeDir: join(root, 'empty-home'), platform: 'win32' }),
      );
      expect(missing.code).toBe('MD_JIANYING_DIR_NOT_FOUND');
      expect(missing.details).toMatchObject({ mp4_retained: true });
      const unsupportedPlatform = await catchMdesk(
        locateDraftRoot({ env: {}, homeDir: home, platform: 'aix' as NodeJS.Platform }),
      );
      expect(unsupportedPlatform.code).toBe('MD_JIANYING_DIR_NOT_FOUND');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('listDrafts/findDraftByName 只读枚举；不可读目录 → MD_JIANYING_DIR_NOT_FOUND', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-jy-list-'));
    try {
      await makeTemplate(root, 'a-draft');
      await mkdir(join(root, 'drafts', 'empty'), { recursive: true });
      const drafts = await listDrafts(join(root, 'templates'));
      expect(drafts.map((draft) => draft.name)).toEqual(['a-draft']);
      expect(drafts[0]?.hasDraftContent).toBe(true);
      expect((await findDraftByName(join(root, 'templates'), 'a-draft'))?.name).toBe('a-draft');
      expect(await findDraftByName(join(root, 'templates'), 'missing')).toBeUndefined();
      const missing = await catchMdesk(listDrafts(join(root, 'nope')));
      expect(missing.code).toBe('MD_JIANYING_DIR_NOT_FOUND');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('剪映草稿导出（fixture 母版）', () => {
  it('克隆母版并写入主轨/字幕/配图副轨；不修改母版', async () => {
    const workspace = await makeWorkspace();
    try {
      const parsedManifest = parseRenderManifest(manifest());
      const parsedVersions = parseJianyingVersions(versions());
      const templateBefore = await readFile(join(workspace.templateDir, 'draft_content.json'), 'utf8');

      const result = await exportJianyingDraft({
        templateDir: workspace.templateDir,
        draftRoot: workspace.draftRoot,
        draftName: '媒体桌测试草稿',
        versions: parsedVersions,
        manifest: parsedManifest,
        now: () => new Date('2026-01-05T13:00:00.000Z'),
      });
      expect(result.draftName).toBe('媒体桌测试草稿');
      expect(result.version.version).toBe('5.9.0');
      expect(result.trackCounts).toEqual({ video: 4, text: 2 });
      expect(result.segmentCount).toBe(6);

      const content = await readDraftContent(result.draftDir);
      expect(content['version']).toBe('5.9.0');
      expect(content['app_version']).toBe('5.9.0');
      expect(content['canvas_config']).toEqual({ width: 1080, height: 1920, ratio: '9:16' });
      const tracks = content['tracks'] as Array<{ type: string; segments: Array<Record<string, unknown>> }>;
      expect(tracks.map((track) => track.type)).toEqual(['video', 'text', 'video']);
      expect(tracks[0]?.segments).toHaveLength(3);
      expect(tracks[1]?.segments).toHaveLength(2);
      expect(tracks[2]?.segments).toHaveLength(1);
      // 时间轴：1200ms → 1800ms → 3200ms，微秒。
      expect(tracks[0]?.segments.map((segment) => segment['target_timerange'])).toEqual([
        { start: 0, duration: 1_200_000 },
        { start: 1_200_000, duration: 1_300_000 },
        { start: 2_500_000, duration: 1_200_000 },
      ]);
      expect(tracks[1]?.segments.map((segment) => segment['target_timerange'])).toEqual([
        { start: 0, duration: 1_200_000 },
        { start: 2_500_000, duration: 1_200_000 },
      ]);
      expect(tracks[2]?.segments[0]?.['target_timerange']).toEqual({ start: 1_400_000, duration: 600_000 });
      const materials = content['materials'] as { videos: unknown[]; texts: unknown[] };
      expect(materials.videos).toHaveLength(4);
      expect(materials.texts).toHaveLength(2);
      expect(content['mediadesk']).toMatchObject({
        sheet_id: SHEET,
        account_id: ACCOUNT,
        generated_at: '2026-01-05T13:00:00.000Z',
      });

      // 母版内容未变，副本包含母版资源。
      expect(await readFile(join(workspace.templateDir, 'draft_content.json'), 'utf8')).toBe(templateBefore);
      expect(await exists(join(result.draftDir, 'Resources', 'placeholder.txt'))).toBe(true);
      expect(await exists(join(result.draftDir, 'draft_meta_info.json'))).toBe(true);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('未知版本 → MD_JIANYING_VERSION_UNSUPPORTED 且不创建草稿', async () => {
    const workspace = await makeWorkspace();
    try {
      await writeFile(
        join(workspace.templateDir, 'draft_content.json'),
        JSON.stringify(draftContent('9.9.9', '9.9.9')),
      );
      const error = await catchMdesk(
        exportJianyingDraft({
            templateDir: workspace.templateDir,
          draftRoot: workspace.draftRoot,
          draftName: 'unsupported',
          versions: parseJianyingVersions(versions()),
          manifest: parseRenderManifest(manifest()),
        }),
      );
      expect(error.code).toBe('MD_JIANYING_VERSION_UNSUPPORTED');
      expect(await exists(join(workspace.draftRoot, 'unsupported', 'draft_content.json'))).toBe(false);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('目标草稿已存在/母版缺失/草稿根缺失/非法名称 → MD_JIANYING_EXPORT_INVALID，不覆盖', async () => {
    const workspace = await makeWorkspace();
    try {
      const parsedManifest = parseRenderManifest(manifest());
      const parsedVersions = parseJianyingVersions(versions());
      const existing = join(workspace.draftRoot, 'existing');
      await mkdir(existing, { recursive: true });
      await writeFile(join(existing, 'draft_content.json'), '{"keep":true}');

      const base = {
        templateDir: workspace.templateDir,
        draftRoot: workspace.draftRoot,
        versions: parsedVersions,
        manifest: parsedManifest,
      };
      expect((await catchMdesk(exportJianyingDraft({ ...base, draftName: 'existing' }))).code).toBe(
        'MD_JIANYING_EXPORT_INVALID',
      );
      expect(await readFile(join(existing, 'draft_content.json'), 'utf8')).toBe('{"keep":true}');

      expect(
        (await catchMdesk(exportJianyingDraft({ ...base, draftName: 'bad/name' }))).code,
      ).toBe('MD_JIANYING_EXPORT_INVALID');
      expect(
        (await catchMdesk(exportJianyingDraft({ ...base, draftName: 'ok', templateDir: join(workspace.root, 'nope') })))
          .code,
      ).toBe('MD_JIANYING_EXPORT_INVALID');
      expect(
        (await catchMdesk(exportJianyingDraft({ ...base, draftName: 'ok', draftRoot: join(workspace.root, 'nope') })))
          .code,
      ).toBe('MD_JIANYING_EXPORT_INVALID');
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('写入失败回滚半成品并保留母版', async () => {
    const workspace = await makeWorkspace();
    try {
      const templateBefore = await readFile(join(workspace.templateDir, 'draft_content.json'), 'utf8');
      const error = await catchMdesk(
        exportJianyingDraft({
            templateDir: workspace.templateDir,
          draftRoot: workspace.draftRoot,
          draftName: 'rollback',
          versions: parseJianyingVersions(versions()),
          manifest: parseRenderManifest(manifest()),
          writeDraftContent: async () => {
            throw new Error('disk full');
          },
        }),
      );
      expect(error.code).toBe('MD_JIANYING_EXPORT_INVALID');
      expect(await exists(join(workspace.draftRoot, 'rollback', 'draft_content.json'))).toBe(false);
      expect(await exists(join(workspace.draftRoot, 'rollback', 'draft_meta_info.json'))).toBe(false);
      expect(await readFile(join(workspace.templateDir, 'draft_content.json'), 'utf8')).toBe(templateBefore);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('capabilities：开关关闭/未知版本 → draftExport=false；白名单 → true', async () => {
    const workspace = await makeWorkspace();
    try {
      const enabled = parseJianyingVersions(versions());
      expect(await jianyingCapabilities(workspace.templateDir, enabled)).toEqual({
        draftExport: true,
        version: '5.9.0',
        supportedVersions: ['5.9.0'],
      });
      const disabled = parseJianyingVersions(versions({ jianying: { enabled: false, versions: [] } }));
      expect((await jianyingCapabilities(workspace.templateDir, disabled)).draftExport).toBe(false);
      expect((await jianyingCapabilities(join(workspace.root, 'missing'), enabled)).draftExport).toBe(false);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('JianyingAdapter：detectVersion/capabilities/exportDraft 与开关关闭零导出', async () => {
    const workspace = await makeWorkspace();
    try {
      const adapter = new JianyingAdapter({
        versions: parseJianyingVersions(versions()),
        draftRoot: workspace.draftRoot,
        capabilities: { video_render: true, jianying_export: true },
      });
      expect(adapter.enabled).toBe(true);
      expect(await adapter.detectVersion(workspace.templateDir)).toEqual({ version: '5.9.0', appVersion: '5.9.0' });
      expect(await adapter.capabilities(workspace.templateDir)).toEqual({
        draftExport: true,
        version: '5.9.0',
        supportedVersions: ['5.9.0'],
      });
      const result = await adapter.exportDraft({
        templateDir: workspace.templateDir,
        draftName: 'adapter-draft',
        manifest: parseRenderManifest(manifest()),
      });
      expect(result.draftName).toBe('adapter-draft');
      expect(await readDraftContent(result.draftDir)).toMatchObject({ version: '5.9.0' });

      const disabled = new JianyingAdapter({
        versions: parseJianyingVersions(versions({ jianying: { enabled: false, versions: [] } })),
        draftRoot: workspace.draftRoot,
      });
      expect(await disabled.capabilities(workspace.templateDir)).toEqual({
        draftExport: false,
        supportedVersions: [],
      });
      expect(
        (await catchMdesk(
          disabled.exportDraft({
            templateDir: workspace.templateDir,
            draftName: 'disabled-draft',
            manifest: parseRenderManifest(manifest()),
          }),
        )).code,
      ).toBe('MD_JIANYING_VERSION_UNSUPPORTED');
      expect(await exists(join(workspace.draftRoot, 'disabled-draft', 'draft_content.json'))).toBe(false);
      // 版本不在白名单：capabilities 返回 false，不写草稿。
      const unsupported = new JianyingAdapter({
        versions: parseJianyingVersions(versions({ jianying: { enabled: true, versions: [{ version: '1.0.0' }] } })),
        draftRoot: workspace.draftRoot,
      });
      expect((await unsupported.capabilities(workspace.templateDir)).draftExport).toBe(false);
      expect(await exists(join(workspace.draftRoot, 'unsupported-draft', 'draft_content.json'))).toBe(false);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });
});

describe('副轨时间边界（回归：overlay 不得越出段落）', () => {
  it('恰好到段落末尾合法；超出 1ms 拒绝', async () => {
    const workspace = await makeWorkspace();
    try {
      const adapter = new JianyingAdapter({
        versions: parseJianyingVersions(versions()),
        draftRoot: workspace.draftRoot,
        capabilities: { video_render: true, jianying_export: true },
      });
      const okManifest = parseRenderManifest(
        manifest({
          timeline: [
            {
              order: 1,
              role: 'body',
              source: 'raw',
              start_ms: 1000,
              end_ms: 2000,
              overlay: { media: 'sticker', offset_ms: 400, duration_ms: 600, motion: 'slow_zoom_in' },
            },
          ],
        }),
      );
      await expect(
        adapter.exportDraft({ templateDir: workspace.templateDir, draftName: 'overlay-ok', manifest: okManifest }),
      ).resolves.toBeDefined();

      const badManifest = parseRenderManifest(
        manifest({
          timeline: [
            {
              order: 1,
              role: 'body',
              source: 'raw',
              start_ms: 1000,
              end_ms: 2000,
              overlay: { media: 'sticker', offset_ms: 400, duration_ms: 601, motion: 'slow_zoom_in' },
            },
          ],
        }),
      );
      await expect(
        adapter.exportDraft({ templateDir: workspace.templateDir, draftName: 'overlay-bad', manifest: badManifest }),
      ).rejects.toMatchObject({ code: 'MD_JIANYING_EXPORT_INVALID' });
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });
});

describe('能力门：exportDraft 先校验 jianying_export（N1）', () => {
  it('能力关闭时抛 MD_CAPABILITY_DISABLED（退出 2）且零导出；开启时放行', async () => {
    const workspace = await makeWorkspace();
    try {
      const gatedOff = new JianyingAdapter({
        versions: parseJianyingVersions(versions()),
        draftRoot: workspace.draftRoot,
        capabilities: { video_render: false, jianying_export: false },
      });
      const blocked = await catchMdesk(
        gatedOff.exportDraft({
          templateDir: workspace.templateDir,
          draftName: 'gate-off-draft',
          manifest: parseRenderManifest(manifest()),
        }),
      );
      expect(blocked.code).toBe('MD_CAPABILITY_DISABLED');
      expect(blocked.exitCode).toBe(2);
      // 零导出：未写草稿目录。
      expect(await exists(join(workspace.draftRoot, 'gate-off-draft', 'draft_content.json'))).toBe(false);

      // 能力开启 + 开关开启 → 正常导出。
      const gatedOn = new JianyingAdapter({
        versions: parseJianyingVersions(versions()),
        draftRoot: workspace.draftRoot,
        capabilities: { video_render: false, jianying_export: true },
      });
      const result = await gatedOn.exportDraft({
        templateDir: workspace.templateDir,
        draftName: 'gate-on-draft',
        manifest: parseRenderManifest(manifest()),
      });
      expect(result.draftName).toBe('gate-on-draft');
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });
});
