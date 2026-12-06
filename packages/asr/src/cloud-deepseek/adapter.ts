import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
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
import {
  asrError,
  ASR_AUTH_FAILED,
  ASR_CONSENT_REQUIRED,
  ASR_RATE_LIMITED,
  ASR_REQUEST_FAILED,
  ASR_TIMEOUT,
} from '../errors.js';
import {
  commitAsrReservation,
  estimatedAsrMinutes,
  reserveAsrBudget,
  rollbackAsrReservation,
  type AsrBudgetOptions,
  type AsrBudgetReservation,
} from '../budget.js';
import type { AsrAdapter, AsrInput, AsrTranscription } from '../types.js';

/**
 * DeepSeek 云端 ASR 适配器（V23-2 / Issue #74）。
 *
 * 官方约束（api-docs.deepseek.com/zh-cn/guides/asr）：
 * - `POST /v1/tools/asr`，multipart `file`
 * - 仅 16-bit PCM WAV / Ogg Opus；≤8 MiB；≤120 s；无 language 参数
 * - 返回 `{request_id,text,duration_ms}`，**无时间戳**
 *
 * 因此按 115s/8MiB 双约束切片（1s 重叠）→ 逐片转写 → 重叠去重 →
 * 按字符权重估算时间轴，标注 `timingMode='estimated'`；精确时间轴仍来自剪映字幕（exact）。
 */

export const DEEPSEEK_ASR_ENDPOINT = '/v1/tools/asr';
export const DEEPSEEK_ASR_TIMING_SOURCE = 'deepseek-asr/char-weight-v1';

export interface DeepseekAsrSettings {
  /** 上传前必须显式为 true；缺失时在抽取与请求前拒绝。 */
  consent: boolean;
  timeoutMs?: number;
  /** 429/503 退避重试次数，默认 1。 */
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
  /** 分钟预算账本；提供时请求前预留、成功后结算、失败回滚。 */
  budget?: AsrBudgetOptions;
  /** 仅用于记录，DeepSeek ASR 不接受 model 参数。 */
  modelLabel?: string;
  sleep?: (ms: number) => Promise<void>;
}

export interface DeepseekAsrResult extends AsrTranscription {
  timingMode: 'estimated';
  timingSource: typeof DEEPSEEK_ASR_TIMING_SOURCE;
  timingConfidence: 'low';
  parts: Array<{
    index: number;
    offsetMs: number;
    durationMs: number;
    chars: number;
    requestId?: string;
  }>;
  mergeWarning?: string;
}

interface DsAsrResponse {
  request_id?: string;
  text?: string;
  duration_ms?: number;
}

class TooLargeError extends Error {
  readonly status = 413;
}

function statusOf(error: unknown): number {
  const status = (error as { details?: { status?: unknown } }).details?.status;
  return typeof status === 'number' ? status : 0;
}

/** 按语义映射稳定错误码（408/504 超时、429 限流、401/403 鉴权、其余失败）。 */
export function mapDeepseekAsrError(error: unknown): Error {
  if (error instanceof Error && (error as { code?: unknown }).code !== undefined) {
    const code = String((error as { code?: unknown }).code);
    if (code.startsWith('MD_')) {
      return error;
    }
  }
  const status = statusOf(error);
  if (status === 401 || status === 403) {
    return asrError(ASR_AUTH_FAILED, 'DeepSeek ASR 鉴权失败', {
      remediation: '检查 DEEPSEEK_API_KEY 环境变量',
      details: { status },
    });
  }
  if (status === 429) {
    return asrError(ASR_RATE_LIMITED, 'DeepSeek ASR 并发超限', {
      remediation: '降低并发或稍后重试',
      details: { status },
    });
  }
  if (status === 408 || status === 504) {
    return asrError(ASR_TIMEOUT, 'DeepSeek ASR 处理超时', {
      remediation: '缩短音频或稍后重试',
      details: { status },
    });
  }
  return asrError(ASR_REQUEST_FAILED, 'DeepSeek ASR 请求失败', {
    remediation: '检查音频格式（16-bit PCM WAV）与大小后重试',
    details: { status },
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
  return new Uint8Array(Buffer.concat([head, Buffer.from(bytes), tail]));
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
      throw asrError(ASR_CONSENT_REQUIRED, 'DeepSeek ASR 上传前必须显式同意', {
        remediation: '确认上传音频后使用 --consent 重试',
        details: { provider: 'deepseek-asr', reason: 'consent_missing' },
      });
    }
    const limits = {
      maxBytes: Math.min(this.options.maxBytes ?? DS_ASR_MAX_BYTES, DS_ASR_MAX_BYTES),
      maxSeconds: Math.min(this.options.maxSeconds ?? DS_ASR_MAX_SECONDS, DS_ASR_MAX_SECONDS),
      ...(this.options.sliceSeconds === undefined ? {} : { sliceSeconds: this.options.sliceSeconds }),
      ...(this.options.overlapMs === undefined ? {} : { overlapMs: this.options.overlapMs }),
    };
    const prepareOptions = (forceSplit: boolean): PrepareDeepseekAudioOptions => ({
      ...limits,
      ...(forceSplit ? { forceSplit: true } : {}),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    let prepared: PreparedDeepseekAudio = await this.preparer.prepare(
      input.audioPath,
      prepareOptions(false),
    );

    let reservation: AsrBudgetReservation | undefined;
    let committed = false;
    try {
      if (this.options.budget !== undefined) {
        reservation = await reserveAsrBudget(
          this.options.budget,
          estimatedAsrMinutes(prepared.durationMs),
        );
      }
      let texts: Array<{
        index: number;
        offsetMs: number;
        durationMs: number;
        text: string;
        requestId?: string;
      }>;
      let shrinkRetried = false;
      for (;;) {
        try {
          texts = await this.transcribeParts(prepared.parts, input.signal);
          break;
        } catch (error) {
          if (error instanceof TooLargeError && !shrinkRetried) {
            // 413：按 0.5 倍缩短切片并强制重切，最多一次。
            shrinkRetried = true;
            const smaller = Math.max(30, Math.floor((limits.sliceSeconds ?? 115) / 2));
            await prepared.cleanup().catch(() => undefined);
            prepared = await this.preparer.prepare(input.audioPath, {
              ...prepareOptions(true),
              sliceSeconds: smaller,
            });
            continue;
          }
          if (error instanceof TooLargeError) {
            throw asrError(ASR_REQUEST_FAILED, 'DeepSeek ASR 缩片后仍返回 413', {
              remediation: '检查音频格式或改用云端 Whisper',
              details: { status: 413 },
            });
          }
          throw error;
        }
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
        merged.push({ ...current, text: deduped.text });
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

      if (this.options.budget !== undefined && reservation !== undefined) {
        await commitAsrReservation(this.options.budget, reservation, {
          provider: this.id,
          model: this.options.modelLabel ?? 'deepseek-asr',
          minutes: estimatedAsrMinutes(prepared.durationMs),
          durationMs: prepared.durationMs,
          bytes: prepared.totalBytes,
          checksum: prepared.checksum,
        });
        committed = true;
      }

      return {
        provider: 'deepseek-asr',
        model: this.options.modelLabel ?? 'deepseek-asr',
        language: input.language ?? 'zh',
        durationMs: Math.max(prepared.durationMs, timeline.durationMs),
        segments: timeline.segments.map((segment) => ({
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text,
        })),
        checksum: prepared.checksum,
        timingMode: 'estimated',
        timingSource: DEEPSEEK_ASR_TIMING_SOURCE,
        timingConfidence: 'low',
        parts: timeline.parts.map((part) => ({
          index: part.index,
          offsetMs: part.offset_ms,
          durationMs: part.duration_ms,
          chars: part.chars,
          ...(part.request_id === undefined ? {} : { requestId: part.request_id }),
        })),
        ...(timeline.mergeWarning === undefined ? {} : { mergeWarning: timeline.mergeWarning }),
      };
    } finally {
      if (this.options.budget !== undefined && reservation !== undefined && !committed) {
        await rollbackAsrReservation(this.options.budget, reservation).catch(() => undefined);
      }
      await prepared.cleanup().catch(() => undefined);
    }
  }

  private async transcribeParts(
    parts: readonly DeepseekAudioPart[],
    signal: AbortSignal | undefined,
  ): Promise<
    Array<{
      index: number;
      offsetMs: number;
      durationMs: number;
      text: string;
      requestId?: string;
    }>
  > {
    const texts: Array<{
      index: number;
      offsetMs: number;
      durationMs: number;
      text: string;
      requestId?: string;
    }> = [];
    for (const [index, part] of parts.entries()) {
      const result = await this.transcribePart(part, index, signal);
      texts.push({
        index,
        offsetMs: part.offsetMs,
        durationMs: part.durationMs,
        text: result.text,
        ...(result.requestId === undefined ? {} : { requestId: result.requestId }),
      });
    }
    return texts;
  }

  private async transcribePart(
    part: DeepseekAudioPart,
    index: number,
    signal?: AbortSignal,
  ): Promise<{ text: string; requestId?: string }> {
    const maxRetries = this.options.maxRetries ?? 1;
    const maxBytes = Math.min(this.options.maxBytes ?? DS_ASR_MAX_BYTES, DS_ASR_MAX_BYTES);
    const sleep =
      this.options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    for (let attempt = 0; ; attempt += 1) {
      if (signal?.aborted === true) {
        throw asrError(ASR_REQUEST_FAILED, 'DeepSeek ASR 已取消', { details: { index } });
      }
      try {
        const bytes = new Uint8Array(await readFile(part.filePath));
        if (bytes.byteLength > maxBytes) {
          throw new TooLargeError('payload too large');
        }
        const boundary = `----mdesk${Date.now().toString(16)}${String(index)}${String(attempt)}`;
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
        if (error instanceof TooLargeError) {
          throw error;
        }
        const status = statusOf(error);
        if (status === 413) {
          throw new TooLargeError('payload too large');
        }
        const code = (error as { code?: string }).code ?? '';
        if (status === 401 || status === 403 || code === 'MD_DS_TOOLS_AUTH') {
          throw mapDeepseekAsrError(error);
        }
        const retryable = status === 429 || status === 503 || code === 'MD_DS_TOOLS_RATE_LIMIT';
        if (retryable && attempt < maxRetries) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        throw mapDeepseekAsrError(error);
      }
    }
  }
}
