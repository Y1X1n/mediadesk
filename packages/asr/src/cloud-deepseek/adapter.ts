import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import type { DeepseekToolsClient } from '@mediadesk/deepseek-tools';
import {
  DS_ASR_MAX_BYTES,
  DS_ASR_MAX_SECONDS,
  DeepseekAudioPreparer,
  type DeepseekAudioPart,
  type PrepareDeepseekAudioOptions,
  type PreparedDeepseekAudio,
} from './audio.js';
import { dedupeOverlap, estimateTimeline } from './timeline.js';
import type { AsrAdapter, AsrInput, AsrTranscription } from '../types.js';

/**
 * DeepSeek 云端 ASR 适配器（Issue #74 / V23-2）。
 *
 * 官方约束（已核实 api-docs.deepseek.com/zh-cn/guides/asr）：
 * - `POST https://api.deepseek.com/v1/tools/asr`，multipart `file`
 * - 仅 16-bit PCM WAV / Ogg Opus；≤8 MiB；≤120 s；无 language 参数
 * - 返回 `{request_id,text,duration_ms}`，**无时间戳**
 *
 * 因此按 115s/8MiB 双约束切片 → 逐片转写 → 重叠去重 → 按字符权重估算时间轴，
 * 结果标注 `timingMode: 'estimated'`，精确时间轴仍由剪映识别字幕提供（exact）。
 */

export const DEEPSEEK_ASR_ENDPOINT = '/v1/tools/asr';
export const DEEPSEEK_ASR_TIMING_SOURCE = 'deepseek-asr/char-weight-v1';

export const DS_ASR_FAILED = 'MD_ASR_DS_FAILED';
export const DS_ASR_RATE_LIMIT = 'MD_ASR_DS_RATE_LIMIT';
export const DS_ASR_TIMEOUT = 'MD_ASR_DS_TIMEOUT';
export const DS_ASR_INPUT = 'MD_ASR_DS_INPUT';

export interface DeepseekAsrSettings {
  /** 上传前必须显式为 true；缺失时在抽取与请求前拒绝。 */
  consent: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  maxBytes?: number;
  maxSeconds?: number;
  sliceSeconds?: number;
  overlapMs?: number;
}

export interface DeepseekAsrOptions extends DeepseekAsrSettings {
  client: Pick<DeepseekToolsClient, 'request'>;
  preparer?: Pick<DeepseekAudioPreparer, 'prepare'>;
  ffmpegPath?: string;
  ffprobePath?: string;
  /** 仅用于记录，DeepSeek ASR 不接受 model 参数。 */
  modelLabel?: string;
}

export interface DeepseekAsrResult extends AsrTranscription {
  timingMode: 'estimated';
  timingSource: typeof DEEPSEEK_ASR_TIMING_SOURCE;
  timingConfidence: 'low';
}

interface DsAsrResponse {
  request_id?: string;
  text?: string;
  duration_ms?: number;
}

function dsError(
  code: string,
  message: string,
  details?: Record<string, unknown>,
  cause?: unknown,
): MdeskError {
  return new MdeskError(code, message, {
    remediation: '确认音频为 16-bit PCM WAV、≤8MiB、≤120s；稍后重试或改用剪映识别字幕',
    ...(details === undefined ? {} : { details }),
    ...(cause === undefined ? {} : { cause }),
  });
}

/** 按 DeepSeek 要求构造 multipart/form-data 请求体（字段名固定为 file）。 */
export function buildAsrMultipart(
  filename: string,
  bytes: Uint8Array,
  boundary: string,
): Uint8Array {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: audio/wav\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const body = Buffer.concat([head, Buffer.from(bytes), tail]);
  return new Uint8Array(body);
}

/** 将 DeepSeek 工具客户端错误映射为 ASR 稳定错误码。 */
export function deepseekAsrStatusError(error: unknown): MdeskError {
  const code = (error as { code?: string }).code ?? '';
  if (code === 'MD_DS_TOOLS_RATE_LIMIT') {
    return dsError(DS_ASR_RATE_LIMIT, 'DeepSeek ASR 并发超限', { upstream: code }, error);
  }
  if (code === 'MD_DS_TOOLS_TIMEOUT') {
    return dsError(DS_ASR_TIMEOUT, 'DeepSeek ASR 请求超时', { upstream: code }, error);
  }
  return dsError(DS_ASR_FAILED, 'DeepSeek ASR 转写失败', { upstream: code }, error);
}

export class DeepseekAsrAdapter implements AsrAdapter {
  readonly id = 'deepseek-asr' as AsrAdapter['id'];
  private readonly options: DeepseekAsrOptions;
  private readonly preparer: Pick<DeepseekAudioPreparer, 'prepare'>;

  constructor(options: DeepseekAsrOptions) {
    this.options = options;
    this.preparer =
      options.preparer ??
      new DeepseekAudioPreparer({
        ...(options.ffmpegPath === undefined ? {} : { ffmpegPath: options.ffmpegPath }),
        ...(options.ffprobePath === undefined ? {} : { ffprobePath: options.ffprobePath }),
      });
  }

  async transcribe(input: AsrInput): Promise<DeepseekAsrResult> {
    if (this.options.consent !== true) {
      throw new MdeskError('MD_ASR_CONSENT_REQUIRED', '未同意上传音频到云端', {
        remediation: '显式确认同意后再调用；音频将发送到 DeepSeek',
        details: { provider: 'deepseek-asr' },
      });
    }
    const prepareOptions: PrepareDeepseekAudioOptions = {
      maxBytes: this.options.maxBytes ?? DS_ASR_MAX_BYTES,
      maxSeconds: this.options.maxSeconds ?? DS_ASR_MAX_SECONDS,
      ...(this.options.sliceSeconds === undefined ? {} : { sliceSeconds: this.options.sliceSeconds }),
      ...(this.options.overlapMs === undefined ? {} : { overlapMs: this.options.overlapMs }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    };
    const prepared: PreparedDeepseekAudio = await this.preparer.prepare(
      input.audioPath,
      prepareOptions,
    );

    try {
      const texts: Array<{
        index: number;
        offsetMs: number;
        durationMs: number;
        text: string;
        requestId?: string;
      }> = [];
      for (const [index, part] of prepared.parts.entries()) {
        const result = await this.transcribePart(part, index, input.signal);
        texts.push({
          index,
          offsetMs: part.offsetMs,
          durationMs: part.durationMs,
          text: result.text,
          ...(result.requestId === undefined ? {} : { requestId: result.requestId }),
        });
      }

      // 相邻切片有 1s 重叠：把上一片尾部与下一片头部去重，保留后者（含其时间区间）。
      const merged: typeof texts = [];
      for (const current of texts) {
        const previous = merged[merged.length - 1];
        if (previous === undefined) {
          merged.push({ ...current });
          continue;
        }
        const deduped = dedupeOverlap(previous.text, current.text);
        previous.text = deduped.text;
        merged.push({ ...current });
      }

      const timeline = estimateTimeline(
        merged
          .filter((entry) => entry.text.length > 0)
          .map((entry) => ({
            index: entry.index,
            offsetMs: entry.offsetMs,
            durationMs: entry.durationMs,
            text: entry.text,
            ...(entry.requestId === undefined ? {} : { requestId: entry.requestId }),
          })),
      );

      return {
        provider: 'deepseek-asr',
        model: this.options.modelLabel ?? 'deepseek-asr',
        language: input.language ?? 'zh',
        durationMs: prepared.durationMs,
        segments: timeline.segments,
        checksum: prepared.checksum,
        timingMode: 'estimated',
        timingSource: DEEPSEEK_ASR_TIMING_SOURCE,
        timingConfidence: 'low',
      };
    } finally {
      await prepared.cleanup();
    }
  }

  private async transcribePart(
    part: DeepseekAudioPart,
    index: number,
    signal?: AbortSignal,
  ): Promise<{ text: string; requestId?: string }> {
    const maxRetries = this.options.maxRetries ?? 2;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (signal?.aborted === true) {
        throw dsError(DS_ASR_FAILED, '请求已取消', { index });
      }
      try {
        const bytes = new Uint8Array(await readFile(part.filePath));
        if (bytes.byteLength > (this.options.maxBytes ?? DS_ASR_MAX_BYTES)) {
          throw dsError(DS_ASR_INPUT, '切片仍超过 8MiB 上限', {
            index,
            bytes: bytes.byteLength,
          });
        }
        const boundary = `----mdesk${Date.now().toString(16)}${index}${attempt}`;
        const result = await this.options.client.request<DsAsrResponse>({
          path: DEEPSEEK_ASR_ENDPOINT,
          method: 'POST',
          body: buildAsrMultipart(basename(part.filePath), bytes, boundary),
          headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
          ...(this.options.timeoutMs === undefined ? {} : { timeoutMs: this.options.timeoutMs }),
          ...(signal === undefined ? {} : { signal }),
        });
        return {
          text: typeof result.data.text === 'string' ? result.data.text : '',
          ...(result.requestId === undefined ? {} : { requestId: result.requestId }),
        };
      } catch (error) {
        lastError = error;
        const code = (error as { code?: string }).code ?? '';
        if (code === 'MD_DS_TOOLS_AUTH' || code === 'MD_DS_TOOLS_DISABLED') {
          throw error;
        }
        const retryable = code === 'MD_DS_TOOLS_RATE_LIMIT' || code === 'MD_DS_TOOLS_TIMEOUT';
        if (attempt >= maxRetries) {
          throw deepseekAsrStatusError(error);
        }
        if (retryable) {
          await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
        }
      }
    }
    throw deepseekAsrStatusError(lastError);
  }
}
