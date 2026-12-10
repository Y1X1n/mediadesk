import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SsrfBlockedError, MediaDeskError } from '../infra/errors.js';
import { safeFetch, safeFetchText } from '../infra/ssrf.js';
import { extractHtmlContent } from '../integrations/deepseek-tools.js';
import { followRedirects } from './redirect.js';
import {
  canonicalizeItemUrl,
  emptyMetrics,
  extractBilibiliId,
  extractYoutubeId,
  numberOrNull,
  parseShareText,
  platformOfHost,
  type ResolverPlatform,
  type ResolvedContentItem,
  type ResolvedCreatorProfile,
  type ShareMetrics,
} from './share.js';

const execFileAsync = promisify(execFile);

/**
 * v6.1 自研解析基础层：仅保留免鉴权官方公开直解（B站公开 API、公众号网页解析、
 * YouTube oEmbed、普通网页 Meta）+ 本地 yt-dlp，不再依赖任何第三方收费解析。
 */
export interface ResolverDeps {
  getYtdlpPath: () => string | null;
  fetchImpl?: typeof fetch;
}

interface JsonRecord {
  [key: string]: unknown;
}

function record(value: unknown): JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function safeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function pickNumber(recordValue: JsonRecord, ...keys: string[]): number | null {
  for (const key of keys) {
    if (recordValue[key] !== undefined && recordValue[key] !== null) {
      return numberOrNull(recordValue[key]);
    }
  }
  return null;
}

function pickString(recordValue: JsonRecord, ...keys: string[]): string {
  for (const key of keys) {
    if (typeof recordValue[key] === 'string' && (recordValue[key] as string).trim().length > 0) {
      return (recordValue[key] as string).trim();
    }
  }
  return '';
}

async function fetchJson(url: string, _fetchImpl: typeof fetch): Promise<JsonRecord> {
  const response = await safeFetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `远程接口失败：HTTP ${response.status}`);
  }
  try {
    return record(JSON.parse(text) as unknown);
  } catch {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '远程接口返回非 JSON。');
  }
}

function partialItem(
  platform: ResolverPlatform,
  canonicalUrl: string,
  hintTitle: string,
  hints: string[],
  sourceLayer: 'official_api' | 'ytdlp' | 'html_meta',
): ResolvedContentItem {
  return {
    platform,
    kind: 'item',
    canonicalUrl,
    itemId: null,
    title: hintTitle.length > 0 ? hintTitle : '未能解析的作品',
    author: '',
    authorId: null,
    authorAvatar: null,
    coverUrl: null,
    durationSec: null,
    metrics: emptyMetrics(),
    description: '',
    transcript: null,
    transcriptSource: null,
    audioUrl: null,
    status: 'partial',
    missingHints: hints,
    sourceLayer,
  };
}

function partialCreator(
  platform: ResolverPlatform,
  canonicalUrl: string,
  hintTitle: string,
  hints: string[],
): ResolvedCreatorProfile {
  return {
    platform,
    kind: 'creator',
    canonicalUrl,
    uid: null,
    name: hintTitle.length > 0 ? hintTitle : '未能解析的博主',
    avatarUrl: null,
    bio: '',
    ipLocation: null,
    tags: [],
    metrics: { followers: null, totalLikes: null, totalWorks: null },
    status: 'partial',
    missingHints: hints,
    sourceLayer: 'html_meta',
  };
}

async function ytdlpJson(url: string, ytdlpPath: string): Promise<JsonRecord> {
  try {
    const { stdout } = await execFileAsync(
      ytdlpPath,
      ['--dump-single-json', '--no-playlist', '--no-warnings', url],
      { timeout: 30_000, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
    );
    return record(JSON.parse(stdout) as unknown);
  } catch (error) {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      'yt-dlp 解析失败。',
      error instanceof Error ? error.message : undefined,
    );
  }
}

function mapYtdlpItem(json: JsonRecord, canonicalUrl: string): ResolvedContentItem {
  return {
    platform: 'douyin',
    kind: 'item',
    canonicalUrl: typeof json['webpage_url'] === 'string' ? json['webpage_url'] : canonicalUrl,
    itemId: typeof json['id'] === 'string' ? json['id'] : null,
    title: safeString(json['title']) || '未命名作品',
    author: safeString(json['uploader']) || safeString(json['creator']),
    authorId: null,
    authorAvatar: null,
    coverUrl: typeof json['thumbnail'] === 'string' ? json['thumbnail'] : null,
    durationSec: numberOrNull(json['duration']),
    metrics: {
      views: numberOrNull(json['view_count']),
      likes: numberOrNull(json['like_count']),
      collects: null,
      comments: numberOrNull(json['comment_count']),
      shares: null,
      fans: numberOrNull(json['channel_follower_count']),
    },
    description: safeString(json['description']),
    transcript: null,
    transcriptSource: null,
    audioUrl: null,
    status: 'partial',
    missingHints: ['yt-dlp 已取回公开元信息，但逐字稿需在本机抽取音频后到剪辑页做 ASR。'],
    sourceLayer: 'ytdlp',
  };
}

export async function resolveBilibiliItem(
  canonicalUrl: string,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<ResolvedContentItem> {
  const bvid = extractBilibiliId(canonicalUrl);
  if (bvid === null) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '未能从链接中识别 B 站 BV 号。');
  }
  const json = await fetchJson(
    `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
    options.fetchImpl ?? fetch,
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
    sourceLayer: 'official_api',
  };
}

export async function resolveYouTubeItem(
  canonicalUrl: string,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<ResolvedContentItem> {
  const videoId = extractYoutubeId(canonicalUrl);
  if (videoId === null) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '未能从链接中识别 YouTube 视频 ID。');
  }
  const json = await fetchJson(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
    options.fetchImpl ?? fetch,
  );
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
      'YouTube oEmbed 仅提供公开标题/作者/封面；播放点赞等指标由专用 Chromium 读取 ytInitialData 补齐。',
      'YouTube 不含逐字稿；可配置 yt-dlp 后本机处理。',
    ],
    sourceLayer: 'official_api',
  };
}

export async function resolveWechatArticle(
  url: string,
  _options: { fetchImpl?: typeof fetch } = {},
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
    sourceLayer: 'official_api',
  };
}

async function resolveWebMeta(
  canonicalUrl: string,
  hintTitle: string,
  _fetchImpl: typeof fetch,
): Promise<ResolvedContentItem> {
  const fetched = await safeFetchText(canonicalUrl, { maxBytes: 3 * 1024 * 1024 });
  const titleMatch =
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(fetched.text) ??
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(fetched.text);
  const descriptionMatch =
    /<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']+)["']/i.exec(
      fetched.text,
    );
  const imageMatch =
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(fetched.text);
  return {
    ...partialItem('web', canonicalUrl, titleMatch?.[1]?.trim() ?? hintTitle, [
      '通用网页仅抓取公开 Meta 信息，指标与逐字稿需专用 Chromium 或本地 ASR。',
    ], 'html_meta'),
    description: descriptionMatch?.[1]?.trim() ?? '',
    coverUrl: imageMatch?.[1]?.trim() ?? null,
  };
}

async function mapBilibiliCreator(mid: string, fetchImpl: typeof fetch): Promise<ResolvedCreatorProfile> {
  const json = await fetchJson(
    `https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(mid)}`,
    fetchImpl,
  );
  const data = record(json['data']);
  const card = record(data['card']);
  const follower = record(data['follower']);
  return {
    platform: 'bilibili',
    kind: 'creator',
    canonicalUrl: `https://space.bilibili.com/${mid}`,
    uid: mid,
    name: safeString(card['name']) || `UP ${mid}`,
    avatarUrl: safeString(card['face']) || null,
    bio: safeString(card['sign']),
    ipLocation: null,
    tags: [],
    metrics: {
      followers: numberOrNull(follower['fans'] ?? card['fans']),
      totalLikes: numberOrNull(card['likes'] ?? card['like_num']),
      totalWorks: numberOrNull(data['archive_count'] ?? card['archive_count']),
    },
    status: 'ok',
    missingHints: [],
    sourceLayer: 'official_api',
  };
}

export class LinkResolverService {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: ResolverDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  parseShareText(rawInput: string) {
    return parseShareText(rawInput);
  }

  async resolve(
    rawInput: string,
    options: { extractTranscript?: boolean } = {},
  ): Promise<ResolvedContentItem> {
    const parsed = parseShareText(rawInput);
    if (parsed.url === null) {
      return partialItem(
        parsed.platform,
        '',
        parsed.hintTitle,
        ['口令中没有可识别 URL，请补全链接或直接粘贴口播文本。'],
        'html_meta',
      );
    }
    let finalUrl = parsed.url;
    const hints: string[] = [];
    try {
      const redirect = await followRedirects(parsed.url, { fetchImpl: this.fetchImpl });
      finalUrl = redirect.finalUrl;
    } catch (error) {
      if (error instanceof SsrfBlockedError) {
        throw error;
      }
      hints.push(`短链还原失败：${error instanceof Error ? error.message : '未知网络错误'}`);
    }
    let platform = parsed.platform;
    try {
      platform = platformOfHost(new URL(finalUrl).hostname);
    } catch {
      // 保留口令阶段识别的平台。
    }
    if (platform === 'web') {
      platform = parsed.platform;
    }
    const canonicalUrl = canonicalizeItemUrl(platform, finalUrl, parsed.hintTitle);
    const ytdlpPath = this.deps.getYtdlpPath();

    try {
      let item: ResolvedContentItem;
      if (platform === 'bilibili') {
        item = await resolveBilibiliItem(canonicalUrl, { fetchImpl: this.fetchImpl });
      } else if (platform === 'youtube') {
        item = await resolveYouTubeItem(canonicalUrl, { fetchImpl: this.fetchImpl });
      } else if (platform === 'wechat') {
        item = await resolveWechatArticle(finalUrl, { fetchImpl: this.fetchImpl });
      } else if (platform === 'douyin' || platform === 'xiaohongshu') {
        if (ytdlpPath !== null) {
          const json = await ytdlpJson(canonicalUrl, ytdlpPath);
          item = mapYtdlpItem(json, canonicalUrl);
        } else {
          item = partialItem(
            platform,
            canonicalUrl,
            parsed.hintTitle,
            [
              '该平台受登录墙/风控影响，官方直解不可用；将由专用 Chromium 真实渲染解析。',
              '若 Chromium 也不可用，可在设置页配置本地 yt-dlp 后重试。',
            ],
            'html_meta',
          );
        }
      } else {
        item = await resolveWebMeta(canonicalUrl, parsed.hintTitle, this.fetchImpl);
      }
      if (hints.length > 0) {
        item.missingHints = [...hints, ...item.missingHints];
      }
      if (options.extractTranscript === true && item.transcript === null) {
        item.missingHints = [
          ...item.missingHints,
          '逐字稿未自动提取：请到「剪辑与素材」导入音频/视频做 ASR，或粘贴口播文本。',
        ];
      }
      return item;
    } catch (error) {
      if (error instanceof SsrfBlockedError) {
        throw error;
      }
      return partialItem(
        platform,
        canonicalUrl,
        parsed.hintTitle,
        [
          `官方直解失败：${error instanceof Error ? error.message : '未知错误'}`,
          '可稍后重试，或使用专用 Chromium / 本地 yt-dlp 继续。',
        ],
        'html_meta',
      );
    }
  }

  async resolveCreator(rawInput: string): Promise<ResolvedCreatorProfile> {
    const parsed = parseShareText(rawInput);
    if (parsed.url === null) {
      return partialCreator(parsed.platform, '', parsed.hintTitle, ['口令中没有可识别 URL。']);
    }
    let finalUrl = parsed.url;
    try {
      const redirect = await followRedirects(parsed.url, { fetchImpl: this.fetchImpl });
      finalUrl = redirect.finalUrl;
    } catch (error) {
      if (error instanceof SsrfBlockedError) {
        throw error;
      }
    }
    const platform = platformOfHost(new URL(finalUrl).hostname);
    try {
      if (platform === 'bilibili') {
        const mid = /space\.bilibili\.com\/(\d+)/.exec(finalUrl)?.[1];
        if (mid === undefined) {
          return partialCreator('bilibili', finalUrl, parsed.hintTitle, [
            '请提供 space.bilibili.com/<mid> 主页链接。',
          ]);
        }
        return await mapBilibiliCreator(mid, this.fetchImpl);
      }
      return partialCreator(
        platform,
        finalUrl,
        parsed.hintTitle,
        ['该平台博主主页由专用 Chromium 采集（需要本机已启动专用浏览器）。'],
      );
    } catch (error) {
      if (error instanceof SsrfBlockedError) {
        throw error;
      }
      return partialCreator(platform, finalUrl, parsed.hintTitle, [
        error instanceof Error ? error.message : '解析失败',
      ]);
    }
  }

  exportBilibiliIdHint(url: string): string | null {
    return extractBilibiliId(url);
  }

  exportYoutubeIdHint(url: string): string | null {
    return extractYoutubeId(url);
  }
}
