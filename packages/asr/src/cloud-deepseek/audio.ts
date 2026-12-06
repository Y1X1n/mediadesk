import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { asrError, ASR_INPUT } from '../errors.js';
import {
  buildProbeArgs,
  defaultCommandRunner,
  ffmpegPathFromEnv,
  ffprobePathFromEnv,
  type CommandRunner,
} from '../audio.js';

/** DeepSeek ASR 官方约束：仅 16-bit PCM WAV；≤8 MiB；≤120 s。 */
export const DS_ASR_MAX_BYTES = 8 * 1024 * 1024;
export const DS_ASR_MAX_SECONDS = 120;
/** 默认切片 115s（先于 8MiB 生效），1s 重叠。 */
export const DS_ASR_SLICE_SECONDS = 115;
export const DS_ASR_OVERLAP_MS = 1000;
export const DS_ASR_SAMPLE_RATE = 16_000;

export interface DeepseekAudioPart {
  filePath: string;
  offsetMs: number;
  durationMs: number;
  bytes: number;
  sha256: string;
}

export interface PreparedDeepseekAudio {
  parts: DeepseekAudioPart[];
  durationMs: number;
  totalBytes: number;
  checksum: string;
  cleanup: () => Promise<void>;
}

export interface PrepareDeepseekAudioOptions {
  maxBytes?: number;
  maxSeconds?: number;
  sliceSeconds?: number;
  overlapMs?: number;
  /** 413 缩片重试用：强制切分。 */
  forceSplit?: boolean;
  signal?: AbortSignal;
}

export interface DeepseekAudioPreparerOptions {
  commandRunner?: CommandRunner;
  ffmpegPath?: string;
  ffprobePath?: string;
}

/** 重采样为 16k 单声道 16-bit PCM WAV（仅音频，不走成片管线）。 */
export function buildDeepseekExtractArgs(inputPath: string, outputPath: string): string[] {
  return [
    '-y',
    '-i',
    inputPath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(DS_ASR_SAMPLE_RATE),
    '-c:a',
    'pcm_s16le',
    '-f',
    'wav',
    outputPath,
  ];
}

export function buildDeepseekSliceArgs(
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
    String(DS_ASR_SAMPLE_RATE),
    '-c:a',
    'pcm_s16le',
    '-f',
    'wav',
    outputPath,
  ];
}

export interface DeepseekSlicePlan {
  offsetMs: number;
  durationMs: number;
}

/**
 * 按 120s 与 8MiB 双约束切片：16k×2B×115s≈3.68MiB，故 115s 先于 8MiB 生效；
 * 若配置更小体积上限，则按 `floor(maxBytes / (rate×2))` 收紧秒数。
 */
export function planDeepseekSlices(
  durationMs: number,
  options: { maxBytes?: number; maxSeconds?: number; sliceSeconds?: number; overlapMs?: number } = {},
): DeepseekSlicePlan[] {
  const maxSeconds = Math.min(options.maxSeconds ?? DS_ASR_MAX_SECONDS, DS_ASR_MAX_SECONDS);
  const byteLimitedSeconds = Math.floor(
    (options.maxBytes ?? DS_ASR_MAX_BYTES) / (DS_ASR_SAMPLE_RATE * 2),
  );
  const sliceSeconds = Math.max(
    1,
    Math.min(options.sliceSeconds ?? DS_ASR_SLICE_SECONDS, maxSeconds, byteLimitedSeconds),
  );
  const overlapMs = Math.min(options.overlapMs ?? DS_ASR_OVERLAP_MS, sliceSeconds * 1000 - 1);
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw asrError(ASR_INPUT, '音频时长非法，无法切片', { details: { duration_ms: durationMs } });
  }
  const sliceMs = sliceSeconds * 1000;
  const plans: DeepseekSlicePlan[] = [];
  for (let start = 0; start < durationMs; start += sliceMs) {
    const offsetMs = start === 0 ? 0 : Math.max(0, start - overlapMs);
    const endMs = Math.min(durationMs, start + sliceMs);
    if (endMs > offsetMs) {
      plans.push({ offsetMs, durationMs: endMs - offsetMs });
    }
  }
  return plans;
}

async function sha256File(filePath: string): Promise<string> {
  return createHash('sha256').update(await readFile(filePath)).digest('hex');
}

async function makePart(
  filePath: string,
  offsetMs: number,
  durationMs: number,
): Promise<DeepseekAudioPart> {
  const metadata = await stat(filePath);
  return {
    filePath,
    offsetMs,
    durationMs,
    bytes: metadata.size,
    sha256: await sha256File(filePath),
  };
}

/**
 * DeepSeek ASR 音频准备：任意输入 → 16k mono PCM WAV；按双约束切片并留 1s 重叠。
 * 临时文件在任务结束（成功/失败/取消）后清理；不保留音频。
 */
export class DeepseekAudioPreparer {
  private readonly commandRunner: CommandRunner;
  private readonly ffmpegPath: string;
  private readonly ffprobePath: string;

  constructor(options: DeepseekAudioPreparerOptions = {}) {
    this.commandRunner = options.commandRunner ?? defaultCommandRunner;
    this.ffmpegPath = options.ffmpegPath ?? ffmpegPathFromEnv();
    this.ffprobePath = options.ffprobePath ?? ffprobePathFromEnv();
  }

  async prepare(
    inputPath: string,
    options: PrepareDeepseekAudioOptions = {},
  ): Promise<PreparedDeepseekAudio> {
    try {
      const metadata = await stat(inputPath);
      if (!metadata.isFile()) {
        throw asrError(ASR_INPUT, '原始音视频不是文件', { details: { field: 'raw_video_path' } });
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error) {
        throw asrError(ASR_INPUT, '原始音视频不存在或不可读', {
          cause: error,
          remediation: '检查 step4_asr.raw_video_path 是否位于当前制片单 media/ 下',
          details: { field: 'raw_video_path' },
        });
      }
      throw error;
    }

    const workDir = await mkdtemp(join(tmpdir(), 'mdesk-ds-asr-'));
    try {
      const fullPath = join(workDir, 'audio.wav');
      const runOptions = {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      };
      await this.commandRunner(
        this.ffmpegPath,
        buildDeepseekExtractArgs(inputPath, fullPath),
        runOptions,
      );
      const durationMs = await this.probe(fullPath, options.signal);
      const checksum = await sha256File(fullPath);
      const fullBytes = (await stat(fullPath)).size;
      const maxBytes = options.maxBytes ?? DS_ASR_MAX_BYTES;
      const plans = planDeepseekSlices(durationMs, {
        ...(options.maxBytes === undefined ? {} : { maxBytes }),
        ...(options.maxSeconds === undefined ? {} : { maxSeconds: options.maxSeconds }),
        ...(options.sliceSeconds === undefined ? {} : { sliceSeconds: options.sliceSeconds }),
        ...(options.overlapMs === undefined ? {} : { overlapMs: options.overlapMs }),
      });
      const shouldSplit = options.forceSplit === true || fullBytes > maxBytes || plans.length > 1;
      const parts: DeepseekAudioPart[] = [];
      if (shouldSplit) {
        for (let index = 0; index < plans.length; index += 1) {
          const plan = plans[index] as DeepseekSlicePlan;
          const partPath = join(workDir, `part-${String(index)}.wav`);
          await this.commandRunner(
            this.ffmpegPath,
            buildDeepseekSliceArgs(fullPath, partPath, plan.offsetMs, plan.durationMs),
            runOptions,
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

  private async probe(filePath: string, signal: AbortSignal | undefined): Promise<number> {
    const result = await this.commandRunner(this.ffprobePath, buildProbeArgs(filePath), {
      ...(signal === undefined ? {} : { signal }),
    });
    const seconds = Number(result.stdout.trim());
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw asrError(ASR_INPUT, '无法读取音频时长', { details: { command: 'ffprobe' } });
    }
    return Math.round(seconds * 1000);
  }
}
