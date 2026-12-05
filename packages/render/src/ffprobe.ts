import { spawn } from 'node:child_process';
import { renderError, RENDER_FAILED, RENDER_FFPROBE_MISSING, RENDER_TIMEOUT, RENDER_VALIDATION } from './errors.js';
import type { FfprobeRunOptions, MediaSpecExpectation, MediaSpecResult } from './types.js';

export interface FfprobeStreamInfo {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  pix_fmt?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
}

export interface FfprobeJson {
  streams: FfprobeStreamInfo[];
  format: {
    duration?: string;
    size?: string;
    format_name?: string;
  };
}

export const FFPROBE_TIMEOUT_MS = 60_000;

export function buildFfprobeArgs(inputPath: string): string[] {
  return ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', inputPath];
}

/** 解析 ffprobe JSON；只接受对象/streams/format 结构，不回显原始媒体内容。 */
export function parseFfprobeJson(value: unknown): FfprobeJson {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw renderError(RENDER_VALIDATION, 'ffprobe 输出格式非法', {
      remediation: '检查 ffprobe 版本与输入文件',
    });
  }
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw['streams']) || typeof raw['format'] !== 'object' || raw['format'] === null) {
    throw renderError(RENDER_VALIDATION, 'ffprobe 输出缺少 streams/format', {
      remediation: '检查 ffprobe -show_streams -show_format 参数',
    });
  }
  return raw as unknown as FfprobeJson;
}

function parseDurationMs(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : null;
}

export function parseFrameRate(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const [numerator, denominator] = value.split('/').map(Number);
  if (numerator === undefined || denominator === undefined) {
    return undefined;
  }
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return undefined;
  }
  return numerator / denominator;
}

export function mediaStreams(probe: FfprobeJson): {
  video: FfprobeStreamInfo | undefined;
  audio: FfprobeStreamInfo | undefined;
  durationMs: number | null;
} {
  const video = probe.streams.find((stream) => stream.codec_type === 'video');
  const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
  return {
    video,
    audio,
    durationMs: parseDurationMs(probe.format.duration),
  };
}

export function assertMediaSpec(
  probe: FfprobeJson,
  expected: MediaSpecExpectation,
): MediaSpecResult {
  const { video, audio, durationMs } = mediaStreams(probe);
  const issues: MediaSpecResult['issues'] = [];
  if (video === undefined) {
    issues.push({ code: 'VIDEO_STREAM_MISSING', message: '缺少视频流', path: 'streams' });
  } else {
    if (video.width !== expected.width || video.height !== expected.height) {
      issues.push({
        code: 'VIDEO_SIZE',
        message: `视频尺寸 ${String(video.width)}x${String(video.height)}，期望 ${expected.width}x${expected.height}`,
        path: 'streams.video',
      });
    }
    const fps = parseFrameRate(video.avg_frame_rate) ?? parseFrameRate(video.r_frame_rate);
    if (fps === undefined || Math.abs(fps - expected.fps) > 0.01) {
      issues.push({
        code: 'VIDEO_FPS',
        message: `视频帧率 ${String(fps)}，期望 ${expected.fps}`,
        path: 'streams.video',
      });
    }
    if (video.codec_name !== expected.videoCodec) {
      issues.push({
        code: 'VIDEO_CODEC',
        message: `视频编码 ${String(video.codec_name)}，期望 ${expected.videoCodec}`,
        path: 'streams.video',
      });
    }
    if (video.pix_fmt !== expected.pixFmt) {
      issues.push({
        code: 'VIDEO_PIX_FMT',
        message: `视频像素格式 ${String(video.pix_fmt)}，期望 ${expected.pixFmt}`,
        path: 'streams.video',
      });
    }
  }
  if (audio === undefined) {
    issues.push({ code: 'AUDIO_STREAM_MISSING', message: '缺少音频流', path: 'streams' });
  } else {
    if (audio.codec_name !== expected.audioCodec) {
      issues.push({
        code: 'AUDIO_CODEC',
        message: `音频编码 ${String(audio.codec_name)}，期望 ${expected.audioCodec}`,
        path: 'streams.audio',
      });
    }
    if (Number(audio.sample_rate) !== expected.sampleRate) {
      issues.push({
        code: 'AUDIO_SAMPLE_RATE',
        message: `音频采样率 ${String(audio.sample_rate)}，期望 ${expected.sampleRate}`,
        path: 'streams.audio',
      });
    }
    if (audio.channels !== expected.channels) {
      issues.push({
        code: 'AUDIO_CHANNELS',
        message: `音频声道 ${String(audio.channels)}，期望 ${expected.channels}`,
        path: 'streams.audio',
      });
    }
  }
  if (expected.targetDurationMs !== undefined) {
    const tolerance = expected.durationToleranceMs ?? 200;
    if (durationMs === null || Math.abs(durationMs - expected.targetDurationMs) > tolerance) {
      issues.push({
        code: 'DURATION_MISMATCH',
        message: `时长 ${String(durationMs)}ms，期望 ${expected.targetDurationMs}ms ±${tolerance}ms`,
        path: 'format.duration',
      });
    }
  }
  return {
    passed: issues.length === 0,
    issues,
    actual: { durationMs, video, audio },
    probe,
  };
}

export async function runFfprobe(
  inputPath: string,
  options: FfprobeRunOptions,
): Promise<FfprobeJson> {
  const args = buildFfprobeArgs(inputPath);
  const timeoutMs = options.timeoutMs ?? FFPROBE_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(options.ffprobePath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(
        renderError(RENDER_FFPROBE_MISSING, '无法启动 ffprobe', {
          cause: error,
          remediation: '安装 ffprobe-static 或配置 MEDIADESK_FFPROBE_PATH',
          details: { binary: 'ffprobe', stderr_present: false },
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
      options.signal?.removeEventListener('abort', abortHandler);
      if (error === undefined) {
        let raw: unknown;
        try {
          raw = JSON.parse(stdout) as unknown;
        } catch (parseError) {
          reject(
            renderError(RENDER_VALIDATION, 'ffprobe 输出不是合法 JSON', {
              cause: parseError,
              remediation: '检查 ffprobe 路径是否指向真正的 ffprobe，并确认输入文件有效',
              details: {
                binary: 'ffprobe',
                exit_code: 0,
                stdout_bytes: Buffer.byteLength(stdout, 'utf8'),
                stderr_present: stderr.length > 0,
              },
            }),
          );
          return;
        }
        try {
          resolve(parseFfprobeJson(raw));
        } catch (parseError) {
          reject(parseError);
        }
      } else {
        reject(error);
      }
    };
    const abortHandler = (): void => {
      child.kill();
      finish(
        renderError(RENDER_FFPROBE_MISSING, 'ffprobe 已取消', {
          remediation: '重试渲染校验',
        }),
      );
    };
    options.signal?.addEventListener('abort', abortHandler, { once: true });
    const timer = setTimeout(() => {
      child.kill();
      finish(
        renderError(RENDER_TIMEOUT, 'ffprobe 执行超时', {
          remediation: '检查输入文件或提高 ffprobe 超时',
          details: { timeout_ms: timeoutMs },
        }),
      );
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      const code = (error as NodeJS.ErrnoException).code;
      finish(
        renderError(RENDER_FFPROBE_MISSING, 'ffprobe 进程启动失败', {
          cause: error,
          remediation: '安装 ffprobe-static 或配置 MEDIADESK_FFPROBE_PATH',
          details: {
            binary: 'ffprobe',
            ...(code === undefined ? {} : { error_code: code }),
            stderr_present: stderr.length > 0,
          },
        }),
      );
    });
    child.on('close', (code) => {
      if (code === 0) {
        finish();
        return;
      }
      finish(
        renderError(RENDER_FAILED, 'ffprobe 执行失败', {
          remediation: '检查输入文件是否存在且为有效媒体',
          details: { exit_code: code, stderr_present: stderr.length > 0 },
        }),
      );
    });
  });
}
