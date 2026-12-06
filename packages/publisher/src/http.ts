import { createHash } from 'node:crypto';
import type { PublishPlatform } from '@mediadesk/core';
import {
  publishError,
  PUBLISH_AUTH_FAILED,
  PUBLISH_CREDENTIAL_MISSING,
  PUBLISH_RATE_LIMITED,
  PUBLISH_UPLOAD_FAILED,
} from './errors.js';

/**
 * 官方发布适配器共享底座（V22-PUB2 / Issue #50）。
 *
 * - 凭据只读环境变量/credential_ref（调用方解密后注入）；本模块不落盘/不打印。
 * - 所有 HTTP 请求经注入 fetch（离线 fixture 可测）；超时 + 错误映射。
 * - 上传失败 429/5xx 退避重试 ≤2；认证错误（401/403）不重试。
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpResult {
  status: number;
  body: unknown;
  text: string;
  headers: Headers;
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
export const UPLOAD_MAX_RETRIES = 2;

export interface HttpClientOptions {
  fetchImpl: FetchLike;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** 脱敏日志：只记路径/状态/时长，不含 token/密钥。 */
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
}

export class PublishHttpClient {
  constructor(private readonly options: HttpClientOptions) {}

  /** 单次请求（不重试）。返回状态与解析后的 body（JSON 或文本）。 */
  async request(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array },
  ): Promise<HttpResult> {
    const controller = new AbortController();
    const timeoutMs = this.options.timeoutMs ?? 60_000;
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    try {
      const response = await this.options.fetchImpl(url, {
        method: init.method ?? 'GET',
        headers: init.headers ?? {},
        signal: controller.signal,
        ...(init.body === undefined ? {} : { body: init.body as NonNullable<RequestInit['body']> }),
      });
      const text = await response.text();
      let body: unknown = undefined;
      if (text.trim() !== '') {
        try {
          body = JSON.parse(text) as unknown;
        } catch {
          body = undefined;
        }
      }
      this.options.logger?.debug('publish.http', {
        host: safeHost(url),
        status: response.status,
      });
      return { status: response.status, body, text, headers: response.headers };
    } finally {
      clearTimeout(timer);
    }
  }

  /** 带退避重试的请求：429/5xx 重试 ≤2；其余直接返回。 */
  async requestWithRetry(
    url: string,
    init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array },
  ): Promise<HttpResult> {
    const sleep = this.options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    let last: HttpResult | undefined;
    for (let attempt = 0; attempt <= UPLOAD_MAX_RETRIES; attempt += 1) {
      last = await this.request(url, init);
      if (!RETRYABLE.has(last.status) || attempt >= UPLOAD_MAX_RETRIES) {
        return last;
      }
      await sleep(500 * 2 ** attempt);
    }
    return last as HttpResult;
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid-url';
  }
}

/** 凭据来源：环境变量或 credential_ref 解出的值；缺一即拒绝（不伪造）。 */
export interface PlatformCredentials {
  /** 用于鉴权的 access token（OAuth 或长期 token）。 */
  accessToken: string;
  /** 可选：refresh token（本 Issue 不做自动刷新）。 */
  refreshToken?: string;
  /** 可选：频道/作者 ID。 */
  channelId?: string;
}

export function assertCredentials(
  platform: PublishPlatform,
  credentials: PlatformCredentials | null | undefined,
): PlatformCredentials {
  if (credentials === null || credentials === undefined || credentials.accessToken.trim() === '') {
    throw publishError(PUBLISH_CREDENTIAL_MISSING, `${platform} 未配置凭据，直发已禁用`, {
      remediation: '在连接器设置 OAuth/凭据（密文），或改用导出包人工发布',
      details: { platform, reason: 'credential_missing' },
    });
  }
  return credentials;
}

/** 401/403 → 认证失败（不重试）；429 → 限流；403 配额场景由调用方区分。 */
export function mapHttpError(platform: PublishPlatform, result: HttpResult, reason?: string): never {
  const details = { platform, status: result.status, reason: reason ?? null };
  if (result.status === 401 || result.status === 403) {
    throw publishError(PUBLISH_AUTH_FAILED, `${platform} 认证/授权失败`, {
      remediation: '重新授权 OAuth 或检查凭据范围；认证错误不重试',
      details,
    });
  }
  if (result.status === 429) {
    throw publishError(PUBLISH_RATE_LIMITED, `${platform} 触发限流`, {
      remediation: '降低频率或稍后重试',
      details,
    });
  }
  if (result.status >= 500) {
    throw publishError(PUBLISH_UPLOAD_FAILED, `${platform} 服务端错误`, {
      remediation: '稍后重试；持续失败请改用导出包',
      details,
    });
  }
  throw publishError(PUBLISH_UPLOAD_FAILED, `${platform} 请求失败`, { details });
}

/** 幂等键派生（平台+任务键）：同一任务重复提交返回相同外部 ID。 */
export function externalIdForKey(platform: PublishPlatform, idempotencyKey: string): string {
  return `${platform}_${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 16)}`;
}
