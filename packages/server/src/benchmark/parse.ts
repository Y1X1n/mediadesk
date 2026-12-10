import { parseIsoDuration } from '../resolver/share.js';
import type {
  BilibiliSpaceRawProfile,
  CollectedProfile,
  CollectedWork,
  DouyinRawProfile,
  XhsRawProfile,
} from './types.js';

const MULTIPLIERS: Record<string, number> = {
  万: 10_000,
  w: 10_000,
  W: 10_000,
  亿: 100_000_000,
  千: 1_000,
  k: 1_000,
  K: 1_000,
};

/** 把「1.2万」「3.4w」「10万+」「1,234」稳定解析为整数；无法解析返回 null。 */
export function parseCompactNumber(input: unknown): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? Math.round(input) : null;
  }
  if (typeof input !== 'string') {
    return null;
  }
  const text = input.trim().replace(/,/g, '').replace(/\s+/g, '');
  if (text.length === 0 || /^[—\-–]+$/.test(text)) {
    return null;
  }
  const match = /([\d.]+)\s*([万亿wW千kK]?)/.exec(text);
  if (match === null) {
    return null;
  }
  const value = Number(match[1]);
  if (!Number.isFinite(value)) {
    return null;
  }
  const unit = match[2] ?? '';
  const multiplier = MULTIPLIERS[unit] ?? 1;
  return Math.round(value * multiplier);
}

function iso(date: Date): string | null {
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** 把「3天前」「昨天」「2025-01-08」「1月8日」解析为 ISO；不臆造无法判断的年份。 */
export function parseRelativeDate(input: string, now = Date.now()): string | null {
  const text = input.trim();
  if (text.length === 0) {
    return null;
  }
  if (/刚刚/.test(text)) {
    return iso(new Date(now));
  }
  const relative = /(\d+)\s*(分钟|小时|天|周|个月)前/.exec(text);
  if (relative !== null) {
    const amount = Number(relative[1]);
    const unit = relative[2];
    const ms =
      unit === '分钟'
        ? amount * 60_000
        : unit === '小时'
          ? amount * 3_600_000
          : unit === '天'
            ? amount * 86_400_000
            : unit === '周'
              ? amount * 7 * 86_400_000
              : amount * 30 * 86_400_000;
    return iso(new Date(now - ms));
  }
  if (/^昨天/.test(text)) {
    return iso(new Date(now - 86_400_000));
  }
  if (/^前天/.test(text)) {
    return iso(new Date(now - 2 * 86_400_000));
  }
  const full = /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/.exec(text);
  if (full !== null) {
    return iso(new Date(Date.UTC(Number(full[1]), Number(full[2]) - 1, Number(full[3]))));
  }
  const monthDay = /(\d{1,2})月(\d{1,2})日/.exec(text);
  if (monthDay !== null) {
    const current = new Date(now);
    return iso(
      new Date(Date.UTC(current.getUTCFullYear(), Number(monthDay[1]) - 1, Number(monthDay[2]))),
    );
  }
  return null;
}

export function parseDurationLabel(input: string): number | null {
  const text = input.trim();
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (clock !== null) {
    const first = Number(clock[1]);
    const second = Number(clock[2]);
    const third = clock[3] === undefined ? null : Number(clock[3]);
    return third === null ? first * 60 + second : first * 3600 + second * 60 + third;
  }
  const chinese = /(\d+)\s*分(?:钟)?\s*(?:(\d+)\s*秒)?/.exec(text);
  if (chinese !== null) {
    return Number(chinese[1]) * 60 + (chinese[2] === undefined ? 0 : Number(chinese[2]));
  }
  return null;
}

function labelNumber(text: string, label: string): number | null {
  const before = new RegExp(`${label}[:：]?\\s*([\\d.,]+\\s*[万亿wW千kK]?)`).exec(text);
  if (before !== null && before[1] !== undefined) {
    return parseCompactNumber(before[1]);
  }
  const after = new RegExp(`([\\d.,]+\\s*[万亿wW千kK]?)\\s*${label}`).exec(text);
  return after === null || after[1] === undefined ? null : parseCompactNumber(after[1]);
}

function uidFromUrl(url: string, pattern: RegExp): string | null {
  const match = pattern.exec(url);
  return match?.[1] ?? null;
}

export function parseDouyinRaw(raw: DouyinRawProfile): {
  profile: CollectedProfile;
  works: CollectedWork[];
} {
  const uid = uidFromUrl(raw.pageUrl, /\/user\/([^/?#]+)/);
  return {
    profile: {
      platform: 'douyin',
      uid,
      name: raw.nickname.trim(),
      profileUrl: raw.pageUrl,
      avatarUrl: raw.avatarUrl,
      bio: raw.bio.trim(),
      ipLocation: /IP属地[:：]\s*([^\s]+)/.exec(raw.statsText)?.[1] ?? null,
      followers: raw.renderFollowers ?? labelNumber(raw.statsText, '粉丝'),
      totalLikes: raw.renderLikes ?? labelNumber(raw.statsText, '获赞'),
      totalWorks: null,
    },
    works: raw.works.slice(0, 30).map((work) => ({
      platformItemId: uidFromUrl(work.url, /\/video\/(\d+)/),
      title: work.title.trim(),
      url: work.url,
      coverUrl: work.coverUrl,
      publishedAt: parseRelativeDate(work.publishedText),
      durationSec: null,
      views: null,
      likes: parseCompactNumber(work.likesText),
      collects: null,
      shares: null,
      comments: null,
    })),
  };
}

export function parseXhsRaw(raw: XhsRawProfile): {
  profile: CollectedProfile;
  works: CollectedWork[];
} {
  const uid = uidFromUrl(raw.pageUrl, /\/user\/profile\/([^/?#]+)/);
  return {
    profile: {
      platform: 'xiaohongshu',
      uid,
      name: raw.nickname.trim(),
      profileUrl: raw.pageUrl,
      avatarUrl: raw.avatarUrl,
      bio: raw.bio.trim(),
      ipLocation: /IP属地[:：]\s*([^\s]+)/.exec(raw.statsText)?.[1] ?? null,
      followers: raw.stateFans ?? labelNumber(raw.statsText, '粉丝'),
      totalLikes:
        raw.stateLiked ??
        labelNumber(raw.statsText, '获赞与收藏') ??
        labelNumber(raw.statsText, '获赞'),
      totalWorks: null,
    },
    works: raw.works.slice(0, 30).map((work) => ({
      platformItemId:
        uidFromUrl(work.url, /\/explore\/([^/?#]+)/) ??
        uidFromUrl(work.url, /\/discovery\/item\/([^/?#]+)/),
      title: work.title.trim(),
      url: work.url,
      coverUrl: work.coverUrl,
      publishedAt: parseRelativeDate(work.publishedText),
      durationSec: null,
      views: null,
      likes: parseCompactNumber(work.likesText),
      collects: null,
      shares: null,
      comments: null,
    })),
  };
}

export function parseBilibiliSpaceRaw(raw: BilibiliSpaceRawProfile): {
  profile: CollectedProfile;
  works: CollectedWork[];
} {
  const uid = uidFromUrl(raw.pageUrl, /space\.bilibili\.com\/(\d+)/);
  return {
    profile: {
      platform: 'bilibili',
      uid,
      name: raw.nickname.trim(),
      profileUrl: raw.pageUrl,
      avatarUrl: raw.avatarUrl,
      bio: raw.bio.trim(),
      ipLocation: /IP属地[:：]\s*([^\s]+)/.exec(raw.statsText)?.[1] ?? null,
      followers: labelNumber(raw.statsText, '粉丝'),
      totalLikes: labelNumber(raw.statsText, '获赞'),
      totalWorks: null,
    },
    works: raw.works.slice(0, 30).map((work) => ({
      platformItemId: work.bvid.length > 0 ? work.bvid : null,
      title: work.title.trim(),
      url: work.bvid.length > 0 ? `https://www.bilibili.com/video/${work.bvid}` : raw.pageUrl,
      coverUrl: work.coverUrl,
      publishedAt: parseRelativeDate(work.publishedText),
      durationSec: parseDurationLabel(work.durationText),
      views: parseCompactNumber(work.viewsText),
      likes: null,
      collects: null,
      shares: null,
      comments: parseCompactNumber(work.commentsText),
    })),
  };
}

export function parseBilibiliCardJson(json: unknown): CollectedProfile {
  const root = asRecord(json);
  const data = asRecord(root['data']);
  const card = asRecord(data['card']);
  const mid = card['mid'];
  const name = card['name'];
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new Error('B 站 card 接口未返回博主昵称。');
  }
  return {
    platform: 'bilibili',
    uid: typeof mid === 'number' || typeof mid === 'string' ? String(mid) : null,
    name: name.trim(),
    profileUrl:
      typeof mid === 'number' || typeof mid === 'string'
        ? `https://space.bilibili.com/${String(mid)}`
        : 'https://www.bilibili.com/',
    avatarUrl: typeof card['face'] === 'string' ? card['face'] : null,
    bio: typeof card['sign'] === 'string' ? card['sign'] : '',
    ipLocation: null,
    followers: parseCompactNumber(card['fans']),
    totalLikes: parseCompactNumber(card['likes'] ?? data['likes']),
    totalWorks: parseCompactNumber(data['archive_count'] ?? card['archive_count']),
  };
}

export function parseBilibiliWorksJson(json: unknown): CollectedWork[] {
  const root = asRecord(json);
  const data = asRecord(root['data']);
  const list = asRecord(data['list']);
  const vlist = list['vlist'];
  if (!Array.isArray(vlist)) {
    return [];
  }
  return vlist.slice(0, 30).map((item) => {
    const record = asRecord(item);
    const bvid = typeof record['bvid'] === 'string' ? record['bvid'] : null;
    return {
      platformItemId: bvid,
      title: typeof record['title'] === 'string' ? record['title'] : '未命名作品',
      url: bvid === null ? null : `https://www.bilibili.com/video/${bvid}`,
      coverUrl: typeof record['pic'] === 'string' ? record['pic'] : null,
      publishedAt:
        typeof record['created'] === 'number'
          ? new Date(record['created'] * 1000).toISOString()
          : null,
      durationSec: parseDurationLabel(String(record['length'] ?? '')),
      views: parseCompactNumber(record['play']),
      likes: null,
      collects: null,
      shares: null,
      comments: parseCompactNumber(record['comment']),
    };
  });
}

export function parseYoutubeSearchIds(json: unknown): string[] {
  const root = asRecord(json);
  const items = root['items'];
  if (!Array.isArray(items)) {
    return [];
  }
  const ids: string[] = [];
  for (const item of items) {
    const record = asRecord(item);
    const id = asRecord(record['id']);
    if (typeof id['videoId'] === 'string' && !ids.includes(id['videoId'])) {
      ids.push(id['videoId']);
    }
  }
  return ids;
}

export function parseYoutubeVideosJson(json: unknown): { name: string; works: CollectedWork[] } {
  const root = asRecord(json);
  const items = root['items'];
  if (!Array.isArray(items)) {
    return { name: '', works: [] };
  }
  const works: CollectedWork[] = [];
  let channelTitle = '';
  for (const item of items) {
    const record = asRecord(item);
    const snippet = asRecord(record['snippet']);
    const statistics = asRecord(record['statistics']);
    const contentDetails = asRecord(record['contentDetails']);
    if (channelTitle.length === 0 && typeof snippet['channelTitle'] === 'string') {
      channelTitle = snippet['channelTitle'];
    }
    const id = typeof record['id'] === 'string' ? record['id'] : null;
    works.push({
      platformItemId: id,
      title: typeof snippet['title'] === 'string' ? snippet['title'] : '未命名作品',
      url: id === null ? null : `https://www.youtube.com/watch?v=${id}`,
      coverUrl: null,
      publishedAt: typeof snippet['publishedAt'] === 'string' ? snippet['publishedAt'] : null,
      durationSec: parseIsoDuration(String(contentDetails['duration'] ?? '')),
      views: parseCompactNumber(statistics['viewCount']),
      likes: parseCompactNumber(statistics['likeCount']),
      collects: null,
      shares: null,
      comments: parseCompactNumber(statistics['commentCount']),
    });
  }
  return { name: channelTitle, works };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

interface YoutubeInitialDataShape {
  header?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  contents?: unknown;
}

function textRuns(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return '';
  }
  const record = value as Record<string, unknown>;
  if (typeof record['simpleText'] === 'string') {
    return record['simpleText'].trim();
  }
  const runs = Array.isArray(record['runs']) ? record['runs'] : [];
  return runs
    .map((run) =>
      typeof run === 'object' && run !== null && typeof (run as Record<string, unknown>)['text'] === 'string'
        ? String((run as Record<string, unknown>)['text'])
        : '',
    )
    .join('')
    .trim();
}

function deepFind(value: unknown, predicate: (record: Record<string, unknown>) => boolean, depth = 0): Record<string, unknown> | null {
  if (depth > 12 || typeof value !== 'object' || value === null) {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = deepFind(item, predicate, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  if (predicate(record)) {
    return record;
  }
  for (const child of Object.values(record)) {
    const found = deepFind(child, predicate, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

/**
 * 零 API Key：从 YouTube 频道页 window.ytInitialData 提取订阅数、简介、频道 ID 与近 30 条视频。
 */
export function parseYoutubeInitialData(initialDataJson: string): {
  channelId: string | null;
  name: string;
  avatarUrl: string | null;
  bio: string;
  subscribers: number | null;
  works: CollectedWork[];
} {
  let root: YoutubeInitialDataShape;
  try {
    root = JSON.parse(initialDataJson) as YoutubeInitialDataShape;
  } catch {
    return { channelId: null, name: '', avatarUrl: null, bio: '', subscribers: null, works: [] };
  }
  const metadata = asRecord(root.metadata);
  const metadataRenderer = asRecord(metadata['channelMetadataRenderer']);
  const name = textRuns(metadataRenderer['title']) || (typeof metadataRenderer['title'] === 'string' ? String(metadataRenderer['title']) : '');
  const bio = textRuns(metadataRenderer['description']) || (typeof metadataRenderer['description'] === 'string' ? String(metadataRenderer['description']) : '');
  const avatar = asRecord(metadataRenderer['avatar']);
  const thumbnails = Array.isArray(avatar['thumbnails']) ? avatar['thumbnails'] : [];
  const lastThumb = thumbnails[thumbnails.length - 1];
  const avatarUrl =
    typeof lastThumb === 'object' && lastThumb !== null && typeof (lastThumb as Record<string, unknown>)['url'] === 'string'
      ? String((lastThumb as Record<string, unknown>)['url'])
      : null;
  const channelUrl = typeof metadataRenderer['channelUrl'] === 'string' ? String(metadataRenderer['channelUrl']) : '';
  const channelId = /channel\/([A-Za-z0-9_-]+)/.exec(channelUrl)?.[1] ?? null;

  const subscriberText = textRuns(
    deepFind(root, (record) => typeof record['content'] === 'string' && /subscribers|位订阅者/.test(String(record['content']))) ?? {},
  );
  const subscriberMatch = /([\d.,]+\s*[万KM]?)\s*(?:subscribers|位订阅者)/i.exec(subscriberText);
  const subscribers = subscriberMatch?.[1] === undefined ? null : parseCompactNumber(subscriberMatch[1]);

  const works: CollectedWork[] = [];
  const seen = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value !== 'object' || value === null) {
      return;
    }
    const record = value as Record<string, unknown>;
    const renderer = record['richItemRenderer'];
    if (typeof renderer === 'object' && renderer !== null) {
      const videoRenderer = asRecord(asRecord(renderer)['content'])['videoRenderer'];
      if (typeof videoRenderer === 'object' && videoRenderer !== null) {
        const video = asRecord(videoRenderer);
        const videoId = typeof video['videoId'] === 'string' ? video['videoId'] : '';
        const title = textRuns(video['title']);
        if (videoId.length > 0 && title.length > 0 && !seen.has(videoId)) {
          seen.add(videoId);
          const thumb = asRecord(video['thumbnail']);
          const thumbList = Array.isArray(thumb['thumbnails']) ? thumb['thumbnails'] : [];
          const last = thumbList[thumbList.length - 1];
          works.push({
            platformItemId: videoId,
            title,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            coverUrl:
              typeof last === 'object' && last !== null && typeof (last as Record<string, unknown>)['url'] === 'string'
                ? String((last as Record<string, unknown>)['url'])
                : null,
            publishedAt:
              typeof video['publishedTimeText'] === 'string'
                ? parseRelativeDate(String(video['publishedTimeText']))
                : null,
            durationSec: null,
            views: parseCompactNumber(textRuns(video['viewCountText'])),
            likes: null,
            collects: null,
            shares: null,
            comments: null,
          });
        }
      }
    }
    for (const child of Object.values(record)) {
      visit(child);
    }
  };
  visit(root);
  return { channelId, name, avatarUrl, bio, subscribers, works: works.slice(0, 30) };
}
