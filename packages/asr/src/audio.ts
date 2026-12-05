import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { asrError, ASR_FFMPEG, ASR_INPUT } from './errors.js';
import type { AudioPart, AudioPreparer, PrepareAudioOptions, PreparedAudio } from './types.js';

export const DEFAULT_SEGMENT_MS = 10 * 60 * 1000;
export const DEFAULT_OVERLAP_MS = 200;
export const DEFAULT_FFMPEG_TIMEOUT_MS = 120_000;

export interface CommandResult {
  stdout: string;
  stderr: string;
}

export interface CommandRunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type CommandRunner = (
  command: string,
  args: string[],
  options?: CommandRunOptions,
) => Promise<CommandResult>;

/** 默认子进程执行器；错误只暴露命令名/退出码，不回显 stderr。 */
export const defaultCommandRunner: CommandRunner = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    if (options.signal?.aborted === true) {
      reject(asrError(ASR_FFMPEG, 'FFmpeg 已取消', { details: { command: basename(command) } }));
      return;
    }
    let child;
    try {
      child = spawn(command, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(asrError(ASR_FFMPEG, '无法启动 FFmpeg', { cause: error, details: { command: basename(command) } }));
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
      options.signal?.removeEventListener('abort', abortHandler);
      if (error === undefined) {
        resolve({ stdout, stderr });
      } else {
        reject(error);
      }
    };
    const abortHandler = (): void => {
      child.kill();
      finish(asrError(ASR_FFMPEG, 'FFmpeg 已取消', { details: { command: basename(command) } }));
    };
    options.signal?.addEventListener('abort', abortHandler, { once: true });
    const timer = setTimeout(() => {
      child.kill();
      finish(
        asrError(ASR_FFMPEG, 'FFmpeg 执行超时', {
          details: { command: basename(command), timeout_ms: options.timeoutMs },
        }),
      );
    }, options.timeoutMs ?? DEFAULT_FFMPEG_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      finish(asrError(ASR_FFMPEG, 'FFmpeg 进程启动失败', { cause: error, details: { command: basename(command) } }));
    });
    child.on('close', (code, signal) => {
      if (code === 0) {
        finish();
        return;
      }
      finish(
        asrError(ASR_FFMPEG, 'FFmpeg 执行失败', {
          details: { command: basename(command), exit_code: code, signal },
        }),
      );
    });
  });

export function ffmpegPathFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env['MEDIADESK_FFMPEG_PATH']?.trim() || 'ffmpeg';
}

export function ffprobePathFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env['MEDIADESK_FFPROBE_PATH']?.trim() || 'ffprobe';
}

export function buildExtractArgs(inputPath: string, outputPath: string): string[] {
  return [
    '-y',
    '-i',
    inputPath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'flac',
    outputPath,
  ];
}

export function buildSegmentArgs(
  inputPath: string,
  outputPath: string,
  offsetMs: number,
  durationMs: number,
): string[] {
  return [
    '-y',
    '-ss',
    (offsetMs / 1000).toFixed(3),
    '-t',
    (durationMs / 1000).toFixed(3),
    '-i',
    inputPath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'flac',
    outputPath,
  ];
}

export function buildProbeArgs(inputPath: string): string[] {
  return [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    inputPath,
  ];
}

export interface AudioSegmentPlan {
  offsetMs: number;
  durationMs: number;
}

/** 10 分钟段 + 200ms 重叠；最后一段按剩余时长截断。 */
export function planAudioSegments(
  durationMs: number,
  segmentMs = DEFAULT_SEGMENT_MS,
  overlapMs = DEFAULT_OVERLAP_MS,
): AudioSegmentPlan[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0 || segmentMs <= 0) {
    throw asrError(ASR_INPUT, '音频时长非法，无法分段', {
      details: { duration_ms: durationMs, segment_ms: segmentMs },
    });
  }
  if (overlapMs < 0 || overlapMs >= segmentMs) {
    throw asrError(ASR_INPUT, '音频分段重叠参数非法', {
      details: { segment_ms: segmentMs, overlap_ms: overlapMs },
    });
  }
  const plans: AudioSegmentPlan[] = [];
  for (let start = 0; start < durationMs; start += segmentMs) {
    const offsetMs = start === 0 ? 0 : Math.max(0, start - overlapMs);
    const endMs = Math.min(durationMs, start + segmentMs);
    if (endMs > offsetMs) {
      plans.push({ offsetMs, durationMs: endMs - offsetMs });
    }
  }
  return plans;
}

export async function probeDurationMs(
  filePath: string,
  commandRunner: CommandRunner = defaultCommandRunner,
  ffprobePath = 'ffprobe',
  signal?: AbortSignal,
): Promise<number> {
  const result = await commandRunner(ffprobePath, buildProbeArgs(filePath), {
    ...(signal === undefined ? {} : { signal }),
    timeoutMs: DEFAULT_FFMPEG_TIMEOUT_MS,
  });
  const seconds = Number(result.stdout.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw asrError(ASR_FFMPEG, '无法读取音频时长', {
      details: { command: 'ffprobe' },
    });
  }
  return Math.round(seconds * 1000);
}

async function sha256File(filePath: string): Promise<string> {
  const data = await readFile(filePath);
  return createHash('sha256').update(data).digest('hex');
}

async function makePart(
  filePath: string,
  offsetMs: number,
  durationMs: number,
): Promise<AudioPart> {
  const metadata = await stat(filePath);
  return {
    filePath,
    offsetMs,
    durationMs,
    bytes: metadata.size,
    sha256: await sha256File(filePath),
  };
}

export interface FfmpegAudioPreparerOptions {
  commandRunner?: CommandRunner;
  ffmpegPath?: string;
  ffprobePath?: string;
}

/** FFmpeg 抽音器：16kHz 单声道 FLAC；超过 maxBytes（或 413 请求）时按 10 分钟切分。 */
export class FfmpegAudioPreparer implements AudioPreparer {
  private readonly commandRunner: CommandRunner;
  private readonly ffmpegPath: string;
  private readonly ffprobePath: string;

  constructor(options: FfmpegAudioPreparerOptions = {}) {
    this.commandRunner = options.commandRunner ?? defaultCommandRunner;
    this.ffmpegPath = options.ffmpegPath ?? ffmpegPathFromEnv();
    this.ffprobePath = options.ffprobePath ?? ffprobePathFromEnv();
  }

  async prepare(inputPath: string, options: PrepareAudioOptions): Promise<PreparedAudio> {
    try {
      const metadata = await stat(inputPath);
      if (!metadata.isFile()) {
        throw asrError(ASR_INPUT, '原始音视频不是文件', { details: { field: 'raw_video_path' } });
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && typeof (error as NodeJS.ErrnoException).code === 'string') {
        throw asrError(ASR_INPUT, '原始音视频不存在或不可读', {
          cause: error,
          remediation: '检查 step4_asr.raw_video_path 是否位于当前制片单 media/ 下',
          details: { field: 'raw_video_path' },
        });
      }
      throw error;
    }

    const workDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-'));
    try {
      const fullPath = join(workDir, 'audio.flac');
      await this.commandRunner(this.ffmpegPath, buildExtractArgs(inputPath, fullPath), {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        timeoutMs: DEFAULT_FFMPEG_TIMEOUT_MS,
      });
      const fullBytes = await stat(fullPath);
      const durationMs = await probeDurationMs(
        fullPath,
        this.commandRunner,
        this.ffprobePath,
        options.signal,
      );
      const checksum = await sha256File(fullPath);
      const shouldSplit = options.forceSplit === true || fullBytes.size > options.maxBytes;
      const parts: AudioPart[] = [];
      if (shouldSplit) {
        const plans = planAudioSegments(durationMs);
        for (let index = 0; index < plans.length; index += 1) {
          const plan = plans[index] as AudioSegmentPlan;
          const partPath = join(workDir, `part-${index}.flac`);
          await this.commandRunner(
            this.ffmpegPath,
            buildSegmentArgs(fullPath, partPath, plan.offsetMs, plan.durationMs),
            {
              ...(options.signal === undefined ? {} : { signal: options.signal }),
              timeoutMs: DEFAULT_FFMPEG_TIMEOUT_MS,
            },
          );
          parts.push(await makePart(partPath, plan.offsetMs, plan.durationMs));
        }
      } else {
        parts.push(await makePart(fullPath, 0, durationMs));
      }
      return {
        parts,
        durationMs,
        totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0),
        checksum,
        cleanup: async () => {
          await rm(workDir, { recursive: true, force: true });
        },
      };
    } catch (error) {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }
}
