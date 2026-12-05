import { stat } from 'node:fs/promises';
import { parseEditPlan, type EditPlan, type RenderManifest } from '@mediadesk/core';
import { parseRenderManifest } from '@mediadesk/core';
import { resolveSheetPath, resolveWorkspacePath } from '@mediadesk/core';
import { renderError, RENDER_VALIDATION } from './errors.js';

export const DEFAULT_RENDER_OUTPUT = {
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
} as const;

export interface RenderValidationIssue {
  code: string;
  path: string;
  message: string;
}

export interface ValidateRenderManifestOptions {
  /** 工作区根；提供时校验素材文件存在且经 path-guard。 */
  root?: string;
  /** 未提供 root 时默认不检查文件；提供 root 时默认检查。 */
  checkFiles?: boolean;
}

export interface ValidatedRenderManifest {
  manifest: RenderManifest;
  sourcePaths: Record<string, string>;
  bgmPath?: string;
}

function issuesError(issues: RenderValidationIssue[]): never {
  throw renderError(RENDER_VALIDATION, 'render_manifest 素材/时间线校验失败', {
    remediation: '检查 timeline 时间戳、素材路径和输出规格后重试',
    details: { issues },
  });
}

function resolveSourcePath(root: string, manifest: RenderManifest, relativePath: string): string {
  if (relativePath.startsWith('public_pool/')) {
    return resolveWorkspacePath(root, relativePath, 'render_source');
  }
  return resolveSheetPath(root, manifest.account_id, manifest.sheet_id, relativePath, 'render_source');
}

/** 校验 manifest 结构 + 工作区素材存在性；失败统一 MD_RENDER_VALIDATION。 */
export async function validateRenderManifest(
  value: unknown,
  options: ValidateRenderManifestOptions = {},
): Promise<ValidatedRenderManifest> {
  const manifest = parseRenderManifest(value);
  const sourcePaths: Record<string, string> = {};
  const issues: RenderValidationIssue[] = [];
  if (options.root !== undefined && (options.checkFiles ?? true)) {
    for (const [key, relativePath] of Object.entries(manifest.sources)) {
      try {
        const absolute = resolveSourcePath(options.root, manifest, relativePath);
        const metadata = await stat(absolute);
        if (!metadata.isFile()) {
          issues.push({ code: 'SOURCE_NOT_FILE', path: `sources.${key}`, message: '素材不是文件' });
        } else {
          sourcePaths[key] = absolute;
        }
      } catch {
        issues.push({
          code: 'SOURCE_MISSING',
          path: `sources.${key}`,
          message: '素材不存在或路径不合法',
        });
      }
    }
  }
  if (issues.length > 0) {
    issuesError(issues);
  }
  const bgmPath =
    manifest.audio === undefined
      ? undefined
      : sourcePaths[manifest.audio.bgm_source];
  return {
    manifest,
    sourcePaths,
    ...(bgmPath === undefined ? {} : { bgmPath }),
  };
}

export interface EditPlanToManifestOptions {
  ffmpegVersion: string;
  generatedAt?: string;
  crf?: number;
  audio?: RenderManifest['audio'];
}

/** edit_plan → render_manifest 确定性转换；不带时间/滤镜自行推断。 */
export function editPlanToRenderManifest(
  plan: EditPlan,
  options: EditPlanToManifestOptions,
): RenderManifest {
  const parsedPlan = parseEditPlan(plan);
  const manifest = {
    schema_version: 1 as const,
    sheet_id: parsedPlan.sheet_id,
    account_id: parsedPlan.account_id,
    output: {
      ...DEFAULT_RENDER_OUTPUT,
      ...(options.crf === undefined ? {} : { crf: options.crf }),
    },
    sources: parsedPlan.source_media,
    timeline: parsedPlan.timeline.map((item) => ({
      order: item.order,
      role: item.role,
      source: item.source,
      start_ms: item.start_ms,
      end_ms: item.end_ms,
      ...(item.scale === undefined ? {} : { scale: item.scale }),
      ...(item.overlay === undefined ? {} : { overlay: item.overlay }),
      ...(item.subtitle_override === undefined ? {} : { subtitle: item.subtitle_override }),
    })),
    ...(options.audio === undefined ? {} : { audio: options.audio }),
    ffmpeg_version: options.ffmpegVersion,
    generated_at: options.generatedAt ?? new Date().toISOString(),
  };
  return parseRenderManifest(manifest);
}

export const convertEditPlanToManifest = editPlanToRenderManifest;
export const editPlanToManifest = editPlanToRenderManifest;
