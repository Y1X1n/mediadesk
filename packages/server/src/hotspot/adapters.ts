import { MediaDeskError } from '../infra/errors.js';
import { safeFetch, safeFetchText } from '../infra/ssrf.js';
import { parseFeedXml } from '../news/rss.js';
import {
  parseBaiduHot,
  parseBaiduHotHtml,
  parseBilibiliPopular,
  parseDouyinHot,
  parseGithubTrending,
  parseHackerNewsItem,
  parseKr36Feed,
  parseWeiboHot,
  parseZhihuHot,
} from './parsers.js';
import type { HotItem } from './types.js';

export interface HotspotAdapterContext {
  now: Date;
  sourceUrl: string | null;
}

export type HotspotAdapter = (context: HotspotAdapterContext) => Promise<HotItem[]>;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function fetchJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const response = await safeFetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', ...headers },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `热点源返回 HTTP ${response.status}：${url}`);
  }
  return response.json();
}

async function fetchText(url: string): Promise<string> {
  const fetched = await safeFetchText(url, { maxBytes: 2_000_000 });
  return fetched.text;
}

function ensureItems(items: HotItem[], source: string): HotItem[] {
  if (items.length === 0) {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      `${source} 未返回可解析条目（接口可能改版）。`,
    );
  }
  return items;
}

export async function fetchDouyinHot(): Promise<HotItem[]> {
  const json = await fetchJson('https://www.douyin.com/aweme/v1/web/hot/search/list/', {
    Referer: 'https://www.douyin.com/',
  });
  return ensureItems(parseDouyinHot(json), '抖音热榜');
}

export async function fetchBilibiliHot(): Promise<HotItem[]> {
  const json = await fetchJson('https://api.bilibili.com/x/web-interface/popular?ps=30&pn=1', {
    Referer: 'https://www.bilibili.com/',
  });
  return ensureItems(parseBilibiliPopular(json), 'B站热门');
}

export async function fetchWeiboHot(): Promise<HotItem[]> {
  const json = await fetchJson('https://weibo.com/ajax/side/hotSearch', {
    Referer: 'https://weibo.com/',
  });
  return ensureItems(parseWeiboHot(json), '微博热搜');
}

export async function fetchZhihuHot(): Promise<HotItem[]> {
  const json = await fetchJson(
    'https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=50&desktop=true',
    { Referer: 'https://www.zhihu.com/hot' },
  );
  return ensureItems(parseZhihuHot(json), '知乎热榜');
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

export async function fetchKr36Flash(): Promise<HotItem[]> {
  const xml = await fetchText('https://36kr.com/feed');
  return ensureItems(parseKr36Feed(xml, new Date().toISOString()), '36氪快讯');
}

export async function fetchGithubTrending(now: Date): Promise<HotItem[]> {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  const json = await fetchJson(
    `https://api.github.com/search/repositories?q=${encodeURIComponent(`created:>${since} stars:>30`)}&sort=stars&order=desc&per_page=20`,
    { Accept: 'application/vnd.github+json' },
  );
  return ensureItems(parseGithubTrending(json), 'GitHub Trending');
}

export async function fetchHackerNews(): Promise<HotItem[]> {
  const ids = await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json');
  if (!Array.isArray(ids)) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'Hacker News 榜单格式无效。');
  }
  const top = ids.slice(0, 15).filter((id): id is number => typeof id === 'number');
  const results = await Promise.allSettled(
    top.map((id, index) =>
      fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).then((json) =>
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
  const items = parseFeedXml(xml, now.toISOString())
    .slice(0, 30)
    .map((item, index) => ({
      title: item.title,
      url: item.url,
      summary: item.summary,
      hotScoreText: '',
      hotScoreNum: null,
      rank: index + 1,
    }));
  return ensureItems(items, '自定义 RSS');
}

export function createDefaultAdapters(): Record<string, HotspotAdapter> {
  return {
    douyin_hot: () => fetchDouyinHot(),
    bilibili_hot: () => fetchBilibiliHot(),
    weibo_hot: () => fetchWeiboHot(),
    zhihu_hot: () => fetchZhihuHot(),
    baidu_hot: () => fetchBaiduHot(),
    kr36_flash: () => fetchKr36Flash(),
    github_trending: ({ now }) => fetchGithubTrending(now),
    hackernews: () => fetchHackerNews(),
    rss: ({ sourceUrl, now }) => fetchCustomRss(sourceUrl, now),
  };
}
