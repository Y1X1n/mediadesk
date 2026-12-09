import { MediaDeskError } from '../infra/errors.js';
import { safeFetch, safeFetchText } from '../infra/ssrf.js';
import { extractHtmlContent } from '../integrations/deepseek-tools.js';
import {
  emptyMetrics,
  extractBilibiliId,
  extractYoutubeId,
  numberOrNull,
  type ResolverPlatform,
  type ResolvedContentItem,
  type ResolvedCreatorProfile,
  type ShareMetrics,
} from './share.js';

export interface AdapterOptions {
  fetchImpl?: typeof fetch;
  youtubeApiKey?: string | null;
  tikhubBaseUrl?: string | null;
  tikhubToken?: string | null;
  customItemUrl?: string | null;
  customCreatorUrl?: string | null;
  customToken?: string | null;
  signal?: AbortSignal;
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function pick(recordValue: JsonRecord, ...keys: string[]): unknown {
  for (const key of keys) {
    if (recordValue[key] !== undefined && recordValue[key] !== null) {
      return recordValue[key];
    }
  }
  return undefined;
}

function pickString(recordValue: JsonRecord, ...keys: string[]): string {
  const value = pick(recordValue, ...keys);
  return typeof value === 'string' ? value.trim() : '';
}

function pickNumber(recordValue: JsonRecord, ...keys: string[]): number | null {
  return numberOrNull(pick(recordValue, ...keys));
}

function firstUrl(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.startsWith('http') ? value : null;
  }
  if (Array.isArray(value)) {
    const found = value.find((item) => typeof item === 'string' && item.startsWith('http'));
    return typeof found === 'string' ? found : null;
  }
  const rec = record(value);
  const urlList = rec['url_list'];
  if (Array.isArray(urlList)) {
    const found = urlList.find((item) => typeof item === 'string' && item.startsWith('http'));
    return typeof found === 'string' ? found : null;
  }
  return null;
}

async function fetchJson(
  url: string,
  options: AdapterOptions & { headers?: Record<string, string> } = {},
): Promise<JsonRecord> {
  const response = await safeFetch(
    url,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...(options.headers ?? {}),
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
    {},
  );
  const text = await response.text();
  if (!response.ok) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `远程接口失败：HTTP ${response.status}`);
  }
  try {
    return record(JSON.parse(text));
  } catch {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '远程接口返回非 JSON。');
  }
}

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

export async function resolveBilibiliItem(
  canonicalUrl: string,
  options: AdapterOptions = {},
): Promise<ResolvedContentItem> {
  const bvid = extractBilibiliId(canonicalUrl);
  if (bvid === null) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '未能从链接中识别 B 站 BV 号。');
  }
  const json = await fetchJson(
    `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
    {
      ...options,
      headers: { Referer: 'https://www.bilibili.com/' },
    },
  );
  if (numberOrNull(json['code']) !== 0) {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      `B 站接口返回错误：${pickString(json, 'message') || '未知错误'}`,
    );
  }
  const data = record(json['data']);
  const owner = record(data['owner']);
  const stat = record(data['stat']);
  const metrics: ShareMetrics = {
    views: pickNumber(stat, 'view'),
    likes: pickNumber(stat, 'like'),
    collects: pickNumber(stat, 'favorite'),
    comments: pickNumber(stat, 'reply'),
    shares: pickNumber(stat, 'share'),
    fans: null,
  };
  return {
    platform: 'bilibili',
    kind: 'item',
    canonicalUrl: `https://www.bilibili.com/video/${bvid}`,
    itemId: bvid,
    title: pickString(data, 'title'),
    author: pickString(owner, 'name'),
    authorId: owner['mid'] === undefined ? null : String(owner['mid']),
    authorAvatar: pickString(owner, 'face') || null,
    coverUrl: pickString(data, 'pic') || null,
    durationSec: pickNumber(data, 'duration'),
    metrics,
    description: pickString(data, 'desc'),
    transcript: null,
    transcriptSource: null,
    audioUrl: null,
    status: 'ok',
    missingHints: ['B 站官方接口不含逐字稿；需要口播时请在剪辑页导入视频/音频后做 ASR。'],
    sourceLayer: 'bilibili-public-api',
  };
}

export function mapYoutubeApiItem(json: JsonRecord, videoId: string): ResolvedContentItem {
  const item = record((Array.isArray(json['items']) ? json['items'][0] : undefined) ?? {});
  const snippet = record(item['snippet']);
  const statistics = record(item['statistics']);
  const details = record(item['contentDetails']);
  const thumbnails = record(snippet['thumbnails']);
  const cover =
    pickString(record(thumbnails['high']), 'url') ||
    pickString(record(thumbnails['medium']), 'url') ||
    null;
  return {
    platform: 'youtube',
    kind: 'item',
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    itemId: videoId,
    title: pickString(snippet, 'title'),
    author: pickString(snippet, 'channelTitle'),
    authorId: pickString(snippet, 'channelId') || null,
    authorAvatar: null,
    coverUrl: cover,
    durationSec: parseIsoDuration(pickString(details, 'duration')),
    metrics: {
      views: pickNumber(statistics, 'viewCount'),
      likes: pickNumber(statistics, 'likeCount'),
      collects: null,
      comments: pickNumber(statistics, 'commentCount'),
      shares: null,
      fans: null,
    },
    description: pickString(snippet, 'description'),
    transcript: null,
    transcriptSource: null,
    audioUrl: null,
    status: 'ok',
    missingHints: ['YouTube 官方 API 不含逐字稿；可在设置页配置 yt-dlp 后本机抽音频转写。'],
    sourceLayer: 'youtube-data-api-v3',
  };
}

export function mapYoutubeOembed(json: JsonRecord, videoId: string): ResolvedContentItem {
  return {
    platform: 'youtube',
    kind: 'item',
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    itemId: videoId,
    title: pickString(json, 'title'),
    author: pickString(json, 'author_name'),
    authorId: pickString(json, 'author_url') || null,
    authorAvatar: null,
    coverUrl: pickString(json, 'thumbnail_url') || null,
    durationSec: null,
    metrics: emptyMetrics(),
    description: '',
    transcript: null,
    transcriptSource: null,
    audioUrl: null,
    status: 'partial',
    missingHints: [
      '未配置 YouTube Data API Key：仅取到公开标题/作者/封面，播放点赞等指标为空。',
      'YouTube 不含逐字稿；可配置 yt-dlp 后本机处理。',
    ],
    sourceLayer: 'youtube-oembed',
  };
}

export async function resolveYouTubeItem(
  canonicalUrl: string,
  options: AdapterOptions = {},
): Promise<ResolvedContentItem> {
  const videoId = extractYoutubeId(canonicalUrl);
  if (videoId === null) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '未能从链接中识别 YouTube 视频 ID。');
  }
  if (
    options.youtubeApiKey === undefined ||
    options.youtubeApiKey === null ||
    options.youtubeApiKey.length === 0
  ) {
    const json = await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      options,
    );
    return mapYoutubeOembed(json, videoId);
  }
  const json = await fetchJson(
    `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(videoId)}&key=${encodeURIComponent(options.youtubeApiKey)}`,
    options,
  );
  return mapYoutubeApiItem(json, videoId);
}

export async function resolveWechatArticle(
  url: string,
  _options: AdapterOptions = {},
): Promise<ResolvedContentItem> {
  const fetched = await safeFetchText(url, { maxBytes: 5 * 1024 * 1024 });
  const html = fetched.text;
  const titleMatch =
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
    /<h1[^>]*id=["']activity-name["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html) ??
    /var\s+msg_title\s*=\s*["']([^"']+)["']/.exec(html);
  const authorMatch =
    /<meta[^>]+property=["']og:article:author["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
    /var\s+nickname\s*=\s*["']([^"']+)["']/.exec(html);
  const imageMatch = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const extracted = extractHtmlContent(html);
  const title = (titleMatch?.[1] ?? extracted.title).trim();
  return {
    platform: 'wechat',
    kind: 'item',
    canonicalUrl: url,
    itemId: null,
    title,
    author: (authorMatch?.[1] ?? '').trim(),
    authorId: null,
    authorAvatar: null,
    coverUrl: imageMatch?.[1] ?? null,
    durationSec: null,
    metrics: emptyMetrics(),
    description: extracted.content.slice(0, 500),
    transcript: extracted.content.length > 100 ? extracted.content : null,
    transcriptSource: 'article_body',
    audioUrl: null,
    status: 'ok',
    missingHints: ['公众号文章指标（阅读/点赞/在看）需官方后台登录查看，公开抓取不提供。'],
    sourceLayer: 'wechat-article-html',
  };
}

export function mapTikhubItem(
  json: JsonRecord,
  platform: ResolverPlatform,
  canonicalUrl: string,
  hintTitle: string,
): ResolvedContentItem {
  const data = record(json['data'] ?? json);
  const aweme = record(data['aweme_detail'] ?? data['video'] ?? data['note_card'] ?? data);
  const author = record(aweme['author'] ?? data['user'] ?? data['author'] ?? {});
  const statistics = record(
    aweme['statistics'] ?? data['interact_info'] ?? aweme['stats'] ?? aweme['statistics'] ?? {},
  );
  const video = record(aweme['video'] ?? data['video'] ?? {});
  const title = pickString(aweme, 'desc', 'title', 'note_title') || hintTitle || '未命名作品';
  const durationMs = pickNumber(aweme, 'duration', 'duration_ms', 'video_duration');
  return {
    platform,
    kind: 'item',
    canonicalUrl: pickString(aweme, 'share_url', 'url') || canonicalUrl,
    itemId: pickString(aweme, 'aweme_id', 'note_id', 'id') || null,
    title,
    author: pickString(author, 'nickname', 'name', 'user_name', 'unique_id'),
    authorId: pickString(author, 'sec_uid', 'uid', 'user_id', 'red_id') || null,
    authorAvatar: firstUrl(author['avatar_thumb'] ?? author['avatar'] ?? author['image']),
    coverUrl: firstUrl(aweme['cover'] ?? video['cover'] ?? aweme['images']),
    durationSec:
      durationMs === null ? null : durationMs > 10_000 ? Math.round(durationMs / 1000) : durationMs,
    metrics: {
      views: pickNumber(statistics, 'play_count', 'view_count', 'play', 'view'),
      likes: pickNumber(statistics, 'digg_count', 'like_count', 'liked_count', 'like'),
      collects: pickNumber(statistics, 'collect_count', 'collected_count', 'favorite_count'),
      comments: pickNumber(statistics, 'comment_count', 'comments', 'comment'),
      shares: pickNumber(statistics, 'share_count', 'shared_count', 'share'),
      fans: pickNumber(author, 'follower_count', 'fans', 'followers'),
    },
    description: pickString(aweme, 'desc', 'description', 'note_desc').slice(0, 2000),
    transcript: null,
    transcriptSource: null,
    audioUrl: firstUrl(video['play_addr'] ?? video['playAddr'] ?? data['audio']),
    status: 'ok',
    missingHints: ['第三方解析未返回逐字稿；如已配置无水印音频，可在剪辑页转写。'],
    sourceLayer: 'tikhub',
  };
}

function tikhubPath(platform: ResolverPlatform, kind: 'item' | 'creator'): string {
  if (platform === 'douyin') {
    return kind === 'item'
      ? '/api/v1/douyin/web/fetch_one_video_by_share_url'
      : '/api/v1/douyin/web/handler_user_profile';
  }
  return kind === 'item'
    ? '/api/v1/xiaohongshu/web/get_note_info_v2'
    : '/api/v1/xiaohongshu/web/get_user_info';
}

export async function resolveTikhub(
  platform: ResolverPlatform,
  kind: 'item' | 'creator',
  url: string,
  hintTitle: string,
  options: AdapterOptions = {},
): Promise<JsonRecord> {
  const token = options.tikhubToken;
  const baseUrl = options.tikhubBaseUrl ?? 'https://api.tikhub.io';
  if (token === undefined || token === null || token.length === 0) {
    throw new MediaDeskError('ERR_PROVIDER_AUTH', 'TikHub 解析需要 Token。');
  }
  const queryKey = kind === 'item' ? 'share_url' : 'url';
  const endpoint = `${baseUrl.replace(/\/+$/, '')}${tikhubPath(platform, kind)}?${queryKey}=${encodeURIComponent(url)}`;
  const json = await fetchJson(endpoint, {
    ...options,
    headers: { Authorization: `Bearer ${token}` },
  });
  void hintTitle;
  return json;
}

export function mapTikhubCreator(
  json: JsonRecord,
  platform: ResolverPlatform,
  canonicalUrl: string,
  hintTitle: string,
): ResolvedCreatorProfile {
  const data = record(json['data'] ?? json);
  const user = record(data['user'] ?? data['user_info'] ?? data['creator'] ?? data);
  const stats = record(user['statistics'] ?? data['statistics'] ?? {});
  return {
    platform,
    kind: 'creator',
    canonicalUrl,
    uid: pickString(user, 'sec_uid', 'uid', 'user_id', 'red_id') || null,
    name: pickString(user, 'nickname', 'name', 'user_name') || hintTitle || '未命名博主',
    avatarUrl: firstUrl(user['avatar_thumb'] ?? user['avatar'] ?? user['image']),
    bio: pickString(user, 'signature', 'desc', 'bio'),
    ipLocation: pickString(user, 'ip_location', 'ip_location_name') || null,
    tags: [],
    metrics: {
      followers: pickNumber(stats, 'follower_count', 'fans', 'followers'),
      totalLikes: pickNumber(stats, 'total_favorited', 'like_count', 'liked_count'),
      totalWorks: pickNumber(stats, 'aweme_count', 'note_count', 'works_count'),
    },
    status: 'ok',
    missingHints: [],
    sourceLayer: 'tikhub',
  };
}

export async function resolveCustom(
  kind: 'item' | 'creator',
  canonicialUrl: string,
  platform: ResolverPlatform,
  rawInput: string,
  options: AdapterOptions = {},
): Promise<JsonRecord> {
  const endpoint = kind === 'item' ? options.customItemUrl : options.customCreatorUrl;
  if (endpoint === undefined || endpoint === null || endpoint.length === 0) {
    throw new MediaDeskError(
      'ERR_INVALID_ARGUMENT',
      `自定义解析未配置${kind === 'item' ? '视频' : '博主'}端点。`,
    );
  }
  const response = await safeFetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.customToken === undefined ||
      options.customToken === null ||
      options.customToken.length === 0
        ? {}
        : { Authorization: `Bearer ${options.customToken}` }),
    },
    body: JSON.stringify({
      rawInput,
      url: canonicialUrl,
      canonicalUrl: canonicialUrl,
      platform,
      kind,
      fetchComments: false,
    }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `自定义解析失败：HTTP ${response.status}`);
  }
  try {
    return record(JSON.parse(text));
  } catch {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '自定义解析返回非 JSON。');
  }
}

export function mapCustomItem(
  json: JsonRecord,
  platform: ResolverPlatform,
  canonicalUrl: string,
  hintTitle: string,
): ResolvedContentItem {
  const metrics = record(json['metrics']);
  return {
    platform,
    kind: 'item',
    canonicalUrl: pickString(json, 'canonicalUrl', 'url') || canonicalUrl,
    itemId: pickString(json, 'itemId', 'id') || null,
    title: pickString(json, 'title') || hintTitle,
    author: pickString(json, 'author'),
    authorId: pickString(json, 'authorId') || null,
    authorAvatar: null,
    coverUrl: pickString(json, 'coverUrl') || null,
    durationSec: pickNumber(json, 'durationSec'),
    metrics: {
      views: pickNumber(metrics, 'views'),
      likes: pickNumber(metrics, 'likes'),
      collects: pickNumber(metrics, 'collects'),
      comments: pickNumber(metrics, 'comments'),
      shares: pickNumber(metrics, 'shares'),
      fans: pickNumber(metrics, 'fans'),
    },
    description: pickString(json, 'description'),
    transcript: pickString(json, 'transcript') || null,
    transcriptSource: pickString(json, 'transcript') ? 'manual' : null,
    audioUrl: pickString(json, 'audioUrl') || null,
    status: json['status'] === 'partial' ? 'partial' : 'ok',
    missingHints: Array.isArray(json['missingHints'])
      ? json['missingHints'].filter((hint): hint is string => typeof hint === 'string')
      : [],
    sourceLayer: 'custom',
  };
}
