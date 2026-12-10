import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { MediaDeskError } from '../infra/errors.js';
import { safeFetch } from '../infra/ssrf.js';
import {
  parseBaiduHot,
  parseBaiduHotHtml,
  parseBilibiliPopular,
  parseBilibiliSearchHot,
  parseDouyinHot,
  parseGithubTrendingHtml,
  parseHackerNewsItem,
  parseJuejinHot,
  parseKr36Newsflash,
  parseRssItems,
  parseThepaperHot,
  parseToutiaoHot,
  parseWeiboHot,
  parseZhihuHot,
} from './parsers.js';
import type { HotItem } from './types.js';

export interface HotspotAdapterContext {
  now: Date;
  sourceUrl: string | null;
  /** 仅当专用 Chromium 已运行时注入，用于系统代理/SPA 兜底。 */
  cdp?: ChromiumCdpDriver | null;
}

export type HotspotAdapter = (context: HotspotAdapterContext) => Promise<HotItem[]>;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function fetchJson(
  url: string,
  headers: Record<string, string> = {},
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<unknown> {
  const response = await safeFetch(url, {
    ...init,
    headers: {
      'User-Agent': UA,
      Accept: 'application/json, text/plain, */*',
      ...headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `热点源返回 HTTP ${response.status}：${url}`);
  }
  return response.json();
}

async function fetchText(url: string, timeoutMs = 8000): Promise<string> {
  const response = await safeFetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `热点源返回 HTTP ${response.status}：${url}`);
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > 3_000_000) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `热点源响应超过大小限制：${url}`);
  }
  return text;
}

function ensureItems(items: HotItem[], source: string): HotItem[] {
  if (items.length === 0) {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      `${source} 返回 0 条数据，可能接口结构已变更。`,
    );
  }
  return items;
}

export async function fetchDouyinHot(): Promise<HotItem[]> {
  try {
    const json = await fetchJson('https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/', {
      Referer: 'https://www.douyin.com/',
    });
    return ensureItems(parseDouyinHot(json), '抖音热榜');
  } catch {
    const backup = await fetchJson('https://aweme.snssdk.com/aweme/v1/hot/search/list/', {
      Referer: 'https://www.douyin.com/',
    });
    return ensureItems(parseDouyinHot(backup), '抖音热榜（备用接口）');
  }
}

export async function fetchBilibiliHot(): Promise<HotItem[]> {
  const json = await fetchJson('https://api.bilibili.com/x/web-interface/popular?ps=30&pn=1', {
    Referer: 'https://www.bilibili.com/',
  });
  return ensureItems(parseBilibiliPopular(json), 'B站热门');
}

export async function fetchBilibiliSearchHot(): Promise<HotItem[]> {
  const json = await fetchJson('https://s.search.bilibili.com/main/hotword', {
    Referer: 'https://www.bilibili.com/',
  });
  return ensureItems(parseBilibiliSearchHot(json), 'B站热搜');
}

export async function fetchWeiboHot(cdp?: ChromiumCdpDriver | null): Promise<HotItem[]> {
  try {
    const json = await fetchJson('https://weibo.com/ajax/side/hotSearch', {
      Referer: 'https://weibo.com/',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json, text/plain, */*',
    });
    return ensureItems(parseWeiboHot(json), '微博热搜');
  } catch (error) {
    if (cdp !== undefined && cdp !== null) {
      const items = await cdp.withTab(
        'https://s.weibo.com/top/summary',
        async (tab) => {
          await tab.waitForValue<number>(`document.querySelectorAll('td.td-02 a').length`, {
            timeoutMs: 8000,
            intervalMs: 800,
            accept: (value) => typeof value === 'number' && value > 0,
          });
          return tab.evaluate<HotItem[]>(
            `(() => Array.from(document.querySelectorAll('td.td-02 a')).slice(0, 50).map((a, index) => ({
              title: (a.innerText || a.textContent || '').trim(),
              url: a.href || null,
              summary: '',
              hotScoreText: '',
              hotScoreNum: null,
              rank: index + 1
            })).filter((item) => item.title.length > 0))()`,
          );
        },
        { rateLimitKey: 'hotspot:weibo', initialWaitMs: 1000, timeoutMs: 30_000, skipHumanGate: true, background: true },
      );
      return ensureItems(items, '微博热搜（CDP 兜底）');
    }
    throw error;
  }
}

export async function fetchZhihuHot(cdp?: ChromiumCdpDriver | null): Promise<HotItem[]> {
  try {
    const json = await fetchJson('https://api.zhihu.com/topstory/hot-list?limit=50', {
      Referer: 'https://www.zhihu.com/hot',
    });
    return ensureItems(parseZhihuHot(json), '知乎热榜');
  } catch (error) {
    if (cdp !== undefined && cdp !== null) {
      const items = await cdp.withTab(
        'https://www.zhihu.com/hot',
        async (tab) => {
          await tab.waitForValue<number>(`document.querySelectorAll('.HotItem').length`, {
            timeoutMs: 8000,
            intervalMs: 800,
            accept: (value) => typeof value === 'number' && value > 0,
          });
          return tab.evaluate<HotItem[]>(
            `(() => Array.from(document.querySelectorAll('.HotItem')).slice(0, 50).map((node, index) => {
              const anchor = node.querySelector('.HotItem-content a') || node.querySelector('a');
              const title = anchor ? (anchor.innerText || anchor.textContent || '').trim() : '';
              const detail = (node.innerText || '').match(/[\\d.]+\\s*万?热度/);
              return {
                title,
                url: anchor ? anchor.href : null,
                summary: '',
                hotScoreText: detail ? detail[0] : '',
                hotScoreNum: null,
                rank: index + 1
              };
            }).filter((item) => item.title.length > 0))()`,
          );
        },
        { rateLimitKey: 'hotspot:zhihu', initialWaitMs: 1200, timeoutMs: 30_000, skipHumanGate: true, background: true },
      );
      return ensureItems(items, '知乎热榜（CDP 兜底）');
    }
    throw error;
  }
}

export async function fetchBaiduHot(): Promise<HotItem[]> {
  try {
    const json = await fetchJson('https://top.baidu.com/api/board?platform=wise&tab=realtime', {
      Referer: 'https://top.baidu.com/board?tab=realtime',
    });
    const parsed = parseBaiduHot(json);
    if (parsed.length > 0) {
      return parsed;
    }
  } catch (error) {
    if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
      throw error;
    }
    // 官方 JSON 不可用时尝试公开榜页 HTML，仍失败则如实抛出。
  }
  const html = await fetchText('https://top.baidu.com/board?tab=realtime');
  return ensureItems(parseBaiduHotHtml(html), '百度热搜');
}

export async function fetchToutiaoHot(): Promise<HotItem[]> {
  const json = await fetchJson('https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc', {
    Referer: 'https://www.toutiao.com/',
  });
  return ensureItems(parseToutiaoHot(json), '今日头条热榜');
}

export async function fetchKr36Flash(): Promise<HotItem[]> {
  const json = await fetchJson(
    'https://gateway.36kr.com/api/mis/nav/newsflash/flow',
    { 'Content-Type': 'application/json' },
    {
      method: 'POST',
      body: JSON.stringify({
        partner_id: 'web',
        timestamp: Date.now(),
        param: { pageSize: 30, pageEvent: 0, siteId: 1, platformId: 2 },
      }),
    },
  );
  return ensureItems(parseKr36Newsflash(json), '36氪快讯');
}

export async function fetchThepaperHot(): Promise<HotItem[]> {
  const json = await fetchJson('https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar', {
    Referer: 'https://www.thepaper.cn/',
  });
  return ensureItems(parseThepaperHot(json), '澎湃热榜');
}

export async function fetchJuejinHot(): Promise<HotItem[]> {
  const json = await fetchJson(
    'https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot',
    { Referer: 'https://juejin.cn/' },
  );
  return ensureItems(parseJuejinHot(json), '掘金热榜');
}

export async function fetchIthomeRss(now: Date): Promise<HotItem[]> {
  const xml = await fetchText('https://www.ithome.com/rss/');
  return ensureItems(parseRssItems(xml, now.toISOString(), 30), 'IT之家资讯');
}

export async function fetchSspaiRss(now: Date): Promise<HotItem[]> {
  const xml = await fetchText('https://sspai.com/feed');
  return ensureItems(parseRssItems(xml, now.toISOString(), 30), '少数派');
}

export async function fetchGithubTrending(
  now: Date,
  cdp?: ChromiumCdpDriver | null,
): Promise<HotItem[]> {
  void now;
  const direct = await (async (): Promise<{ items: HotItem[]; error: null } | { items: null; error: string }> => {
    try {
      const html = await fetchText('https://github.com/trending?since=daily');
      const parsed = parseGithubTrendingHtml(html);
      if (parsed.length > 0) {
        return { items: parsed, error: null };
      }
      return { items: null, error: 'HTML 未解析到 article.Box-row' };
    } catch (error) {
      // 直连可能受 hosts/系统代理影响，走 CDP 兜底。
      return { items: null, error: error instanceof Error ? error.message : String(error) };
    }
  })();
  if (direct.items !== null) {
    return direct.items;
  }
  if (cdp !== undefined && cdp !== null) {
    const items = await cdp.withTab(
      'https://github.com/trending?since=daily',
      async (tab) => {
        await tab.waitForValue<number>(`document.querySelectorAll('article.Box-row').length`, {
          timeoutMs: 10_000,
          intervalMs: 800,
          accept: (value) => typeof value === 'number' && value > 0,
        });
        return tab.evaluate<HotItem[]>(
          `(() => Array.from(document.querySelectorAll('article.Box-row')).slice(0, 25).map((node, index) => {
            const anchor = node.querySelector('h2 a');
            if (!anchor) return null;
            const title = (anchor.getAttribute('href') || '').replace(/^\\//, '');
            const desc = node.querySelector('p');
            const stars = (node.innerText || '').match(/([\\d,]+)\\s+stars?\\s+today/i);
            return {
              title,
              url: 'https://github.com/' + title,
              summary: desc ? (desc.innerText || desc.textContent || '').trim() : '',
              hotScoreText: stars ? stars[0] : '',
              hotScoreNum: stars ? Number(stars[1].replace(/,/g, '')) : null,
              rank: index + 1
            };
          }).filter((item) => item && item.title.includes('/')))()`,
        );
      },
      { rateLimitKey: 'hotspot:github', initialWaitMs: 1000, timeoutMs: 40_000, skipHumanGate: true, background: true },
    );
    return ensureItems(items, 'GitHub Trending（CDP 兜底）');
  }
  throw new MediaDeskError(
    'ERR_PROVIDER_REQUEST',
    `GitHub Trending 直连失败（${direct.error}），且专用 Chromium 未运行，无法代理兜底。`,
  );
}

export async function fetchHackerNews(): Promise<HotItem[]> {
  const ids = await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json', {}, {}, 10_000);
  if (!Array.isArray(ids)) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'Hacker News 榜单格式无效。');
  }
  const top = ids.slice(0, 15).filter((id): id is number => typeof id === 'number');
  const results = await Promise.allSettled(
    top.map((id, index) =>
      fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {}, {}, 10_000).then((json) =>
        parseHackerNewsItem(json, index + 1),
      ),
    ),
  );
  const items = results
    .map((result) => (result.status === 'fulfilled' ? result.value : null))
    .filter((item): item is HotItem => item !== null);
  return ensureItems(items, 'Hacker News');
}

export async function fetchCustomRss(sourceUrl: string | null, now: Date): Promise<HotItem[]> {
  if (sourceUrl === null || sourceUrl.trim().length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '自定义 RSS 源缺少 URL。');
  }
  const xml = await fetchText(sourceUrl);
  return ensureItems(parseRssItems(xml, now.toISOString(), 30), '自定义 RSS');
}

export function createDefaultAdapters(): Record<string, HotspotAdapter> {
  return {
    zhihu_hot: ({ cdp }) => fetchZhihuHot(cdp),
    douyin_hot: () => fetchDouyinHot(),
    bilibili_hot: () => fetchBilibiliHot(),
    bilibili_search: () => fetchBilibiliSearchHot(),
    weibo_hot: ({ cdp }) => fetchWeiboHot(cdp),
    baidu_hot: () => fetchBaiduHot(),
    toutiao_hot: () => fetchToutiaoHot(),
    kr36_flash: () => fetchKr36Flash(),
    thepaper_hot: () => fetchThepaperHot(),
    juejin_hot: () => fetchJuejinHot(),
    ithome_rss: ({ now }) => fetchIthomeRss(now),
    sspai_rss: ({ now }) => fetchSspaiRss(now),
    github_trending: ({ now, cdp }) => fetchGithubTrending(now, cdp),
    hackernews: () => fetchHackerNews(),
    rss: ({ sourceUrl, now }) => fetchCustomRss(sourceUrl, now),
  };
}
