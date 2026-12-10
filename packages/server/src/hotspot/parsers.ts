import { parseFeedXml } from '../news/rss.js';
import { parseCompactNumber } from '../benchmark/parse.js';
import type { HotItem } from './types.js';

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value);
  }
  return parseCompactNumber(value);
}

function searchUrl(base: string, keyword: string): string {
  return `${base}${encodeURIComponent(keyword)}`;
}

export function parseDouyinHot(json: unknown): HotItem[] {
  const root = record(json);
  const data = record(root['data']);
  const list = arrayOf(data['word_list'] ?? data['hot_list'] ?? root['word_list']);
  return list
    .map((value, index) => {
      const item = record(value);
      const title = text(item['word']);
      const hot = num(item['hot_value'] ?? item['hot_score']);
      return {
        title,
        url: title.length === 0 ? null : searchUrl('https://www.douyin.com/search/', title),
        summary: text(item['sentence_tag']) || text(item['word_cover']) || '',
        hotScoreText: hot === null ? '' : String(hot),
        hotScoreNum: hot,
        rank: num(item['position']) ?? index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseBilibiliPopular(json: unknown): HotItem[] {
  const root = record(json);
  const data = record(root['data']);
  const list = arrayOf(data['list']);
  return list
    .map((value, index) => {
      const item = record(value);
      const stat = record(item['stat']);
      const owner = record(item['owner']);
      const title = text(item['title']);
      const bvid = text(item['bvid']);
      const link =
        text(item['short_link_v2']) ||
        (bvid.length > 0 ? `https://www.bilibili.com/video/${bvid}` : '');
      const views = num(stat['view']);
      return {
        title,
        url: link.length > 0 ? link : null,
        summary:
          text(item['desc']) ||
          (text(owner['name']).length > 0 ? `UP：${text(owner['name'])}` : ''),
        hotScoreText: views === null ? '' : `${views} 播放`,
        hotScoreNum: views,
        rank: index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseWeiboHot(json: unknown): HotItem[] {
  const root = record(json);
  const data = record(root['data']);
  const list = arrayOf(data['realtime']);
  return list
    .map((value, index) => {
      const item = record(value);
      const title = text(item['word']) || text(item['note']);
      const hot = num(item['num']);
      const rank = num(item['rank']) ?? index + 1;
      return {
        title,
        url:
          title.length === 0
            ? null
            : `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${title}#`)}`,
        summary: text(item['note']) || text(item['word_scheme']),
        hotScoreText: hot === null ? '' : String(hot),
        hotScoreNum: hot,
        rank,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseZhihuHot(json: unknown): HotItem[] {
  const root = record(json);
  const list = arrayOf(root['data']);
  return list
    .map((value, index) => {
      const item = record(value);
      const target = record(item['target']);
      const link = record(target['link']);
      const title = text(target['title']);
      const detail = text(item['detail_text']);
      const hot = parseCompactNumber(detail);
      return {
        title,
        url: text(link['url']) || null,
        summary: text(target['excerpt']) || text(target['description']),
        hotScoreText: detail,
        hotScoreNum: hot,
        rank: index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseBaiduHot(json: unknown): HotItem[] {
  const root = record(json);
  const data = record(root['data']);
  const cards = arrayOf(data['cards']);
  const first = record(cards[0]);
  const content = arrayOf(first['content']);
  return content
    .map((value, index) => {
      const item = record(value);
      const title = text(item['word']) || text(item['query']);
      const hot = num(item['hotScore'] ?? item['hot_score']);
      return {
        title,
        url: title.length === 0 ? null : searchUrl('https://www.baidu.com/s?wd=', title),
        summary: text(item['desc']) || '',
        hotScoreText: hot === null ? '' : String(hot),
        hotScoreNum: hot,
        rank: num(item['index']) ?? index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseBaiduHotHtml(html: string): HotItem[] {
  const results: HotItem[] = [];
  const pattern = /<div[^>]+class="[^"]*c-single-text-ellipsis[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  for (const match of html.matchAll(pattern)) {
    const title = text((match[1] ?? '').replace(/<[^>]+>/g, ''));
    if (title.length === 0) {
      continue;
    }
    results.push({
      title,
      url: searchUrl('https://www.baidu.com/s?wd=', title),
      summary: '',
      hotScoreText: '',
      hotScoreNum: null,
      rank: results.length + 1,
    });
  }
  return results;
}

export function parseKr36Feed(xml: string, fetchedAt: string): HotItem[] {
  return parseFeedXml(xml, fetchedAt)
    .slice(0, 30)
    .map((item, index) => ({
      title: item.title,
      url: item.url,
      summary: item.summary,
      hotScoreText: '',
      hotScoreNum: null,
      rank: index + 1,
    }));
}

export function parseGithubTrending(json: unknown): HotItem[] {
  const root = record(json);
  const list = arrayOf(root['items']);
  return list
    .map((value, index) => {
      const item = record(value);
      const fullName = text(item['full_name']);
      const stars = num(item['stargazers_count']);
      const forks = num(item['forks_count']);
      return {
        title: fullName,
        url: text(item['html_url']) || null,
        summary: text(item['description']) || `语言：${text(item['language']) || '未知'}`,
        hotScoreText:
          stars === null ? '' : `${stars} stars${forks === null ? '' : ` · ${forks} forks`}`,
        hotScoreNum: stars,
        rank: index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseHackerNewsItem(json: unknown, rank: number): HotItem | null {
  const item = record(json);
  const title = text(item['title']);
  if (title.length === 0) {
    return null;
  }
  const score = num(item['score']);
  const id = num(item['id']);
  const external = text(item['url']);
  return {
    title,
    url:
      external.length > 0
        ? external
        : id === null
          ? null
          : `https://news.ycombinator.com/item?id=${id}`,
    summary: text(item['text']).slice(0, 300),
    hotScoreText: score === null ? '' : `${score} points`,
    hotScoreNum: score,
    rank,
  };
}
