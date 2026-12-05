import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  asrError,
  ASR_AUTH_FAILED,
  ASR_CONFIG,
  ASR_CONSENT_REQUIRED,
  ASR_FALLBACK_LOCAL,
  ASR_INPUT,
  ASR_OUTPUT_INVALID,
  ASR_RATE_LIMITED,
  ASR_REQUEST_FAILED,
  ASR_TIMEOUT,
} from './errors.js';
import { FfmpegAudioPreparer } from './audio.js';
import {
  commitAsrReservation,
  estimatedAsrMinutes,
  reserveAsrBudget,
  rollbackAsrReservation,
  type AsrBudgetReservation,
} from './budget.js';
import { mergeSegments, type SegmentChunk } from './merge.js';
import { parseVerboseJson, type VerboseJson } from './verbose.js';
import type { AsrAdapter, AsrInput, AsrSegment, AsrTranscription, PreparedAudio, CloudWhisperOptions } from './types.js';

const DEFAULT_MODEL = 'whisper-1';
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_UPLOAD_MB = 20;

class PayloadTooLargeError extends Error {
  readonly status = 413;
}

export function cloudWhisperEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function statusError(status: number): Error {
  if (status === 429) {
    return asrError(ASR_RATE_LIMITED, '云 ASR 请求被限流', {
      remediation: '稍后重试或切换本地 ASR',
      details: { status },
    });
  }
  if (status === 401 || status === 403) {
    return asrError(ASR_AUTH_FAILED, '云 ASR 鉴权失败', {
      remediation: '检查 asr.cloud.api_key_env 指向的环境变量',
      details: { status },
    });
  }
  return asrError(ASR_REQUEST_FAILED, '云 ASR 请求失败', {
    remediation: '检查端点/provider 配置后重试，或切换本地 ASR',
    details: { status },
  });
}

export class CloudWhisperAdapter implements AsrAdapter {
  readonly id = 'cloud-whisper' as const;
  private readonly options: CloudWhisperOptions;
  private consecutiveFailures = 0;

  constructor(options: CloudWhisperOptions) {
    if (!options.baseUrl.trim()) {
      throw asrError(ASR_CONFIG, '云 ASR base_url 不能为空', {
        remediation: '配置 providers.json asr.cloud.base_url_env 指向的环境变量',
      });
    }
    if (!options.apiKey.trim()) {
      throw asrError(ASR_CONFIG, '云 ASR api_key 不能为空', {
        remediation: '配置 asr.cloud.api_key_env 指向的环境变量',
      });
    }
    if (options.prompt !== undefined && options.prompt.length > 200) {
      throw asrError(ASR_INPUT, 'ASR prompt 超过 200 字', {
        remediation: '缩短 handbook 专名提示',
      });
    }
    this.options = options;
  }

  async transcribe(input: AsrInput): Promise<AsrTranscription> {
    if (this.options.consent !== true) {
      throw asrError(ASR_CONSENT_REQUIRED, '云 ASR 上传前必须显式同意', {
        remediation: '确认云上传后重试（CLI 使用 --consent），或切换本地 ASR',
        details: { provider: 'cloud-whisper', reason: 'consent_missing' },
      });
    }
    const model = input.model ?? this.options.model ?? DEFAULT_MODEL;
    const language = input.language ?? this.options.language ?? 'zh';
    const maxBytes = Math.max(1, Math.floor((this.options.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB) * 1024 * 1024));
    const preparer = this.options.audioPreparer ?? new FfmpegAudioPreparer({
      ...(this.options.ffmpegPath === undefined ? {} : { ffmpegPath: this.options.ffmpegPath }),
      ...(this.options.ffprobePath === undefined ? {} : { ffprobePath: this.options.ffprobePath }),
    });
    let prepared: PreparedAudio = await preparer.prepare(input.audioPath, {
      maxBytes,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    let splitRetried = false;
    let reservation: AsrBudgetReservation | undefined;
    let reservationCommitted = false;
    try {
      if (this.options.budget !== undefined) {
        reservation = await reserveAsrBudget(
          this.options.budget,
          estimatedAsrMinutes(prepared.durationMs),
        );
      }
      let chunks: SegmentChunk[];
      while (true) {
        try {
          chunks = await this.transcribeParts(prepared.parts, model, language, input.signal);
          break;
        } catch (error) {
          if (error instanceof PayloadTooLargeError && !splitRetried) {
            splitRetried = true;
            await prepared.cleanup().catch(() => undefined);
            prepared = await preparer.prepare(input.audioPath, {
              maxBytes,
              forceSplit: true,
              ...(input.signal === undefined ? {} : { signal: input.signal }),
            });
            continue;
          }
          if (error instanceof PayloadTooLargeError) {
            throw asrError(ASR_REQUEST_FAILED, '云 ASR 分段后仍返回 413', {
              remediation: '检查 audio 文件或切换本地 ASR',
              details: { status: 413 },
            });
          }
          throw error;
        }
      }
      const segments: AsrSegment[] = mergeSegments(chunks);
      if (segments.length === 0) {
        throw asrError(ASR_OUTPUT_INVALID, '云 ASR 未返回有效分段', {
          remediation: '检查音频是否包含语音',
        });
      }
      if (this.options.budget !== undefined && reservation !== undefined) {
        await commitAsrReservation(this.options.budget, reservation, {
          provider: this.id,
          model,
          minutes: estimatedAsrMinutes(prepared.durationMs),
          durationMs: prepared.durationMs,
          bytes: prepared.totalBytes,
          checksum: prepared.checksum,
        });
        reservationCommitted = true;
      }
      const cost = this.options.costPerMinuteCny;
      return {
        provider: this.id,
        model,
        language,
        durationMs: prepared.durationMs,
        segments,
        ...(cost === undefined
          ? {}
          : { costEstimateCny: Math.round((prepared.durationMs / 60_000) * cost * 1_000_000) / 1_000_000 }),
        checksum: prepared.checksum,
      };
    } finally {
      if (this.options.budget !== undefined && reservation !== undefined && !reservationCommitted) {
        await rollbackAsrReservation(this.options.budget, reservation).catch(() => undefined);
      }
      await prepared.cleanup().catch(() => undefined);
    }
  }

  private async transcribeParts(
    parts: PreparedAudio['parts'],
    model: string,
    language: string,
    signal?: AbortSignal,
  ): Promise<SegmentChunk[]> {
    const chunks: SegmentChunk[] = [];
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      if (part === undefined) {
        continue;
      }
      try {
        const verbose = await this.requestPart(
          part.filePath,
          part.bytes,
          part.sha256,
          model,
          language,
          part.offsetMs,
          signal,
        );
        this.consecutiveFailures = 0;
        chunks.push({
          offsetMs: part.offsetMs,
          segments: verbose.segments.map((segment) => ({
            startMs: Math.round(segment.start * 1000),
            endMs: Math.round(segment.end * 1000),
            text: segment.text,
          })),
        });
        this.options.logger?.info('asr.cloud.part.success', {
          part: index + 1,
          parts: parts.length,
          bytes: part.bytes,
          duration_ms: part.durationMs,
          sha256: part.sha256,
          status: 200,
        });
      } catch (error) {
        if (!(error instanceof PayloadTooLargeError)) {
          this.options.logger?.error('asr.cloud.part.failure', {
            part: index + 1,
            parts: parts.length,
            bytes: part.bytes,
            duration_ms: part.durationMs,
            sha256: part.sha256,
            error_code: error instanceof Error && 'code' in error ? String(error.code) : 'MD_ASR_REQUEST_FAILED',
          });
        }
        throw error;
      }
    }
    return chunks;
  }

  private async requestPart(
    filePath: string,
    bytes: number,
    sha256: string,
    model: string,
    language: string,
    offsetMs: number,
    signal?: AbortSignal,
  ): Promise<VerboseJson> {
    const form = new FormData();
    const data = await readFile(filePath);
    form.append('file', new Blob([new Uint8Array(data)], { type: 'audio/flac' }), basename(filePath));
    form.append('model', model);
    form.append('language', language);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    if (this.options.prompt !== undefined) {
      form.append('prompt', this.options.prompt);
    }
    this.options.logger?.debug('asr.cloud.request', {
      offset_ms: offsetMs,
      bytes,
      sha256,
    });

    let attempt = 0;
    for (;;) {
      let response: { ok: boolean; status: number; text: string };
      try {
        response = await this.fetchWithTimeout(form, signal);
      } catch (error) {
        this.consecutiveFailures += 1;
        if (this.consecutiveFailures >= 3) {
          throw asrError(ASR_FALLBACK_LOCAL, '连续 3 次云 ASR 失败，可切换本地', {
            remediation: '改用本地 faster-whisper，或检查网络/额度',
            details: { fallback_local: true, failures: this.consecutiveFailures },
          });
        }
        throw error;
      }
      if (response.ok) {
        this.consecutiveFailures = 0;
        let raw: unknown;
        try {
          raw = JSON.parse(response.text) as unknown;
        } catch (error) {
          throw asrError(ASR_OUTPUT_INVALID, '云 ASR 响应不是合法 JSON', {
            cause: error,
            remediation: '检查云 ASR 端点实现',
          });
        }
        return parseVerboseJson(raw);
      }
      const status = response.status;
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= 3) {
        throw asrError(ASR_FALLBACK_LOCAL, '连续 3 次云 ASR 失败，可切换本地', {
          remediation: '改用本地 faster-whisper，或检查网络/额度',
          details: { fallback_local: true, failures: this.consecutiveFailures, status },
        });
      }
      if (status === 413) {
        throw new PayloadTooLargeError('云 ASR 返回 413');
      }
      if (status === 429 || status >= 500) {
        if (attempt === 0) {
          attempt = 1;
          await (this.options.sleep ?? defaultSleep)(status === 429 ? 2_000 : 8_000);
          continue;
        }
        throw statusError(status);
      }
      throw statusError(status);
    }
  }

  private async fetchWithTimeout(
    form: FormData,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; status: number; text: string }> {
    const timeoutMs = this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const combined = signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          asrError(ASR_TIMEOUT, '云 ASR 请求超时', {
            remediation: '检查网络或提高 asr.cloud.timeout_ms',
            details: { timeout_ms: timeoutMs },
          }),
        );
      }, timeoutMs);
    });
    try {
      const fetchImpl = this.options.fetchImpl ?? globalThis.fetch;
      const response = await Promise.race([
        fetchImpl(cloudWhisperEndpoint(this.options.baseUrl), {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.options.apiKey}` },
          body: form,
          signal: combined,
        }),
        timeoutPromise,
      ]);
      // 响应体读取也必须受同一超时约束，避免 headers 返回后 body 永久挂起。
      const text = await Promise.race([response.text(), timeoutPromise]);
      return { ok: response.ok, status: response.status, text };
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === ASR_TIMEOUT) {
        throw error;
      }
      if (controller.signal.aborted) {
        throw asrError(ASR_TIMEOUT, '云 ASR 请求超时', {
          remediation: '检查网络或提高 asr.cloud.timeout_ms',
          details: { timeout_ms: timeoutMs },
        });
      }
      throw asrError(ASR_REQUEST_FAILED, '云 ASR 请求失败', {
        cause: error,
        remediation: '检查网络、端点或切换本地 ASR',
      });
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
