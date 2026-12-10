import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { MediaDeskError } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import type { MediaAsset, MediaService } from './service.js';
import type { MediaToolPaths } from './ffprobe.js';
import { extractAudioToWav } from './ffprobe.js';
import type { SubtitleCue } from './subtitle.js';

export type AsrMode = 'deepseek' | 'whisper';

export interface AsrSettings {
  mode: AsrMode;
  baseUrl: string;
  model: string;
}

export const DEFAULT_ASR_SETTINGS: AsrSettings = {
  mode: 'whisper',
  baseUrl: 'https://api.openai.com',
  model: 'whisper-1',
};

export interface AsrDeps {
  media: MediaService;
  getSettings: () => AsrSettings;
  getToolPaths: () => MediaToolPaths;
  getApiKey: (providerId: string) => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
}

export interface AsrResult {
  cues: SubtitleCue[];
  provider: AsrMode;
  timingMode: 'whisper-native' | 'estimated';
}

const DEEPSEEK_MAX_BYTES = 8 * 1024 * 1024;
const DEEPSEEK_MAX_SECONDS = 120;
const SENTENCE_SPLIT = /[。！？!?；;\n]+/;

/**
 * 构造 ASR 请求头。关键修复：绝不手动设置 Content-Type，
 * 交给 fetch 为 FormData 自动生成带 boundary 的唯一边界头，避免重复头导致 400。
 */
export function buildAsrHeaders(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}` };
}

/** 无时间戳文本按标点与字符权重估算字幕时间轴。 */
export function estimateCuesFromText(text: string, durationMs: number): SubtitleCue[] {
  const sentences = text
    .split(SENTENCE_SPLIT)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  if (sentences.length === 0) {
    return [];
  }
  const totalChars = sentences.reduce((sum, sentence) => sum + [...sentence].length, 0);
  const safeDuration = Math.max(durationMs, sentences.length * 800);
  const cues: SubtitleCue[] = [];
  let cursor = 0;
  sentences.forEach((sentence) => {
    const weight = [...sentence].length / Math.max(totalChars, 1);
    const span = Math.max(500, Math.round(safeDuration * weight));
    const end = Math.min(safeDuration, cursor + span);
    cues.push({ startMs: cursor, endMs: Math.max(cursor + 300, end), text: sentence });
    cursor = end;
  });
  const last = cues[cues.length - 1];
  if (last !== undefined && last.endMs > safeDuration) {
    last.endMs = safeDuration;
  }
  return cues;
}

function mimeOf(fileName: string): string {
  const extension = extname(fileName).replace('.', '').toLowerCase();
  if (extension === 'wav') return 'audio/wav';
  if (extension === 'mp3') return 'audio/mpeg';
  if (extension === 'm4a') return 'audio/mp4';
  if (extension === 'ogg' || extension === 'opus') return 'audio/ogg';
  if (extension === 'flac') return 'audio/flac';
  if (extension === 'webm') return 'audio/webm';
  return 'application/octet-stream';
}

interface WhisperResponse {
  text?: string;
  duration?: number;
  segments?: Array<{ start?: number; end?: number; text?: string }>;
}

interface DeepseekAsrResponse {
  text?: string;
  duration_ms?: number;
  request_id?: string;
}

export class AsrService {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: AsrDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  async transcribeAsset(
    assetId: string,
    signal?: AbortSignal,
  ): Promise<{ asset: MediaAsset; cues: SubtitleCue[]; result: AsrResult }> {
    const settings = this.deps.getSettings();
    const asset = this.deps.media.getAsset(assetId);
    if (asset.kind === 'image' || asset.kind === 'cover' || asset.kind === 'subtitle') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '图片素材不能进行语音转写。');
    }
    const tools = this.deps.getToolPaths();
    const apiKey =
      settings.mode === 'deepseek'
        ? await this.deps.getApiKey('deepseek')
        : ((await this.deps.getApiKey('asr-whisper')) ?? (await this.deps.getApiKey('openai')));
    if (apiKey === undefined || apiKey.trim().length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        settings.mode === 'deepseek'
          ? '语音转写需要 DeepSeek API Key，请先在设置页配置 DeepSeek。'
          : '语音转写需要 Whisper 兼容接口的 API Key，请先在设置页配置语音转写密钥。',
      );
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'mediadesk-asr-'));
    try {
      const sourcePath = this.deps.media.assetAbsolutePath(asset);
      let uploadPath = sourcePath;
      if (asset.kind === 'video') {
        if (tools.ffmpegPath === null) {
          throw new MediaDeskError(
            'ERR_UNSUPPORTED',
            '视频语音转写需要本机 ffmpeg 抽取音轨；未检测到 ffmpeg。可先导入音频文件或安装 FFmpeg 后重试。',
          );
        }
        const extracted = join(tempDir, `${basename(asset.filename, extname(asset.filename))}.wav`);
        await extractAudioToWav(tools.ffmpegPath, sourcePath, extracted, signal);
        uploadPath = extracted;
      }
      if (settings.mode === 'deepseek') {
        const extension = extname(uploadPath).toLowerCase();
        const bytes = await readFile(uploadPath);
        if (
          (extension !== '.wav' && extension !== '.ogg' && extension !== '.opus') ||
          bytes.byteLength > DEEPSEEK_MAX_BYTES
        ) {
          if (tools.ffmpegPath === null) {
            throw new MediaDeskError(
              'ERR_UNSUPPORTED',
              'DeepSeek 语音转写仅接受 ≤8MB 的 WAV/Ogg 且 ≤120 秒；当前文件需要 ffmpeg 转换，但未检测到 ffmpeg。',
            );
          }
          const converted = join(tempDir, 'deepseek-input.wav');
          await extractAudioToWav(tools.ffmpegPath, uploadPath, converted, signal);
          uploadPath = converted;
          const convertedBytes = await readFile(uploadPath);
          if (convertedBytes.byteLength > DEEPSEEK_MAX_BYTES) {
            throw new MediaDeskError(
              'ERR_FILE_TOO_LARGE',
              'DeepSeek 语音转写单次上限 8MB/120 秒，当前音频过长；请先切分音频。',
            );
          }
        }
      }
      if (asset.kind === 'audio' && asset.durationMs !== null) {
        if (settings.mode === 'deepseek' && asset.durationMs > DEEPSEEK_MAX_SECONDS * 1000) {
          throw new MediaDeskError(
            'ERR_FILE_TOO_LARGE',
            'DeepSeek 语音转写单次上限 120 秒，请先切成短音频再转写。',
          );
        }
      }
      const outcome =
        settings.mode === 'deepseek'
          ? await this.transcribeDeepseek(uploadPath, apiKey, asset.durationMs, signal)
          : await this.transcribeWhisper(uploadPath, asset.filename, apiKey, settings, signal);
      const result: AsrResult = {
        ...outcome,
        provider: settings.mode,
      };
      const updated = await this.deps.media.saveAsrCues(assetId, result.cues, {
        provider: settings.mode,
        timingMode: result.timingMode,
      });
      logger.info('语音转写完成', {
        assetId,
        mode: settings.mode,
        cues: result.cues.length,
      });
      return { asset: updated, cues: result.cues, result };
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  /** 直接转写本地音视频文件（供 CDP 解析器 yt-dlp 音频链路复用），不落媒体资产表。 */
  async transcribeFile(
    filePath: string,
    originalName: string,
    durationMs: number | null = null,
    signal?: AbortSignal,
  ): Promise<AsrResult> {
    const settings = this.deps.getSettings();
    const tools = this.deps.getToolPaths();
    const apiKey =
      settings.mode === 'deepseek'
        ? await this.deps.getApiKey('deepseek')
        : ((await this.deps.getApiKey('asr-whisper')) ?? (await this.deps.getApiKey('openai')));
    if (apiKey === undefined || apiKey.trim().length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        settings.mode === 'deepseek'
          ? '语音转写需要 DeepSeek API Key，请先在设置页配置 DeepSeek。'
          : '语音转写需要 Whisper 兼容接口的 API Key，请先在设置页配置语音转写密钥。',
      );
    }
    const tempDir = await mkdtemp(join(tmpdir(), 'mediadesk-asr-file-'));
    try {
      let uploadPath = filePath;
      const sourceExtension = extname(filePath).toLowerCase();
      if (['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'].includes(sourceExtension)) {
        if (tools.ffmpegPath === null) {
          throw new MediaDeskError(
            'ERR_UNSUPPORTED',
            '视频语音转写需要本机 ffmpeg 抽取音轨；未检测到 ffmpeg。',
          );
        }
        const extracted = join(tempDir, 'extracted.wav');
        await extractAudioToWav(tools.ffmpegPath, filePath, extracted, signal);
        uploadPath = extracted;
      }
      if (settings.mode === 'deepseek') {
        const extension = extname(uploadPath).toLowerCase();
        const bytes = await readFile(uploadPath);
        if (
          (extension !== '.wav' && extension !== '.ogg' && extension !== '.opus') ||
          bytes.byteLength > DEEPSEEK_MAX_BYTES
        ) {
          if (tools.ffmpegPath === null) {
            throw new MediaDeskError(
              'ERR_UNSUPPORTED',
              'DeepSeek 语音转写仅接受 ≤8MB 的 WAV/Ogg 且 ≤120 秒；当前文件需要 ffmpeg 转换。',
            );
          }
          const converted = join(tempDir, 'deepseek-input.wav');
          await extractAudioToWav(tools.ffmpegPath, uploadPath, converted, signal);
          uploadPath = converted;
          const convertedBytes = await readFile(uploadPath);
          if (convertedBytes.byteLength > DEEPSEEK_MAX_BYTES) {
            throw new MediaDeskError(
              'ERR_FILE_TOO_LARGE',
              'DeepSeek 语音转写单次上限 8MB/120 秒，当前音频过长；请先切分音频。',
            );
          }
        }
      }
      if (
        settings.mode === 'deepseek' &&
        durationMs !== null &&
        durationMs > DEEPSEEK_MAX_SECONDS * 1000
      ) {
        throw new MediaDeskError(
          'ERR_FILE_TOO_LARGE',
          'DeepSeek 语音转写单次上限 120 秒，请先切成短音频再转写。',
        );
      }
      const outcome =
        settings.mode === 'deepseek'
          ? await this.transcribeDeepseek(uploadPath, apiKey, durationMs, signal)
          : await this.transcribeWhisper(uploadPath, originalName, apiKey, settings, signal);
      return { ...outcome, provider: settings.mode };
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  private async readJsonResponse<T>(response: Response, label: string): Promise<T> {
    const text = await response.text();
    if (text.trim().length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `${label}返回空响应体，请稍后重试或检查接口兼容性。`,
      );
    }
    if (!response.ok) {
      throw new MediaDeskError(
        response.status === 401 || response.status === 403
          ? 'ERR_PROVIDER_AUTH'
          : 'ERR_PROVIDER_REQUEST',
        `${label}请求失败：HTTP ${response.status}`,
        text.slice(0, 400),
      );
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', `${label}返回了非 JSON 响应。`);
    }
  }

  private async transcribeWhisper(
    uploadPath: string,
    originalName: string,
    apiKey: string,
    settings: AsrSettings,
    signal?: AbortSignal,
  ): Promise<{ cues: SubtitleCue[]; timingMode: 'whisper-native' | 'estimated' }> {
    const bytes = await readFile(uploadPath);
    const form = new FormData();
    const fileName = basename(uploadPath).length > 0 ? basename(uploadPath) : originalName;
    form.append('file', new Blob([new Uint8Array(bytes)], { type: mimeOf(fileName) }), fileName);
    form.append('model', settings.model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    const url = `${settings.baseUrl.replace(/\/+$/, '')}/v1/audio/transcriptions`;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: buildAsrHeaders(apiKey),
      body: form,
      ...(signal === undefined ? {} : { signal }),
    });
    const parsed = await this.readJsonResponse<WhisperResponse>(response, 'Whisper 转写');
    const segments = (parsed.segments ?? []).filter(
      (segment) =>
        typeof segment.text === 'string' &&
        typeof segment.start === 'number' &&
        typeof segment.end === 'number',
    );
    if (segments.length > 0) {
      const cues = segments.map((segment) => {
        const startMs = Math.max(0, Math.round((segment.start ?? 0) * 1000));
        return {
          startMs,
          endMs: Math.max(startMs + 200, Math.round((segment.end ?? 0) * 1000)),
          text: (segment.text ?? '').trim(),
        };
      });
      return { cues: cues.filter((cue) => cue.text.length > 0), timingMode: 'whisper-native' };
    }
    if (typeof parsed.text !== 'string' || parsed.text.trim().length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'Whisper 未返回任何转写文本。');
    }
    const durationMs =
      typeof parsed.duration === 'number' && parsed.duration > 0
        ? Math.round(parsed.duration * 1000)
        : Math.max(1000, parsed.text.length * 180);
    return {
      cues: estimateCuesFromText(parsed.text, durationMs),
      timingMode: 'estimated',
    };
  }

  private async transcribeDeepseek(
    uploadPath: string,
    apiKey: string,
    durationMs: number | null,
    signal?: AbortSignal,
  ): Promise<{ cues: SubtitleCue[]; timingMode: 'estimated' }> {
    const bytes = await readFile(uploadPath);
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(bytes)], { type: mimeOf(basename(uploadPath)) }),
      basename(uploadPath),
    );
    const settings = this.deps.getSettings();
    const url = `${settings.baseUrl.replace(/\/+$/, '')}/v1/tools/asr`;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: buildAsrHeaders(apiKey),
      body: form,
      ...(signal === undefined ? {} : { signal }),
    });
    const parsed = await this.readJsonResponse<DeepseekAsrResponse>(response, 'DeepSeek 转写');
    if (typeof parsed.text !== 'string' || parsed.text.trim().length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'DeepSeek 语音转写返回空文本。');
    }
    const totalMs =
      typeof parsed.duration_ms === 'number' && parsed.duration_ms > 0
        ? parsed.duration_ms
        : durationMs !== null && durationMs > 0
          ? durationMs
          : Math.max(1000, parsed.text.length * 180);
    return {
      cues: estimateCuesFromText(parsed.text, totalMs),
      timingMode: 'estimated',
    };
  }
}
