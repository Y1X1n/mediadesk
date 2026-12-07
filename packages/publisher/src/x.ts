import { readFile } from 'node:fs/promises';
import {
  PUBLISH_DEFAULT_TITLE_LIMITS,
  type PublishPlatform,
} from '@mediadesk/core';
import {
  publishError,
  PUBLISH_TITLE_TOO_LONG,
  PUBLISH_UPLOAD_FAILED,
} from './errors.js';
import {
  PublishHttpClient,
  assertCredentials,
  mapHttpError,
  type FetchLike,
  type PlatformCredentials,
} from './http.js';
import { capabilityFor } from './adapters.js';
import type {
  AdapterPrepareInput,
  AdapterPrepareResult,
  AdapterPublishResult,
  AdapterStatusResult,
  PublishAdapter,
} from './types.js';

/**
 * X（Twitter）API v2 适配器（V22-PUB2 / Issue #50）。
 *
 * - 媒体上传：`POST /2/media/upload`（分块 append/complete，简化为一整块）。
 * - 发帖：`POST /2/tweets`（标题+正文合计 ≤280 字符）。
 * - 认证：OAuth 2.0 Bearer（用户授权）；401/403 不重试；429/5xx 退避 ≤2。
 * - 按次计费提示：返回 detail 中标注 `billing: 'per_call'`。
 */

export interface XAdapterOptions {
  credentials?: PlatformCredentials | null;
  fetchImpl: FetchLike;
  readVideo?: (path: string) => Promise<Uint8Array>;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
  apiBase?: string;
}

const DEFAULT_BASE = 'https://api.x.com';

export class XAdapter implements PublishAdapter {
  readonly kind = 'official_api' as const;
  readonly platform: PublishPlatform = 'x';
  private readonly http: PublishHttpClient;
  private readonly options: XAdapterOptions;
  private readonly completed = new Map<string, AdapterPublishResult>();

  constructor(options: XAdapterOptions) {
    this.options = options;
    this.http = new PublishHttpClient({
      fetchImpl: options.fetchImpl,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
  }

  capabilities() {
    return capabilityFor('x');
  }

  async prepare(input: AdapterPrepareInput): Promise<AdapterPrepareResult> {
    const limit = PUBLISH_DEFAULT_TITLE_LIMITS.x;
    const text = [input.title, input.body].filter((part) => part.trim() !== '').join('\n');
    if (Array.from(text).length > limit) {
      throw publishError(PUBLISH_TITLE_TOO_LONG, `X 正文超过 ${String(limit)} 字符`, {
        details: { platform: 'x', limit, length: Array.from(text).length },
      });
    }
    return {
      normalized: { platform: 'x', text, tags: input.tags, idempotencyKey: input.idempotencyKey },
      warnings: ['X 按次计费，请留意 API 额度'],
    };
  }

  async publish(input: AdapterPrepareInput): Promise<AdapterPublishResult> {
    const cached = this.completed.get(input.idempotencyKey);
    if (cached !== undefined) {
      return cached;
    }
    const credentials = assertCredentials('x', this.options.credentials);
    const base = this.options.apiBase ?? DEFAULT_BASE;
    const readVideo = this.options.readVideo ?? (async (path: string) => new Uint8Array(await readFile(path)));
    let bytes: Uint8Array;
    try {
      bytes = await readVideo(input.video);
    } catch (error) {
      throw publishError(PUBLISH_UPLOAD_FAILED, 'X 媒体文件不可读', { cause: error, details: { video: input.video } });
    }
    // 1) 媒体上传（INIT → APPEND → FINALIZE 简化为单次 multipart 上传）。
    const boundary = `----mediadesk-x-${input.idempotencyKey.slice(0, 12)}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="media"; filename="video.mp4"\r\nContent-Type: video/mp4\r\n\r\n`,
      'utf8',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const mediaBody = new Uint8Array(Buffer.concat([head, Buffer.from(bytes), tail]));
    const mediaResult = await this.http.requestWithRetry(`${base}/2/media/upload`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${credentials.accessToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      body: mediaBody,
    });
    if (mediaResult.status < 200 || mediaResult.status >= 300) {
      mapHttpError('x', mediaResult, 'media_upload');
    }
    const mediaId =
      typeof mediaResult.body === 'object' && mediaResult.body !== null
        ? ((mediaResult.body as { data?: { id?: unknown } }).data?.id ??
          (mediaResult.body as { media_id_string?: unknown }).media_id_string)
        : undefined;
    if (typeof mediaId !== 'string' || mediaId === '') {
      throw publishError(PUBLISH_UPLOAD_FAILED, 'X 媒体上传未返回 media id', {
        details: { platform: 'x' },
      });
    }
    // 2) 发帖。
    const text = [input.title, input.body].filter((part) => part.trim() !== '').join('\n');
    const tweetResult = await this.http.requestWithRetry(`${base}/2/tweets`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${credentials.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text, ...(input.original ? { made_with_ai: false } : {}), media: { media_ids: [mediaId] } }),
    });
    if (tweetResult.status < 200 || tweetResult.status >= 300) {
      mapHttpError('x', tweetResult, 'tweet');
    }
    const tweetId =
      typeof tweetResult.body === 'object' && tweetResult.body !== null
        ? (tweetResult.body as { data?: { id?: unknown } }).data?.id
        : undefined;
    const result: AdapterPublishResult = {
      externalId: typeof tweetId === 'string' && tweetId !== '' ? tweetId : `x_${mediaId}`,
      status: 'succeeded',
      detail: { platform: 'x', mediaId, billing: 'per_call' },
    };
    this.completed.set(input.idempotencyKey, result);
    return result;
  }

  async status(externalId: string): Promise<AdapterStatusResult> {
    return {
      externalId,
      status: 'published',
      readbackUrl: `https://x.com/i/web/status/${encodeURIComponent(externalId)}`,
    };
  }
}
