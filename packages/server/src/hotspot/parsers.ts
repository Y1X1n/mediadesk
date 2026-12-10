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

/** 接口常把 id 直接给成 number（如 36氪 itemId），这里统一转字符串。 */
function idText(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(Math.trunc(value));
  }
  return '';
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

export function parseBilibiliSearchHot(json: unknown): HotItem[] {
  const root = record(json);
  const list = arrayOf(root['list']);
  return list
    .map((value, index) => {
      const item = record(value);
      const title = text(item['show_name']) || text(item['keyword']);
      const hot = num(item['heat_score']);
      return {
        title,
        url:
          title.length === 0
            ? null
            : searchUrl('https://search.bilibili.com/all?keyword=', text(item['keyword']) || title),
        summary: '',
        hotScoreText: hot === null ? '' : String(hot),
        hotScoreNum: hot,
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
    .filter((value) => record(value)['is_ad'] !== 1)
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
      const rawUrl = text(target['url']) || text(link['url']);
      // 必须从 target.url 提取 question 数字串，严禁用 Number(target.id)（大整数会丢精度）。
      const question = /https:\/\/api\.zhihu\.com\/questions\/(\d+)/.exec(rawUrl);
      const fallbackId = idText(target['id']);
      const url =
        question?.[1] !== undefined
          ? `https://www.zhihu.com/question/${question[1]}`
          : rawUrl.length > 0
            ? rawUrl
            : fallbackId.length > 0
              ? `https://www.zhihu.com/question/${fallbackId}`
              : null;
      const title = text(target['title']);
      const detail = text(item['detail_text']);
      return {
        title,
        url,
        summary: text(target['excerpt']) || text(target['description']),
        hotScoreText: detail,
        hotScoreNum: parseCompactNumber(detail),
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
  const outer = arrayOf(first['content']);
  // 真实结构：data.cards[0].content[0].content（两层嵌套）；兼容旧单层。
  const nested = outer[0] === undefined ? [] : arrayOf(record(outer[0])['content']);
  const list = nested.length > 0 ? nested : outer;
  return list
    .filter((value) => record(value)['isTop'] !== true)
    .map((value, index) => {
      const item = record(value);
      const title = text(item['word']) || text(item['query']);
      const hot = num(item['hotScore'] ?? item['hot_score']);
      return {
        title,
        url: text(item['url']) || (title.length === 0 ? null : searchUrl('https://www.baidu.com/s?wd=', title)),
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

export function parseToutiaoHot(json: unknown): HotItem[] {
  const root = record(json);
  const list = arrayOf(root['data']);
  return list
    .map((value, index) => {
      const item = record(value);
      const title = text(item['Title']);
      const hot = num(item['HotValue']);
      return {
        title,
        url: text(item['Url']) || null,
        summary: text(item['LabelDesc']) || '',
        hotScoreText: hot === null ? '' : String(hot),
        hotScoreNum: hot,
        rank: index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseKr36Newsflash(json: unknown): HotItem[] {
  const root = record(json);
  const data = record(root['data']);
  const list = arrayOf(data['itemList']);
  return list
    .map((value, index) => {
      const item = record(value);
      const material = record(item['templateMaterial']);
      const title = text(material['widgetTitle']);
      const itemId = idText(material['itemId']) || idText(item['itemId']);
      return {
        title,
        url: itemId.length > 0 ? `https://36kr.com/newsflashes/${itemId}` : null,
        summary: text(material['widgetContent']).slice(0, 140),
        hotScoreText: '',
        hotScoreNum: null,
        rank: index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseThepaperHot(json: unknown): HotItem[] {
  const root = record(json);
  const data = record(root['data']);
  const list = arrayOf(data['hotNews']);
  return list
    .map((value, index) => {
      const item = record(value);
      const title = text(item['name']);
      const contId = idText(item['contId']);
      const hot = num(item['interactionNum'] ?? item['praiseTimes']);
      return {
        title,
        url: contId.length > 0 ? `https://www.thepaper.cn/newsDetail_forward_${contId}` : null,
        summary: text(record(item['nodeInfo'])['name']) || '',
        hotScoreText: hot === null ? '' : String(hot),
        hotScoreNum: hot ?? 0,
        rank: index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

export function parseJuejinHot(json: unknown): HotItem[] {
  const root = record(json);
  const list = arrayOf(root['data']);
  return list
    .map((value, index) => {
      const item = record(value);
      const content = record(item['content']);
      const counter = record(item['content_counter']);
      const author = record(item['author']);
      const title = text(content['title']);
      const contentId = idText(content['content_id']);
      const hot = num(counter['hot_rank'] ?? counter['view']);
      return {
        title,
        url: contentId.length > 0 ? `https://juejin.cn/post/${contentId}` : null,
        summary: text(author['name']) || '',
        hotScoreText: hot === null ? '' : String(hot),
        hotScoreNum: hot,
        rank: index + 1,
      };
    })
    .filter((item) => item.title.length > 0);
}

/** GitHub Trending 公开 HTML（article.Box-row）解析，完全避开 API 10 次/分限流。 */
export function parseGithubTrendingHtml(html: string): HotItem[] {
  const items: HotItem[] = [];
  for (const match of html.matchAll(/<article[^>]*class="[^"]*Box-row[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)) {
    const block = match[1] ?? '';
    const href = /<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"/i.exec(block)?.[1] ?? '';
    const repo = href.replace(/^\//, '').trim();
    if (!/^[^/]+\/[^/]+$/.test(repo)) {
      continue;
    }
    const summaryHtml = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '';
    const summary = summaryHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const starsText =
      /([\d,]+)\s+stars?\s+today/i.exec(block)?.[1] ??
      /([\d,]+)\s+stars?\s+this\s+week/i.exec(block)?.[1] ??
      '';
    const stars = parseCompactNumber(starsText);
    items.push({
      title: repo,
      url: `https://github.com/${repo}`,
      summary,
      hotScoreText: stars === null ? starsText : `${stars} stars today`,
      hotScoreNum: stars,
      rank: items.length + 1,
    });
  }
  return items;
}

/** 兼容旧 v6.0 GitHub API JSON 解析（保留给单测与历史数据）。 */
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

export function parseRssItems(xml: string, fetchedAt: string, limit = 30): HotItem[] {
  return parseFeedXml(xml, fetchedAt)
    .slice(0, limit)
    .map((item, index) => ({
      title: item.title,
      url: item.url,
      summary: item.summary,
      hotScoreText: '',
      hotScoreNum: null,
      rank: index + 1,
    }));
}

export function parseKr36Feed(xml: string, fetchedAt: string): HotItem[] {
  return parseRssItems(xml, fetchedAt);
}
