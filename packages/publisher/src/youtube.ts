import { readFile } from 'node:fs/promises';
import {
  PUBLISH_DEFAULT_TITLE_LIMITS,
  type PublishPlatform,
} from '@mediadesk/core';
import {
  publishError,
  PUBLISH_INVALID,
  PUBLISH_QUOTA_EXCEEDED,
  PUBLISH_TITLE_TOO_LONG,
  PUBLISH_UPLOAD_FAILED,
} from './errors.js';
import {
  PublishHttpClient,
  assertCredentials,
  externalIdForKey,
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
 * YouTube Data API v3 适配器（V22-PUB2 / Issue #50）。
 *
 * - 上传：`uploadType=resumable` 两段式 ——
 *   1) `POST /upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` 返回 `Location` 会话 URI；
 *   2) `PUT <session>` 按 `Content-Range` 分块上传（308 继续）。
 *   OAuth Bearer；标题 ≤100 字符，默认配额 10,000 units/day，一次上传约 1600 units。
 * - 状态回读：`GET /youtube/v3/videos?part=status&id=<id>`。
 * - 配额错误（403 quotaExceeded / 429）→ MD_PUBLISH_QUOTA_EXCEEDED；认证错误不重试。
 * - 同一 idempotencyKey 成功后直接返回缓存结果，不重复发起会话/上传。
 */

export interface YouTubeAdapterOptions {
  credentials?: PlatformCredentials | null;
  fetchImpl: FetchLike;
  /** 读取视频字节（调用方注入；测试用内存）。 */
  readVideo?: (path: string) => Promise<Uint8Array>;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
  /** 注入上传端点（测试/代理）；默认官方。 */
  uploadUrl?: string;
  statusUrl?: string;
  /** resumable 单次 PUT 字节数；默认 8 MiB（YouTube 要求 256KB 对齐，默认值已对齐）。 */
  chunkSizeBytes?: number;
}

const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;

const DEFAULT_UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos';
const DEFAULT_STATUS = 'https://www.googleapis.com/youtube/v3/videos';

function isQuotaBody(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) {
    return false;
  }
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const errors = (error as { errors?: unknown }).errors;
  return Array.isArray(errors) && errors.some((entry) => (entry as { reason?: unknown }).reason === 'quotaExceeded');
}

export class YouTubeAdapter implements PublishAdapter {
  readonly kind = 'official_api' as const;
  readonly platform: PublishPlatform = 'youtube';
  private readonly http: PublishHttpClient;
  private readonly options: YouTubeAdapterOptions;
  private readonly completed = new Map<string, AdapterPublishResult>();

  constructor(options: YouTubeAdapterOptions) {
    this.options = options;
    this.http = new PublishHttpClient({
      fetchImpl: options.fetchImpl,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
  }

  capabilities() {
    return capabilityFor('youtube');
  }

  async prepare(input: AdapterPrepareInput): Promise<AdapterPrepareResult> {
    const limit = PUBLISH_DEFAULT_TITLE_LIMITS.youtube;
    if (Array.from(input.title).length > limit) {
      throw publishError(PUBLISH_TITLE_TOO_LONG, `YouTube 标题超过 ${String(limit)} 字符`, {
        details: { platform: 'youtube', limit },
      });
    }
    return {
      normalized: {
        platform: 'youtube',
        title: input.title,
        description: input.body,
        tags: input.tags,
        privacyStatus: input.scheduleAt === '' ? 'public' : 'private',
        publishAt: input.scheduleAt || null,
        idempotencyKey: input.idempotencyKey,
      },
      warnings: [],
    };
  }

  private throwIfQuota(result: { status: number; body: unknown }): void {
    if (result.status === 403 && isQuotaBody(result.body)) {
      throw publishError(PUBLISH_QUOTA_EXCEEDED, 'YouTube 上传配额已用尽', {
        remediation: '等待配额重置或申请提升；或改用导出包人工上传',
        details: { platform: 'youtube', status: 403, reason: 'quotaExceeded' },
      });
    }
  }

  async publish(input: AdapterPrepareInput): Promise<AdapterPublishResult> {
    const cached = this.completed.get(input.idempotencyKey);
    if (cached !== undefined) {
      return cached;
    }
    const credentials = assertCredentials('youtube', this.options.credentials);
    const readVideo = this.options.readVideo ?? (async (path: string) => new Uint8Array(await readFile(path)));
    let bytes: Uint8Array;
    try {
      bytes = await readVideo(input.video);
    } catch (error) {
      throw publishError(PUBLISH_UPLOAD_FAILED, 'YouTube 视频文件不可读', {
        cause: error,
        details: { video: input.video },
      });
    }
    const metadata = {
      snippet: { title: input.title, description: input.body, tags: input.tags, categoryId: '22' },
      status: {
        privacyStatus: input.scheduleAt === '' ? 'public' : 'private',
        ...(input.scheduleAt === '' ? {} : { publishAt: input.scheduleAt }),
      },
    };
    // 1) 建立 resumable 会话，官方返回 Location 会话 URI。
    const init = await this.http.requestWithRetry(
      `${this.options.uploadUrl ?? DEFAULT_UPLOAD}?uploadType=resumable&part=snippet,status`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${credentials.accessToken}`,
          'content-type': 'application/json; charset=UTF-8',
          'x-upload-content-type': 'video/mp4',
          'x-upload-content-length': String(bytes.byteLength),
        },
        body: JSON.stringify(metadata),
      },
    );
    this.throwIfQuota(init);
    if (init.status < 200 || init.status >= 300) {
      mapHttpError('youtube', init);
    }
    const sessionUri = init.headers.get('location');
    if (sessionUri === null || sessionUri === '') {
      throw publishError(PUBLISH_UPLOAD_FAILED, 'YouTube 未返回 resumable 会话地址', {
        details: { platform: 'youtube', status: init.status },
      });
    }
    // 2) 按 Content-Range 分块 PUT；308 表示继续上传下一段。
    const chunkSize = Math.max(1, this.options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE);
    let offset = 0;
    let completedBody: unknown;
    while (offset < bytes.byteLength) {
      const end = Math.min(offset + chunkSize, bytes.byteLength) - 1;
      const chunk = bytes.subarray(offset, end + 1);
      const upload = await this.http.requestWithRetry(sessionUri, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${credentials.accessToken}`,
          'content-type': 'video/mp4',
          'content-range': `bytes ${String(offset)}-${String(end)}/${String(bytes.byteLength)}`,
        },
        body: chunk,
      });
      this.throwIfQuota(upload);
      if (upload.status === 308) {
        offset = end + 1;
        continue;
      }
      if (upload.status < 200 || upload.status >= 300) {
        mapHttpError('youtube', upload);
      }
      completedBody = upload.body;
      break;
    }
    if (completedBody === undefined) {
      throw publishError(PUBLISH_UPLOAD_FAILED, 'YouTube resumable 上传未完成', {
        details: { platform: 'youtube', uploaded: offset, total: bytes.byteLength },
      });
    }
    const id =
      typeof completedBody === 'object' && completedBody !== null
        ? (completedBody as { id?: unknown }).id
        : undefined;
    const result: AdapterPublishResult = {
      externalId: typeof id === 'string' && id !== '' ? id : externalIdForKey('youtube', input.idempotencyKey),
      status: 'succeeded',
      detail: { platform: 'youtube', uploadType: 'resumable' },
    };
    this.completed.set(input.idempotencyKey, result);
    return result;
  }

  async status(externalId: string): Promise<AdapterStatusResult> {
    const credentials = assertCredentials('youtube', this.options.credentials);
    const url = `${this.options.statusUrl ?? DEFAULT_STATUS}?part=status&id=${encodeURIComponent(externalId)}`;
    const result = await this.http.request(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${credentials.accessToken}` },
    });
    if (result.status < 200 || result.status >= 300) {
      return { externalId, status: 'uncertain' };
    }
    const items =
      typeof result.body === 'object' && result.body !== null
        ? (result.body as { items?: unknown }).items
        : undefined;
    if (!Array.isArray(items) || items.length === 0) {
      return { externalId, status: 'uncertain' };
    }
    const uploadStatus = (items[0] as { status?: { uploadStatus?: unknown } }).status?.uploadStatus;
    const status =
      uploadStatus === 'processed' || uploadStatus === 'uploaded'
        ? 'published'
        : uploadStatus === 'rejected' || uploadStatus === 'failed'
          ? 'failed'
          : 'pending';
    return {
      externalId,
      status,
      readbackUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(externalId)}`,
    };
  }
}

export { PUBLISH_INVALID };
