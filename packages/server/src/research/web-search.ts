import { MediaDeskError } from '../infra/errors.js';
import { assertSafeUrl, safeFetchText } from '../infra/ssrf.js';
import { logger } from '../infra/logger.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import type { DeepseekSearchItem, DeepseekTools } from '../integrations/deepseek-tools.js';
import { extractReadableContent } from './readability.js';
import { fetchPageWithChromium, type FetchedPage } from './fetch-page.js';

export type SearchBackend = 'searxng' | 'chromium' | 'deepseek';
export type ChromiumSearchEngine = 'bing' | 'baidu' | 'sogou_wechat' | 'duckduckgo';

export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
  rank: number;
}

export interface SearchAttempt {
  backend: string;
  ok: boolean;
  count: number;
  message: string;
}

export interface SearchResponse {
  query: string;
  backend: SearchBackend;
  items: SearchResultItem[];
  attempts: SearchAttempt[];
}

export interface ResearchConfig {
  searxngBaseUrl: string;
  order: SearchBackend[];
  chromiumEngine: ChromiumSearchEngine;
}

/** v6.1：默认自研 Chromium 优先，SearXNG 仅作可选自托管备选。 */
export const DEFAULT_RESEARCH_CONFIG: ResearchConfig = {
  searxngBaseUrl: '',
  order: ['chromium', 'searxng'],
  chromiumEngine: 'bing',
};

const SEARCH_URLS: Record<ChromiumSearchEngine, (query: string) => string> = {
  bing: (query) => `https://cn.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-CN`,
  baidu: (query) => `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`,
  sogou_wechat: (query) =>
    `https://weixin.sogou.com/weixin?type=2&query=${encodeURIComponent(query)}`,
  duckduckgo: (query) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
};

const RESULT_SELECTORS: Record<ChromiumSearchEngine, { container: string }> = {
  bing: { container: 'li.b_algo' },
  baidu: { container: '.result, .c-container' },
  sogou_wechat: { container: '.news-list li' },
  duckduckgo: { container: '.result' },
};

/** 首选引擎 0 条或被风控时自动顺延的备选顺序。 */
const ENGINE_FALLBACK_ORDER: Record<ChromiumSearchEngine, ChromiumSearchEngine[]> = {
  bing: ['bing', 'baidu', 'sogou_wechat'],
  baidu: ['baidu', 'bing', 'sogou_wechat'],
  sogou_wechat: ['sogou_wechat', 'bing', 'baidu'],
  duckduckgo: ['duckduckgo', 'bing', 'baidu'],
};

function clampCount(count: number): number {
  return Math.min(20, Math.max(1, Math.round(count)));
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

export async function searchSearxng(
  baseUrl: string,
  query: string,
  count: number,
  fetchImpl: typeof fetch = fetch,
): Promise<SearchResultItem[]> {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (base.length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '未配置 SearXNG baseUrl。');
  }
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `SearXNG baseUrl 无效：${base}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'SearXNG 仅支持 http/https。');
  }
  if (!isLoopbackHost(parsed.hostname.toLowerCase())) {
    await assertSafeUrl(parsed.toString());
  }
  const target = new URL('/search', parsed);
  target.searchParams.set('q', query);
  target.searchParams.set('format', 'json');
  target.searchParams.set('language', 'zh-CN');
  const response = await fetchImpl(target, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      `SearXNG 返回 HTTP ${response.status}；请确认已开启 format=json。`,
    );
  }
  const payload: unknown = await response.json();
  const results =
    typeof payload === 'object' &&
    payload !== null &&
    Array.isArray((payload as { results?: unknown }).results)
      ? (payload as { results: unknown[] }).results
      : [];
  return results
    .slice(0, clampCount(count))
    .map((item, index) => {
      const record =
        typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
      return {
        title: typeof record['title'] === 'string' ? record['title'] : '未命名结果',
        url: typeof record['url'] === 'string' ? record['url'] : '',
        snippet: typeof record['content'] === 'string' ? record['content'] : '',
        source:
          typeof record['engine'] === 'string' ? record['engine'] : parsed.hostname || 'searxng',
        rank: index + 1,
      };
    })
    .filter((item) => item.url.length > 0);
}

async function searchOneEngine(
  cdp: ChromiumCdpDriver,
  engine: ChromiumSearchEngine,
  query: string,
  count: number,
): Promise<SearchResultItem[]> {
  const url = SEARCH_URLS[engine](query);
  await assertSafeUrl(url);
  const selector = RESULT_SELECTORS[engine].container;
  return cdp.withTab(
    url,
    async (tab) => {
      await cdp.detectHumanGate(tab, 'search');
      // 等结果列表节点真实出现（最多 8s），不再硬等 800ms。
      await tab.waitForValue<number>(
        `document.querySelectorAll(${JSON.stringify(selector)}).length`,
        { timeoutMs: 8000, intervalMs: 400, accept: (value) => typeof value === 'number' && value > 0 },
      );
      const raw = await tab.evaluate<
        Array<{ title: string; url: string; snippet: string; source: string }>
      >(`(() => {
        const container = ${JSON.stringify(selector)};
        const engine = ${JSON.stringify(engine)};
        const textOf = (el) => (el && (el.innerText || el.textContent)) ? (el.innerText || el.textContent).trim() : '';
        const pick = (root, selectors) => {
          for (const selector of selectors) {
            const el = root.querySelector(selector);
            if (el) { const text = textOf(el); if (text) return text; }
          }
          return '';
        };
        const anchorSelectors = engine === 'bing'
          ? ['h2 a', 'a']
          : engine === 'baidu'
            ? ['h3 a', 'a[href^="http"]']
            : engine === 'duckduckgo'
              ? ['.result__a', 'a.result__a']
              : ['h3 a', 'a'];
        const snippetSelectors = engine === 'bing'
          ? ['.b_caption p', '.b_snippet', 'p']
          : engine === 'baidu'
            ? ['.c-abstract', '[class*="content-right"]', 'p']
            : engine === 'duckduckgo'
              ? ['.result__snippet', '.result__body']
              : ['.txt-info', '.news-txt', 'p'];
        const results = [];
        for (const node of Array.from(document.querySelectorAll(container))) {
          const anchor = anchorSelectors.map((selector) => node.querySelector(selector)).find(Boolean);
          if (!anchor) continue;
          const title = textOf(anchor) || anchor.getAttribute('aria-label') || '';
          const href = anchor.href || '';
          if (!title || !href || !/^https?:/.test(href)) continue;
          if (engine === 'baidu' && /baidu\\.com\\/link\\?url=/.test(href)) continue;
          results.push({ title, url: href, snippet: pick(node, snippetSelectors), source: engine });
          if (results.length >= 20) break;
        }
        return results;
      })()`);
      return raw.slice(0, clampCount(count)).map((item, index) => ({
        ...item,
        rank: index + 1,
      }));
    },
    { rateLimitKey: `search:${engine}`, initialWaitMs: 400, timeoutMs: 35_000 },
  );
}

/**
 * Chromium 搜索：首选引擎失败/0 条时自动顺延备选引擎（bing → baidu → 搜狗微信）。
 */
export async function searchChromium(
  cdp: ChromiumCdpDriver,
  engine: ChromiumSearchEngine,
  query: string,
  count: number,
): Promise<SearchResultItem[]> {
  const order = ENGINE_FALLBACK_ORDER[engine] ?? [engine];
  const errors: string[] = [];
  for (const candidate of order) {
    try {
      const items = await searchOneEngine(cdp, candidate, query, count);
      if (items.length > 0) {
        return items;
      }
      errors.push(`${candidate}: 返回 0 条`);
    } catch (error) {
      if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${candidate}: ${message}`);
      logger.info('Chromium 搜索引擎失败，切换下一个', { engine: candidate, message });
    }
  }
  throw new MediaDeskError(
    'ERR_PROVIDER_REQUEST',
    '所有 Chromium 搜索页均未返回结果。',
    errors.join('；'),
  );
}

function mapDeepseek(items: DeepseekSearchItem[]): SearchResultItem[] {
  return items.map((item, index) => ({
    title: item.title,
    url: item.url,
    snippet: item.snippet || item.summary,
    source: item.siteName ?? 'deepseek',
    rank: index + 1,
  }));
}

export interface ResearchDeps {
  cdp: () => ChromiumCdpDriver;
  deepseek: DeepseekTools;
  getConfig: () => ResearchConfig;
  fetchImpl?: typeof fetch;
}

export class ResearchService {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: ResearchDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  config(): ResearchConfig {
    return this.deps.getConfig();
  }

  fetchPage(url: string): Promise<FetchedPage> {
    return fetchPageWithChromium(this.deps.cdp(), url);
  }

  async search(input: {
    query: string;
    count?: number;
    backend?: SearchBackend;
  }): Promise<SearchResponse> {
    const query = input.query.trim();
    if (query.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '搜索关键词不能为空。');
    }
    const count = clampCount(input.count ?? 10);
    const config = this.deps.getConfig();
    const order =
      input.backend === undefined
        ? config.order
        : [input.backend].filter((item): item is SearchBackend => item !== undefined);
    const attempts: SearchAttempt[] = [];
    for (const backend of order) {
      try {
        let items: SearchResultItem[] = [];
        if (backend === 'searxng') {
          if (config.searxngBaseUrl.trim().length === 0) {
            attempts.push({ backend, ok: false, count: 0, message: '未配置 SearXNG' });
            continue;
          }
          items = await searchSearxng(config.searxngBaseUrl, query, count, this.fetchImpl);
        } else if (backend === 'chromium') {
          items = await searchChromium(this.deps.cdp(), config.chromiumEngine, query, count);
        } else {
          const found = await this.deps.deepseek.search(query, count);
          items = mapDeepseek(found);
        }
        attempts.push({
          backend,
          ok: true,
          count: items.length,
          message: `${items.length} 条结果`,
        });
        if (items.length > 0) {
          return { query, backend, items, attempts };
        }
      } catch (error) {
        if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
          throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        attempts.push({ backend, ok: false, count: 0, message });
        logger.info('搜索后端失败，尝试下一个', { backend, message });
      }
    }
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      '所有搜索后端均未返回结果。',
      attempts.map((attempt) => `${attempt.backend}: ${attempt.message}`).join('；'),
    );
  }
}

export { extractReadableContent, safeFetchText };
