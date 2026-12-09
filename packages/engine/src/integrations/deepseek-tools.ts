import { MediaDeskError } from '../infra/errors.js';
import { logger } from '../infra/logger.js';

export interface DeepseekToolsConfig {
  enabled: boolean;
  baseUrl: string;
}

export interface DeepseekSearchItem {
  title: string;
  url: string;
  snippet: string;
  summary: string;
  siteName: string | null;
  date: string | null;
}

export interface DeepseekToolsOptions {
  getConfig: () => DeepseekToolsConfig;
  getApiKey: () => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_QUERY_CHARS = 128;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function readString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  return typeof value === 'string' ? value : '';
}

/**
 * DeepSeek 专属工具 API 适配器（Search / Fetch 之外的 ASR / OCR / TTS 在后续阶段接入）。
 * 仅使用标准 fetch；绝不能用于替代 pi-ai 的文本对话。
 */
export class DeepseekTools {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(private readonly options: DeepseekToolsOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  config(): DeepseekToolsConfig {
    return this.options.getConfig();
  }

  async isReady(): Promise<boolean> {
    const config = this.options.getConfig();
    if (!config.enabled) {
      return false;
    }
    const key = await this.options.getApiKey();
    return key !== undefined && key.trim().length > 0;
  }

  private async request<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const config = this.options.getConfig();
    if (!config.enabled) {
      throw new MediaDeskError('ERR_UNSUPPORTED', 'DeepSeek 工具能力尚未启用，请先在设置页开启。');
    }
    const key = await this.options.getApiKey();
    if (key === undefined || key.trim().length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        'DeepSeek 工具能力需要复用 DeepSeek 卡片的 API Key，请先在设置页配置。',
      );
    }
    const baseUrl = config.baseUrl.replace(/\/+$/, '');
    const url = `${baseUrl}${path}`;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const timeout = AbortSignal.timeout(this.timeoutMs);
        const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
        const response = await this.fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify(body),
          signal: combined,
        });
        const text = await response.text();
        if (!response.ok) {
          if (RETRYABLE_STATUS.has(response.status) && attempt === 0) {
            await this.sleep(500 * 2 ** attempt);
            continue;
          }
          throw new MediaDeskError(
            response.status === 401 || response.status === 403
              ? 'ERR_PROVIDER_AUTH'
              : 'ERR_PROVIDER_REQUEST',
            `DeepSeek 工具请求失败：HTTP ${response.status}`,
            text.slice(0, 500),
          );
        }
        try {
          return JSON.parse(text) as T;
        } catch {
          throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'DeepSeek 工具返回了非 JSON 响应。');
        }
      } catch (error) {
        lastError = error;
        if (error instanceof MediaDeskError) {
          throw error;
        }
        if (attempt === 0) {
          await this.sleep(500);
          continue;
        }
      }
    }
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      'DeepSeek 工具请求失败，请检查网络或稍后重试。',
      lastError instanceof Error ? lastError.message : undefined,
    );
  }

  async search(query: string, count = 10, signal?: AbortSignal): Promise<DeepseekSearchItem[]> {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '搜索关键词不能为空。');
    }
    if ([...trimmed].length > MAX_QUERY_CHARS) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        `搜索关键词不能超过 ${MAX_QUERY_CHARS} 个字符。`,
      );
    }
    const response = await this.request<{ results?: unknown }>(
      '/v1/tools/search',
      { query: trimmed, count: Math.min(Math.max(count, 1), 50), need_content: false },
      signal,
    );
    const rawResults = response.results;
    if (!Array.isArray(rawResults)) {
      return [];
    }
    const items: DeepseekSearchItem[] = [];
    for (const raw of rawResults) {
      if (typeof raw !== 'object' || raw === null) {
        continue;
      }
      const record = raw as Record<string, unknown>;
      const title = readString(record, 'title').trim();
      const url = readString(record, 'url').trim();
      if (title.length === 0 || !/^https?:\/\//.test(url)) {
        continue;
      }
      items.push({
        title,
        url,
        snippet: readString(record, 'snippet').slice(0, 500),
        summary: readString(record, 'summary').slice(0, 1000),
        siteName: readString(record, 'site_name') || null,
        date: readString(record, 'date') || null,
      });
    }
    logger.info('DeepSeek 搜索完成', { query: trimmed, count: items.length });
    return items;
  }
}

/** 从 HTML 提取可读正文（供 URL 入库使用，调用方必须先做 SSRF 校验）。 */
export function extractHtmlContent(html: string): {
  title: string;
  content: string;
} {
  const titleMatch =
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = decodeEntities(titleMatch?.[1] ?? '')
    .trim()
    .slice(0, 160);
  let body = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<[^>]+>/g, '\n');
  body = decodeEntities(body)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');
  return { title, content: body.slice(0, 8000) };
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number(dec)));
}
