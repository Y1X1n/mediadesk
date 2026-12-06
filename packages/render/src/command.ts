import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { resolveSheetPath } from '@mediadesk/core';
import { renderError, RENDER_FAILED, RENDER_TIMEOUT } from './errors.js';
import { validateRenderManifest } from './manifest.js';
import { resolveFfmpegPath } from './resources.js';
import type { RenderManifest } from '@mediadesk/core';
import type { RenderCommand } from './types.js';

export const RENDER_TIMEOUT_MS = 20 * 60 * 1000;

export interface BuildRenderCommandOptions {
  root: string;
  /** 相对 sheet 目录的输出路径；默认 render/<runId>/final.mp4。 */
  outputPath?: string;
  runId?: string;
  ffmpegPath?: string;
  /** 缺省 ffmpegPath 时的资源目录/环境；默认使用打包或开发资源，不回退系统 PATH。 */
  resourcesDir?: string;
  env?: NodeJS.ProcessEnv;
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}

function buildVideoFilter(item: RenderManifest['timeline'][number], inputIndex: number, label: string): string {
  return `[${inputIndex}:v]trim=start=${seconds(item.start_ms)}:end=${seconds(item.end_ms)},setpts=PTS-STARTPTS,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30[${label}]`;
}

function buildAudioFilter(item: RenderManifest['timeline'][number], inputIndex: number, label: string): string {
  return `[${inputIndex}:a]atrim=start=${seconds(item.start_ms)}:end=${seconds(item.end_ms)},asetpts=PTS-STARTPTS[${label}]`;
}

/**
 * 生成基础渲染参数数组（无 shell）；完整滤镜/贴图/BGM/字幕由 S3-5 扩展。
 * 所有路径经 path-guard，filter 只由固定白名单与数值构造。
 */
export async function buildRenderCommand(
  manifest: RenderManifest,
  options: BuildRenderCommandOptions,
): Promise<RenderCommand> {
  const validated = await validateRenderManifest(manifest, { root: options.root });
  const outputPath = resolveSheetPath(
    options.root,
    manifest.account_id,
    manifest.sheet_id,
    options.outputPath ?? `render/${options.runId ?? 'run'}/final.mp4`,
    'render_output',
  );
  const ffmpegPath =
    options.ffmpegPath ??
    (await resolveFfmpegPath({
      allowPathFallback: false,
      ...(options.resourcesDir === undefined ? {} : { resourcesDir: options.resourcesDir }),
      ...(options.env === undefined ? {} : { env: options.env }),
    }));
  await mkdir(dirname(outputPath), { recursive: true });
  const uniqueSources = [...new Set(validated.manifest.timeline.map((item) => item.source))];
  const inputIndexes = new Map(uniqueSources.map((key, index) => [key, index]));
  const args: string[] = ['-y'];
  for (const source of uniqueSources) {
    const sourcePath = validated.sourcePaths[source];
    if (sourcePath === undefined) {
      throw renderError('MD_RENDER_VALIDATION', '渲染素材未解析', {
        details: { source },
      });
    }
    args.push('-i', sourcePath);
  }
  const filters: string[] = [];
  const concatInputs: string[] = [];
  validated.manifest.timeline.forEach((item, index) => {
    const inputIndex = inputIndexes.get(item.source);
    if (inputIndex === undefined) {
      throw renderError('MD_RENDER_VALIDATION', '渲染时间线 source 未解析', {
        details: { index, source: item.source },
      });
    }
    const videoLabel = `v${index}`;
    const audioLabel = `a${index}`;
    filters.push(buildVideoFilter(item, inputIndex, videoLabel));
    filters.push(buildAudioFilter(item, inputIndex, audioLabel));
    concatInputs.push(`[${videoLabel}][${audioLabel}]`);
  });
  let videoMap = '[v0]';
  let audioMap = '[a0]';
  if (validated.manifest.timeline.length > 1) {
    filters.push(`${concatInputs.join('')}concat=n=${concatInputs.length}:v=1:a=1[vout][aout]`);
    videoMap = '[vout]';
    audioMap = '[aout]';
  }
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    videoMap,
    '-map',
    audioMap,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    String(manifest.output.crf),
    '-pix_fmt',
    manifest.output.pix_fmt,
    '-r',
    String(manifest.output.fps),
    '-c:a',
    manifest.output.audio_codec,
    '-b:a',
    `${manifest.output.audio_bitrate_kbps}k`,
    '-ar',
    String(manifest.output.sample_rate),
    '-ac',
    String(manifest.output.channels),
    '-movflags',
    '+faststart',
    outputPath,
  );
  return {
    command: ffmpegPath,
    args,
    timeoutMs: RENDER_TIMEOUT_MS,
    filterComplex: filters.join(';'),
    outputPath,
    shell: false,
  };
}

/** 只要参数数组的便捷入口。 */
export async function buildFfmpegArgs(
  manifest: RenderManifest,
  options: BuildRenderCommandOptions,
): Promise<string[]> {
  return (await buildRenderCommand(manifest, options)).args;
}

/** 启动参数数组执行；禁止 shell，20 分钟超时，错误码统一。 */
export async function runRenderCommand(command: RenderCommand): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command.command, command.args, {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(command.cwd === undefined ? {} : { cwd: command.cwd }),
      });
    } catch (error) {
      reject(
        renderError('MD_RENDER_FFMPEG_MISSING', '无法启动 ffmpeg', {
          cause: error,
          remediation: '安装 ffmpeg-static 或配置 MEDIADESK_FFMPEG_PATH',
        }),
      );
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error === undefined) {
        resolve({ stdout, stderr });
      } else {
        reject(error);
      }
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(
        renderError(RENDER_TIMEOUT, 'ffmpeg 渲染超时', {
          remediation: '检查素材或提高渲染超时',
          details: { timeout_ms: command.timeoutMs },
        }),
      );
    }, command.timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      finish(
        renderError('MD_RENDER_FFMPEG_MISSING', 'ffmpeg 进程启动失败', {
          cause: error,
          remediation: '检查 ffmpeg 路径与权限',
        }),
      );
    });
    child.on('close', (code) => {
      if (code === 0) {
        finish();
        return;
      }
      finish(
        renderError(RENDER_FAILED, 'ffmpeg 渲染失败', {
          remediation: '检查素材格式与 ffmpeg 日志后重试',
          details: { exit_code: code },
        }),
      );
    });
  });
}
