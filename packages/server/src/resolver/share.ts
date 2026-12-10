export type ResolverPlatform = 'douyin' | 'xiaohongshu' | 'bilibili' | 'youtube' | 'wechat' | 'web';

/** v6.1 自研解析来源：官方公开接口 / 专用 Chromium / 本地 yt-dlp / 普通网页 Meta。 */
export type ResolverSourceLayer = 'official_api' | 'chromium' | 'ytdlp' | 'html_meta';

export interface ParsedShareInput {
  rawInput: string;
  url: string | null;
  platform: ResolverPlatform;
  hintTitle: string;
  isShortLink: boolean;
}

export interface ShareMetrics {
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  fans: number | null;
}

export interface ResolvedContentItem {
  platform: ResolverPlatform;
  kind: 'item';
  canonicalUrl: string;
  itemId: string | null;
  title: string;
  author: string;
  authorId: string | null;
  authorAvatar: string | null;
  coverUrl: string | null;
  durationSec: number | null;
  metrics: ShareMetrics;
  description: string;
  publishedAt?: string | null;
  transcript: string | null;
  transcriptSource: 'asr' | 'official_subtitle' | 'article_body' | 'manual' | null;
  audioUrl: string | null;
  status: 'ok' | 'partial';
  missingHints: string[];
  sourceLayer: ResolverSourceLayer;
  comments?: string[];
}

export interface ResolvedCreatorProfile {
  platform: ResolverPlatform;
  kind: 'creator';
  canonicalUrl: string;
  uid: string | null;
  name: string;
  avatarUrl: string | null;
  bio: string;
  ipLocation: string | null;
  tags: string[];
  metrics: { followers: number | null; totalLikes: number | null; totalWorks: number | null };
  status: 'ok' | 'partial';
  missingHints: string[];
  sourceLayer: ResolverSourceLayer;
}

const URL_PATTERN = /https?:\/\/[^\s，。；、"'<>）)】]+/gi;

const HOST_PLATFORM: Array<{ match: (host: string) => boolean; platform: ResolverPlatform }> = [
  { match: (host) => host.endsWith('douyin.com'), platform: 'douyin' },
  {
    match: (host) => host.endsWith('xhslink.com') || host.endsWith('xiaohongshu.com'),
    platform: 'xiaohongshu',
  },
  {
    match: (host) => host.endsWith('b23.tv') || host.endsWith('bilibili.com'),
    platform: 'bilibili',
  },
  {
    match: (host) => host.endsWith('youtube.com') || host.endsWith('youtu.be'),
    platform: 'youtube',
  },
  { match: (host) => host.endsWith('weixin.qq.com'), platform: 'wechat' },
];

const SHORT_HOSTS = new Set(['v.douyin.com', 'xhslink.com', 'b23.tv', 'youtu.be']);

function cleanUrl(value: string): string {
  return value.replace(/[，。；、)"'】]+$/g, '');
}

export function platformOfHost(hostname: string): ResolverPlatform {
  const host = hostname.toLowerCase();
  for (const entry of HOST_PLATFORM) {
    if (entry.match(host)) {
      return entry.platform;
    }
  }
  return 'web';
}

export function parseShareText(rawInput: string): ParsedShareInput {
  const raw = rawInput.trim();
  const matches = raw.match(URL_PATTERN) ?? [];
  const firstUrl = matches[0] === undefined ? null : cleanUrl(matches[0]);
  let platform: ResolverPlatform = 'web';
  let isShortLink = false;
  if (firstUrl !== null) {
    try {
      const url = new URL(firstUrl);
      platform = platformOfHost(url.hostname);
      isShortLink = SHORT_HOSTS.has(url.hostname.toLowerCase());
    } catch {
      platform = 'web';
    }
  }
  if (platform === 'web') {
    if (/抖音/.test(raw)) platform = 'douyin';
    else if (/小红书/.test(raw)) platform = 'xiaohongshu';
    else if (/哔哩哔哩|B站|bilibili/i.test(raw)) platform = 'bilibili';
    else if (/公众号|微信/.test(raw)) platform = 'wechat';
  }
  let hintTitle: string;
  const douyinHint = /看看【(.+?)的作品】/.exec(raw);
  const xhsHint = /(.+?)发布了一篇小红书笔记/.exec(raw);
  const biliHint = /【(.+?)(?:-哔哩哔哩)?】/.exec(raw);
  if (douyinHint !== null && douyinHint[0] !== undefined) {
    const after = raw
      .slice((douyinHint.index ?? 0) + douyinHint[0].length)
      .replace(URL_PATTERN, ' ');
    const cleaned = after
      .replace(/[\s@.A-Za-z0-9]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    hintTitle = cleaned.length > 2 ? cleaned.slice(0, 60) : douyinHint[1];
  } else if (xhsHint?.[1] !== undefined) {
    hintTitle = xhsHint[1];
  } else if (biliHint?.[1] !== undefined) {
    hintTitle = biliHint[1].replace(/-哔哩哔哩$/, '');
  } else {
    const sentence = raw
      .replace(URL_PATTERN, ' ')
      .replace(/复制|打开|App|口令|笔记|视频|看看/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    hintTitle = sentence.slice(0, 60);
  }
  return { rawInput: raw, url: firstUrl, platform, hintTitle, isShortLink };
}

export function extractYoutubeId(url: string): string | null {
  const patterns = [
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /youtube\.com\/shorts\/([A-Za-z0-9_-]{11})/,
    /youtube\.com\/watch\?[^#]*v=([A-Za-z0-9_-]{11})/,
    /youtube\.com\/embed\/([A-Za-z0-9_-]{11})/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(url);
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return null;
}

export function extractBilibiliId(url: string): string | null {
  const match = /(BV[A-Za-z0-9]{10})/.exec(url);
  return match?.[1] ?? null;
}

export function canonicalizeItemUrl(
  platform: ResolverPlatform,
  finalUrl: string,
  hintTitle: string,
): string {
  try {
    const url = new URL(finalUrl);
    if (platform === 'douyin') {
      const id = /\/video\/(\d+)/.exec(url.pathname)?.[1];
      if (id !== undefined) {
        return `https://www.douyin.com/video/${id}`;
      }
      return finalUrl;
    }
    if (platform === 'xiaohongshu') {
      const id = /\/explore\/([a-z0-9]+)/i.exec(url.pathname)?.[1];
      if (id !== undefined) {
        return `https://www.xiaohongshu.com/explore/${id}`;
      }
      return finalUrl;
    }
    if (platform === 'bilibili') {
      const bvid = extractBilibiliId(finalUrl);
      if (bvid !== null) {
        return `https://www.bilibili.com/video/${bvid}`;
      }
      return finalUrl;
    }
    if (platform === 'youtube') {
      const id = extractYoutubeId(finalUrl);
      if (id !== null) {
        return `https://www.youtube.com/watch?v=${id}`;
      }
      return finalUrl;
    }
    if (platform === 'wechat') {
      return finalUrl;
    }
  } catch {
    void hintTitle;
  }
  return finalUrl;
}

export function emptyMetrics(): ShareMetrics {
  return {
    views: null,
    likes: null,
    collects: null,
    comments: null,
    shares: null,
    fans: null,
  };
}

export function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    return Math.round(Number(value));
  }
  return null;
}

/** ISO 8601 时长（PT1M30S）转秒，供 YouTube oEmbed/公开页与本地 yt-dlp 共用。 */
export function parseIsoDuration(value: string): number | null {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value.trim());
  if (match === null) {
    return null;
  }
  const days = Number(match[1] ?? '0');
  const hours = Number(match[2] ?? '0');
  const minutes = Number(match[3] ?? '0');
  const seconds = Number(match[4] ?? '0');
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return total > 0 ? total : null;
}

/** CDP 主力解析与旧版官方直解共同实现的最小接口。 */
export interface ResolverLike {
  parseShareText(rawInput: string): ParsedShareInput;
  resolve(
    rawInput: string,
    options?: { extractTranscript?: boolean },
  ): Promise<ResolvedContentItem>;
  resolveCreator(rawInput: string): Promise<ResolvedCreatorProfile>;
}
