import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { atomicWriteJson, isPathStrictlyInside, parseRenderManifest, resolveSheetPath, type RenderManifest } from '@mediadesk/core';
import { JIANYING_EXPORT_INVALID, renderError } from '../errors.js';
import {
  assertSupportedVersion,
  detectDraftVersion,
  type JianyingCapabilities,
  type JianyingVersionEntry,
  type JianyingVersionsFile,
} from './version.js';

/** 剪映草稿 JSON 以微秒计时。 */
export const JIANYING_TIME_UNIT = 1000;

export interface JianyingExportOptions {
  /** 母版目录（绝对路径，通常为工作区 templates/<name>）。 */
  templateDir: string;
  /** 草稿根目录（剪映默认目录或用户配置）。 */
  draftRoot: string;
  /** 新草稿目录名；不得包含路径分隔符。 */
  draftName: string;
  versions: JianyingVersionsFile;
  manifest: RenderManifest;
  /** 测试注入：写入 draft_content.json；默认原子写。 */
  writeDraftContent?: (path: string, content: JianyingDraftContent) => Promise<void>;
  now?: () => Date;
}

export interface JianyingDraftSegment {
  id: string;
  material_id: string;
  target_timerange: { start: number; duration: number };
  source_timerange?: { start: number; duration: number };
  clip?: { scale: { x: number; y: number }; transform: { x: number; y: number } };
}

export interface JianyingDraftTrack {
  type: 'video' | 'text' | 'audio';
  segments: JianyingDraftSegment[];
}

export interface JianyingDraftContent {
  version: string;
  app_version?: string;
  canvas_config: { width: number; height: number; ratio: '9:16' };
  materials: {
    videos: Array<Record<string, unknown>>;
    texts: Array<Record<string, unknown>>;
  };
  tracks: JianyingDraftTrack[];
  /** 导出元数据，便于诊断；剪映忽略未知字段。 */
  mediadesk: {
    sheet_id: string;
    account_id: string;
    generated_at: string;
    manifest_checksum: string;
  };
}

export interface JianyingExportResult {
  draftDir: string;
  draftName: string;
  version: JianyingVersionEntry;
  trackCounts: { video: number; text: number };
  segmentCount: number;
}

// 允许中文草稿名；拒绝路径分隔符、控制字符、空白开头和 . / ..。
const DRAFT_NAME_PATTERN = /^[^\s./\\:*?"<>|][^/\\:*?"<>|]{0,79}$/u;
/** Windows 保留设备名（含带扩展名，如 CON.txt）。 */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function assertDraftName(name: string): void {
  // 显式拒绝控制字符（U+0000–U+001F），避免 no-control-regex 与路径注入。
  const hasControl = [...name].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20;
  });
  const baseName = name.split('.')[0] ?? '';
  const trailing = /[ .]$/.test(name);
  if (
    !DRAFT_NAME_PATTERN.test(name) ||
    hasControl ||
    name === '.' ||
    name === '..' ||
    name.trim() === '' ||
    trailing ||
    WINDOWS_RESERVED.test(baseName)
  ) {
    throw renderError(JIANYING_EXPORT_INVALID, '草稿目录名非法', {
      remediation:
        '使用不含路径分隔符/控制字符的名称（≤80 字符），不以空白开头、不以空格/句点结尾，且避开 Windows 保留名（CON/NUL/COM1 等）',
      details: { draft_name: name },
    });
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function us(ms: number): number {
  return Math.round(ms * JIANYING_TIME_UNIT);
}

function idFor(kind: string, index: number): string {
  return `${kind}-${String(index).padStart(4, '0')}`;
}

/**
 * 从 render_manifest 构造草稿内容：主轨切片、字幕轨、配图副轨。
 * 只生成已验证的最小 schema，不猜测复杂特效字段。
 */
export function buildDraftContent(
  manifest: RenderManifest,
  version: JianyingVersionEntry,
  generatedAt: string,
  manifestChecksum: string,
): JianyingDraftContent {
  const videoTrack: JianyingDraftSegment[] = [];
  const textTrack: JianyingDraftSegment[] = [];
  const overlayTrack: JianyingDraftSegment[] = [];
  const videos: Array<Record<string, unknown>> = [];
  const texts: Array<Record<string, unknown>> = [];
  let cursorUs = 0;
  manifest.timeline.forEach((item, index) => {
    const durationUs = us(item.end_ms - item.start_ms);
    const videoMaterial = idFor('video', index);
    videos.push({
      id: videoMaterial,
      type: 'video',
      material_name: `${item.source}.mp4`,
      path: item.source,
      duration: us(item.end_ms),
    });
    videoTrack.push({
      id: idFor('segment', index),
      material_id: videoMaterial,
      target_timerange: { start: cursorUs, duration: durationUs },
      source_timerange: { start: us(item.start_ms), duration: durationUs },
      ...(item.scale === undefined
        ? {}
        : { clip: { scale: { x: item.scale, y: item.scale }, transform: { x: 0, y: 0 } } }),
    });
    if (item.subtitle !== undefined) {
      const textMaterial = idFor('text', index);
      texts.push({
        id: textMaterial,
        type: 'text',
        content: item.subtitle,
      });
      textTrack.push({
        id: idFor('text-segment', index),
        material_id: textMaterial,
        target_timerange: { start: cursorUs, duration: durationUs },
      });
    }
    if (item.overlay !== undefined) {
      // 副轨必须落在本段时长内：offset + duration ≤ 段落时长；越界拒绝而非静默夹取。
      const segmentMs = item.end_ms - item.start_ms;
      const overlayEndMs = item.overlay.offset_ms + item.overlay.duration_ms;
      if (overlayEndMs > segmentMs) {
        throw renderError(JIANYING_EXPORT_INVALID, '配图副轨超出片段时长', {
          remediation: '缩短 offset_ms/duration_ms，或延长该片段后再导出',
          details: {
            segment_index: index + 1,
            segment_start_ms: item.start_ms,
            segment_end_ms: item.end_ms,
            segment_duration_ms: segmentMs,
            overlay_offset_ms: item.overlay.offset_ms,
            overlay_duration_ms: item.overlay.duration_ms,
            overflow_ms: overlayEndMs - segmentMs,
          },
        });
      }
      const overlayMaterial = idFor('overlay', index);
      videos.push({
        id: overlayMaterial,
        type: 'video',
        material_name: `${item.overlay.media}.png`,
        path: item.overlay.media,
        duration: us(item.overlay.duration_ms),
      });
      overlayTrack.push({
        id: idFor('overlay-segment', index),
        material_id: overlayMaterial,
        target_timerange: {
          start: cursorUs + us(item.overlay.offset_ms),
          duration: us(item.overlay.duration_ms),
        },
      });
    }
    cursorUs += durationUs;
  });
  const tracks: JianyingDraftTrack[] = [
    { type: 'video', segments: videoTrack },
    { type: 'text', segments: textTrack },
    ...(overlayTrack.length === 0 ? [] : [{ type: 'video' as const, segments: overlayTrack }]),
  ];
  return {
    version: version.version,
    ...(version.app_version === undefined ? {} : { app_version: version.app_version }),
    canvas_config: { width: manifest.output.width, height: manifest.output.height, ratio: '9:16' },
    materials: { videos, texts },
    tracks,
    mediadesk: {
      sheet_id: manifest.sheet_id,
      account_id: manifest.account_id,
      generated_at: generatedAt,
      manifest_checksum: manifestChecksum,
    },
  };
}

async function sha256File(path: string): Promise<string> {
  const { createHash } = await import('node:crypto');
  const { createReadStream } = await import('node:fs');
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * 导出草稿：定位母版 → 版本白名单 → 拷贝母版到新目录 → 改写 draft_content.json。
 * 失败删除半成品；绝不修改母版或已有草稿。
 */
export async function exportJianyingDraft(options: JianyingExportOptions): Promise<JianyingExportResult> {
  const manifest = parseRenderManifest(options.manifest);
  assertDraftName(options.draftName);
  const templateDir = resolve(options.templateDir);
  const draftRoot = resolve(options.draftRoot);
  if (!(await isDirectory(templateDir))) {
    throw renderError(JIANYING_EXPORT_INVALID, '母版草稿目录不存在', {
      remediation: '检查模板目录（templates/<name>）是否存在',
      details: { template_dir: templateDir },
    });
  }
  if (!(await isDirectory(draftRoot))) {
    throw renderError(JIANYING_EXPORT_INVALID, '剪映草稿根目录不存在', {
      remediation: '安装剪映或通过配置指定草稿根目录',
      details: { draft_root: draftRoot },
    });
  }
  const templateContent = join(templateDir, 'draft_content.json');
  const info = await detectDraftVersion(templateContent);
  const version = assertSupportedVersion(info, options.versions);

  const targetDir = join(draftRoot, options.draftName);
  if (!isPathStrictlyInside(draftRoot, targetDir)) {
    throw renderError(JIANYING_EXPORT_INVALID, '草稿目录必须位于草稿根目录内', {
      remediation: '检查草稿名与草稿根目录；不得写入根目录之外',
      details: { draft_dir: targetDir, draft_root: draftRoot },
    });
  }
  if (await pathExists(targetDir)) {
    throw renderError(JIANYING_EXPORT_INVALID, '目标草稿目录已存在，拒绝覆盖', {
      remediation: '更换草稿名；不覆盖已有草稿',
      details: { draft_dir: targetDir },
    });
  }
  const checksum = await sha256File(templateContent);
  const writeDraftContent =
    options.writeDraftContent ??
    ((path: string, value: JianyingDraftContent) => atomicWriteJson(path, value));
  try {
    await cp(templateDir, targetDir, { recursive: true, errorOnExist: true, force: false });
    const content = buildDraftContent(
      manifest,
      version,
      (options.now?.() ?? new Date()).toISOString(),
      checksum,
    );
    await writeDraftContent(join(targetDir, 'draft_content.json'), content);
    const trackCounts = {
      video: content.tracks.filter((track) => track.type === 'video').reduce((sum, track) => sum + track.segments.length, 0),
      text: content.tracks.filter((track) => track.type === 'text').reduce((sum, track) => sum + track.segments.length, 0),
    };
    return {
      draftDir: targetDir,
      draftName: options.draftName,
      version,
      trackCounts,
      segmentCount: content.tracks.reduce((sum, track) => sum + track.segments.length, 0),
    };
  } catch (error) {
    await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
    if (error instanceof Error && 'code' in error && String((error as { code?: unknown }).code).startsWith('MD_')) {
      throw error;
    }
    throw renderError(JIANYING_EXPORT_INVALID, '剪映草稿导出失败，已清理半成品', {
      cause: error,
      remediation: '仅保留 MP4；检查母版与磁盘权限后重试',
      details: { draft_dir: targetDir, mp4_retained: true },
    });
  }
}

/** 读取母版版本并给出能力：未登记版本 → draftExport=false（仅 MP4）。 */
export async function jianyingCapabilities(
  templateDir: string,
  versions: JianyingVersionsFile,
): Promise<JianyingCapabilities> {
  const supportedVersions = versions.jianying.versions.map((entry) => entry.version);
  if (!versions.jianying.enabled) {
    // 与 JianyingAdapter.capabilities() 一致：关闭时不含 version。
    return { draftExport: false, supportedVersions };
  }
  try {
    const info = await detectDraftVersion(join(templateDir, 'draft_content.json'));
    assertSupportedVersion(info, versions);
    return { draftExport: true, version: info.version, supportedVersions };
  } catch {
    return { draftExport: false, supportedVersions };
  }
}

/** 供调用方解析工作区模板绝对路径（只读）。 */
export function resolveTemplateDir(root: string, accountId: string, sheetId: string, relative: string): string {
  return resolveSheetPath(root, accountId, sheetId, relative, 'template_draft');
}

/** 读取已导出草稿内容（诊断/测试用）。 */
export async function readDraftContent(draftDir: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(draftDir, 'draft_content.json'), 'utf8')) as Record<string, unknown>;
}

/** 确保草稿根目录存在（仅用户显式导出时调用）。 */
export async function ensureDraftRoot(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}
