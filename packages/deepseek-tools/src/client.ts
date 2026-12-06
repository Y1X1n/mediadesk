import type { Logger } from '@mediadesk/core';
import {
  DS_TOOLS_AUTH,
  DS_TOOLS_DISABLED,
  DS_TOOLS_FAILED,
  DS_TOOLS_RATE_LIMIT,
  DS_TOOLS_TIMEOUT,
  dsToolsError,
} from './errors.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const DEFAULT_TOOLS_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_RETRIES = 1;

export interface DeepseekToolsConfig {
  /** 总开关；false 时任何调用都直接拒绝。 */
  enabled: boolean;
  /** 已解析的 https 基址（允许 ${ENV} 由调用方先展开）。 */
  baseUrl: string;
  /** 仅变量名，绝不保存 key 值。 */
  apiKeyEnv: string;
  timeoutMs: number;
}

export interface DeepseekClientOptions {
  config: DeepseekToolsConfig;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
  logger?: Logger;
  sleep?: (ms: number) => Promise<void>;
  /** 429/5xx 重试次数，默认 1；401/400 永不重试。 */
  maxRetries?: number;
  /** 重试退避基数，默认 500ms（第 n 次为 base × 2^(n-1)）。 */
  retryDelayMs?: number;
}

export interface DeepseekRequestInit {
  method?: 'GET' | 'POST';
  /** 以 / 开头的路径，例如 /v1/tools/asr。 */
  path: string;
  body?: string | Uint8Array;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** json（默认）解析 JSON；binary 返回原始字节（TTS 音频）。 */
  responseType?: 'json' | 'binary';
}

export interface DeepseekToolResponse<T = unknown> {
  status: number;
  data: T;
  requestId?: string;
}

/** 二进制响应（TTS 音频）：字节 + Content-Type。 */
export interface DeepseekBinaryResponse {
  status: number;
  bytes: Uint8Array;
  contentType: string;
  requestId?: string;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const TIMEOUT_STATUS = new Set([408, 504]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function abortReason(signal: AbortSignal): unknown {
  return (signal as AbortSignal & { reason?: unknown }).reason ?? new Error('aborted');
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    ((error as { name?: unknown }).name === 'AbortError' ||
      (error as { name?: unknown }).name === 'TimeoutError')
  );
}

/** 在统一超时信号下读取响应体：body 挂起同样触发超时。 */
function readText(response: Response, signal: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    const onAbort = (): void => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    response.text().then(
      (text) => {
        signal.removeEventListener('abort', onAbort);
        resolve(text);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function parseJsonSafe(text: string): unknown {
  if (text.trim() === '') {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function requestIdOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const value = (data as Record<string, unknown>)['request_id'];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * DeepSeek 工具 HTTP 客户端：key 只从环境变量读取；超时覆盖 fetch 与 body；
 * 429/5xx 重试一次，401/403/400 不重试；日志/错误不含 key、音频或正文。
 */
export class DeepseekToolsClient {
  private readonly options: DeepseekClientOptions;

  constructor(options: DeepseekClientOptions) {
    this.options = options;
  }

  /** key 是否存在（只读判断，不返回值）。 */
  hasApiKey(): boolean {
    const key = (this.options.env ?? process.env)[this.options.config.apiKeyEnv];
    return typeof key === 'string' && key.trim() !== '';
  }

  /** 工具是否可用：总开关开启且环境变量存在 key。 */
  isAvailable(): boolean {
    return this.options.config.enabled && this.hasApiKey();
  }

  private assertAvailable(): void {
    if (!this.options.config.enabled) {
      throw dsToolsError(DS_TOOLS_DISABLED, 'DeepSeek 工具未启用', {
        remediation: '在 providers.json 设置 deepseek_tools.enabled=true 并显式同意上传',
        details: { reason: 'disabled', api_key_env: this.options.config.apiKeyEnv },
      });
    }
    if (!this.hasApiKey()) {
      throw dsToolsError(DS_TOOLS_DISABLED, 'DeepSeek 工具缺少 API key', {
        remediation: `设置环境变量 ${this.options.config.apiKeyEnv} 后重试（key 不写入配置/日志）`,
        details: { reason: 'missing_key', api_key_env: this.options.config.apiKeyEnv },
      });
    }
  }

  private endpoint(path: string): string {
    return `${this.options.config.baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
  }

  private async attempt(
    request: DeepseekRequestInit,
    apiKey: string,
    timeoutMs: number,
  ): Promise<{ status: number; text: string; bytes: Uint8Array; contentType: string; timedOut: boolean }> {
    const controller = new AbortController();
    const onExternalAbort = (): void => controller.abort(abortReason(request.signal as AbortSignal));
    request.signal?.addEventListener('abort', onExternalAbort, { once: true });
    // 调用方传入已取消的 signal 时，addEventListener 不会再触发，必须立即传播。
    if (request.signal?.aborted === true) {
      controller.abort(abortReason(request.signal));
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('timeout'));
    }, timeoutMs);
    const headers: Record<string, string> = {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json',
      ...(request.headers ?? {}),
    };
    if (request.body !== undefined && headers['content-type'] === undefined) {
      headers['content-type'] = 'application/json';
    }
    const fetchImpl = this.options.fetchImpl ?? (globalThis.fetch as FetchLike);
    try {
      const init: RequestInit = {
        method: request.method ?? 'POST',
        headers,
        signal: controller.signal,
      };
      if (request.body !== undefined) {
        init.body = request.body as NonNullable<RequestInit['body']>;
      }
      const response = await fetchImpl(this.endpoint(request.path), init);
      if (request.responseType === 'binary') {
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { status: response.status, text: '', bytes, contentType: response.headers.get('content-type') ?? '', timedOut };
      }
      const text = await readText(response, controller.signal);
      return { status: response.status, text, bytes: new Uint8Array(0), contentType: '', timedOut };
    } catch (error) {
      if (timedOut) {
        return { status: 0, text: '', bytes: new Uint8Array(0), contentType: '', timedOut: true };
      }
      if (isAbortError(error) || request.signal?.aborted === true) {
        throw dsToolsError(DS_TOOLS_TIMEOUT, 'DeepSeek 工具请求已取消或超时', {
          cause: error,
          details: { path: request.path, timeout_ms: timeoutMs },
        });
      }
      throw dsToolsError(DS_TOOLS_FAILED, 'DeepSeek 工具请求失败', {
        cause: error,
        remediation: '检查网络后重试；持续失败请改用其他通道或稍后再试',
        details: { path: request.path },
      });
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  /**
   * 发送请求并解析 JSON。成功返回 {status, data, requestId}；
   * 失败按语义映射稳定错误码，不泄露响应正文。
   */
  async request<T = unknown>(request: DeepseekRequestInit): Promise<DeepseekToolResponse<T>> {
    this.assertAvailable();
    const apiKey = (this.options.env ?? process.env)[this.options.config.apiKeyEnv] as string;
    const timeoutMs = request.timeoutMs ?? this.options.config.timeoutMs ?? DEFAULT_TOOLS_TIMEOUT_MS;
    const maxRetries = this.options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const sleep = this.options.sleep ?? defaultSleep;
    const retryDelay = this.options.retryDelayMs ?? 500;
    let last: { status: number; text: string; bytes: Uint8Array; contentType: string; timedOut: boolean } | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const started = Date.now();
      last = await this.attempt(request, apiKey, timeoutMs);
      this.options.logger?.debug('deepseek.tools', {
        path: request.path,
        status: last.status,
        attempt,
        duration_ms: Date.now() - started,
      });
      if (last.timedOut) {
        throw dsToolsError(DS_TOOLS_TIMEOUT, 'DeepSeek 工具请求超时', {
          remediation: '缩短输入或提高 deepseek_tools.timeout_ms 后重试',
          details: { path: request.path, timeout_ms: timeoutMs },
        });
      }
      if (!RETRYABLE_STATUS.has(last.status) || attempt >= maxRetries) {
        break;
      }
      await sleep(retryDelay * 2 ** attempt);
    }
    const result = last as { status: number; text: string; bytes: Uint8Array; contentType: string; timedOut: boolean };
    const data = parseJsonSafe(result.text);
    const requestId = requestIdOf(data);
    if (result.status >= 200 && result.status < 300) {
      return {
        status: result.status,
        data: data as T,
        ...(requestId === undefined ? {} : { requestId }),
      };
    }
    const details = {
      path: request.path,
      status: result.status,
      ...(requestId === undefined ? {} : { request_id: requestId }),
    };
    if (result.status === 401 || result.status === 403) {
      throw dsToolsError(DS_TOOLS_AUTH, 'DeepSeek 鉴权失败', {
        remediation: '检查环境变量中的 API key 是否有效；不要把 key 写入配置',
        details,
      });
    }
    if (TIMEOUT_STATUS.has(result.status)) {
      throw dsToolsError(DS_TOOLS_TIMEOUT, 'DeepSeek 工具处理超时', {
        remediation: '缩短输入或稍后重试',
        details,
      });
    }
    if (result.status === 429) {
      throw dsToolsError(DS_TOOLS_RATE_LIMIT, 'DeepSeek 工具并发/限流超限', {
        remediation: '降低并发或稍后重试',
        details,
      });
    }
    throw dsToolsError(DS_TOOLS_FAILED, 'DeepSeek 工具调用失败', {
      remediation: '检查请求参数；持续失败请改用其他通道',
      details,
    });
  }

  /**
   * 发送请求并返回二进制响应（TTS 音频）。2xx 返回字节；错误按 JSON 语义映射稳定错误码。
   */
  async requestBinary(request: DeepseekRequestInit): Promise<DeepseekBinaryResponse> {
    this.assertAvailable();
    const apiKey = (this.options.env ?? process.env)[this.options.config.apiKeyEnv] as string;
    const timeoutMs = request.timeoutMs ?? this.options.config.timeoutMs ?? DEFAULT_TOOLS_TIMEOUT_MS;
    const maxRetries = this.options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const sleep = this.options.sleep ?? defaultSleep;
    const retryDelay = this.options.retryDelayMs ?? 500;
    let last: { status: number; text: string; bytes: Uint8Array; contentType: string; timedOut: boolean } | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      last = await this.attempt({ ...request, responseType: 'binary' }, apiKey, timeoutMs);
      if (last.timedOut) {
        throw dsToolsError(DS_TOOLS_TIMEOUT, 'DeepSeek 工具请求超时', {
          remediation: '缩短输入或提高 deepseek_tools.timeout_ms 后重试',
          details: { path: request.path, timeout_ms: timeoutMs },
        });
      }
      if (!RETRYABLE_STATUS.has(last.status) || attempt >= maxRetries) {
        break;
      }
      await sleep(retryDelay * 2 ** attempt);
    }
    const result = last as { status: number; bytes: Uint8Array; contentType: string; timedOut: boolean };
    if (result.status >= 200 && result.status < 300) {
      return { status: result.status, bytes: result.bytes, contentType: result.contentType };
    }
    const details = { path: request.path, status: result.status };
    if (result.status === 401 || result.status === 403) {
      throw dsToolsError(DS_TOOLS_AUTH, 'DeepSeek 鉴权失败', {
        remediation: '检查环境变量中的 API key 是否有效；不要把 key 写入配置',
        details,
      });
    }
    if (TIMEOUT_STATUS.has(result.status)) {
      throw dsToolsError(DS_TOOLS_TIMEOUT, 'DeepSeek 工具处理超时', {
        remediation: '缩短输入或稍后重试',
        details,
      });
    }
    if (result.status === 429) {
      throw dsToolsError(DS_TOOLS_RATE_LIMIT, 'DeepSeek 工具并发/限流超限', {
        remediation: '降低并发或稍后重试',
        details,
      });
    }
    throw dsToolsError(DS_TOOLS_FAILED, 'DeepSeek 工具调用失败', {
      remediation: '检查请求参数；持续失败请改用其他通道',
      details,
    });
  }
}

/** 从 providers 解析后的 deepseek_tools 构造客户端配置（展开 ${ENV} 基址）。 */
export function toolsConfigFromProviders(
  tools: {
    enabled: boolean;
    base_url: string;
    api_key_env: string;
    timeout_ms: number;
  },
  env: NodeJS.ProcessEnv = process.env,
): DeepseekToolsConfig {
  const expanded = /^\$\{[A-Z][A-Z0-9_]*\}$/.test(tools.base_url)
    ? env[tools.base_url.slice(2, -1)] ?? ''
    : tools.base_url;
  return {
    enabled: tools.enabled,
    baseUrl: expanded,
    apiKeyEnv: tools.api_key_env,
    timeoutMs: tools.timeout_ms,
  };
}
