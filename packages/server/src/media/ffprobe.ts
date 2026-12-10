import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MediaDeskError } from '../infra/errors.js';

const execFileAsync = promisify(execFile);

export interface MediaProbe {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
}

export interface MediaToolPaths {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  ytdlpPath: string | null;
}

interface FfprobeOutput {
  format?: {
    duration?: string;
  };
  streams?: Array<{
    codec_type?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
  }>;
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFrameRate(value: string | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const parts = value.split('/');
  const numerator = Number(parts[0]);
  const denominator = Number(parts[1] ?? '1');
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return null;
  }
  const fps = numerator / denominator;
  return Number.isFinite(fps) && fps > 0 ? Math.round(fps * 100) / 100 : null;
}

/** 使用 ffprobe 探测媒体信息；探测失败不抛错，返回 null 交由界面标注「未探测」。 */
export async function probeMedia(
  filePath: string,
  ffprobePath: string | null,
  signal?: AbortSignal,
): Promise<MediaProbe | null> {
  if (ffprobePath === null) {
    return null;
  }
  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      {
        timeout: 20_000,
        maxBuffer: 2 * 1024 * 1024,
        ...(signal === undefined ? {} : { signal }),
        windowsHide: true,
      },
    );
    const parsed = JSON.parse(stdout) as FfprobeOutput;
    const durationSeconds = toNumber(parsed.format?.duration);
    const videoStream = parsed.streams?.find((stream) => stream.codec_type === 'video');
    return {
      durationMs: durationSeconds !== null ? Math.max(0, Math.round(durationSeconds * 1000)) : null,
      width: videoStream?.width ?? null,
      height: videoStream?.height ?? null,
      frameRate:
        parseFrameRate(videoStream?.avg_frame_rate) ?? parseFrameRate(videoStream?.r_frame_rate),
    };
  } catch {
    return null;
  }
}

const MEDIA_EXTENSIONS: Record<string, 'video' | 'audio' | 'image'> = {
  mp4: 'video',
  mov: 'video',
  mkv: 'video',
  webm: 'video',
  avi: 'video',
  m4v: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  aac: 'audio',
  flac: 'audio',
  ogg: 'audio',
  opus: 'audio',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
};

export function mediaKindOf(fileName: string): 'video' | 'audio' | 'image' | null {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  return MEDIA_EXTENSIONS[extension] ?? null;
}

/** 抽取视频首帧并裁切成指定尺寸封面（等比放大后居中裁切）。 */
export async function extractVideoFrame(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        inputPath,
        '-frames:v',
        '1',
        '-vf',
        `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
        '-q:v',
        '2',
        outputPath,
      ],
      {
        timeout: 60_000,
        maxBuffer: 2 * 1024 * 1024,
        ...(signal === undefined ? {} : { signal }),
        windowsHide: true,
      },
    );
  } catch (error) {
    throw new MediaDeskError(
      'ERR_IO',
      'ffmpeg 抽取视频首帧失败。',
      error instanceof Error ? error.message : undefined,
    );
  }
}

/** 使用 ffmpeg 抽取转写用音频：16-bit PCM 单声道 16k WAV。 */
export async function extractAudioToWav(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        inputPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        '-f',
        'wav',
        outputPath,
      ],
      {
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
        ...(signal === undefined ? {} : { signal }),
        windowsHide: true,
      },
    );
  } catch (error) {
    throw new MediaDeskError(
      'ERR_IO',
      'ffmpeg 抽取音频失败。',
      error instanceof Error ? error.message : undefined,
    );
  }
}
