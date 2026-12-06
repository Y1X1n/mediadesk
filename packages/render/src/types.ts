import type { FfprobeJson, FfprobeStreamInfo } from './ffprobe.js';

export type RenderBinaryKind = 'ffmpeg' | 'ffprobe';

export type RenderBinarySource = 'override' | 'resources' | 'ffmpeg-static' | 'ffprobe-static' | 'path';

export interface RenderBinaryInfo {
  kind: RenderBinaryKind;
  path: string;
  version: string;
  version_line: string;
  sha256: string;
  bytes: number;
  source: RenderBinarySource;
  license: string;
  /** 资源来源包；只有打包/静态依赖来源才可确定。 */
  package?: string;
}

export interface RenderResources {
  platform: string;
  arch: string;
  ffmpeg: RenderBinaryInfo;
  ffprobe: RenderBinaryInfo;
  generated_at: string;
}

export interface RenderResourceOptions {
  resourcesDir?: string;
  ffmpegPath?: string;
  ffprobePath?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** 默认 true；渲染命令等不得依赖系统 PATH 的路径应设为 false。 */
  allowPathFallback?: boolean;
}

export interface FfprobeRunOptions {
  ffprobePath: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface MediaSpecExpectation {
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  pixFmt: string;
  audioCodec: string;
  sampleRate: number;
  channels: number;
  targetDurationMs?: number;
  durationToleranceMs?: number;
}

export interface MediaSpecResult {
  passed: boolean;
  issues: Array<{ code: string; message: string; path?: string }>;
  actual: {
    durationMs: number | null;
    video: FfprobeStreamInfo | undefined;
    audio: FfprobeStreamInfo | undefined;
  };
  probe: FfprobeJson;
}

export interface RenderCommand {
  command: string;
  args: string[];
  timeoutMs: number;
  filterComplex: string;
  outputPath: string;
  /** 明确不经过 shell；路径全部作为独立参数传递。 */
  shell: false;
  /** 工作目录；用于 ASS 相对文件名烧录（规避 Windows 中文路径转义）。 */
  cwd?: string;
}
