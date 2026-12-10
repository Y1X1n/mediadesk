import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SsrfBlockedError, MediaDeskError } from '../infra/errors.js';
import { safeFetchText } from '../infra/ssrf.js';
import {
  mapCustomItem,
  mapTikhubCreator,
  mapTikhubItem,
  resolveBilibiliItem,
  resolveCustom,
  resolveTikhub,
  resolveWechatArticle,
  resolveYouTubeItem,
  type AdapterOptions,
} from './adapters.js';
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
} from './share.js';

const execFileAsync = promisify(execFile);

export interface ResolverRuntimeConfig {
  provider: 'off' | 'tikhub' | 'custom';
  baseUrl: string;
  itemEndpointUrl: string;
  creatorEndpointUrl: string;
}

export interface ResolverDeps {
  getConfig: () => ResolverRuntimeConfig;
  getResolverToken: () => Promise<string | undefined>;
  getYoutubeApiKey: () => Promise<string | undefined>;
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

function partialItem(
  platform: ResolverPlatform,
  canonicalUrl: string,
  hintTitle: string,
  hints: string[],
  sourceLayer: string,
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
  sourceLayer: string,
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
    sourceLayer,
  };
}

async function ytdlpJson(url: string, ytdlpPath: string): Promise<JsonRecord> {
  try {
    const { stdout } = await execFileAsync(
      ytdlpPath,
      ['--dump-single-json', '--no-playlist', '--no-warnings', url],
      { timeout: 30_000, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
    );
    return record(JSON.parse(stdout));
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
    sourceLayer: 'yt-dlp',
  };
}

async function mapBilibiliCreator(mid: string): Promise<ResolvedCreatorProfile> {
  const response = await fetch(
    `https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(mid)}`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://www.bilibili.com/',
      },
      signal: AbortSignal.timeout(15_000),
    },
  );
  const text = await response.text();
  if (!response.ok) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', `B 站博主接口失败：HTTP ${response.status}`);
  }
  const json = record(JSON.parse(text) as unknown);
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
    sourceLayer: 'bilibili-card',
  };
}

function mapYoutubeCreator(json: JsonRecord, channelId: string): ResolvedCreatorProfile {
  const item = record((Array.isArray(json['items']) ? json['items'][0] : undefined) ?? {});
  const snippet = record(item['snippet']);
  const statistics = record(item['statistics']);
  const thumbnails = record(snippet['thumbnails']);
  return {
    platform: 'youtube',
    kind: 'creator',
    canonicalUrl: `https://www.youtube.com/channel/${channelId}`,
    uid: channelId,
    name: safeString(snippet['title']) || channelId,
    avatarUrl: safeString(record(thumbnails['default'])['url']) || null,
    bio: safeString(snippet['description']),
    ipLocation: null,
    tags: [],
    metrics: {
      followers: numberOrNull(statistics['subscriberCount']),
      totalLikes: null,
      totalWorks: numberOrNull(statistics['videoCount']),
    },
    status: 'ok',
    missingHints: [],
    sourceLayer: 'youtube-data-api-v3',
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

  private async adapterOptions(): Promise<AdapterOptions> {
    const config = this.deps.getConfig();
    return {
      fetchImpl: this.fetchImpl,
      youtubeApiKey: (await this.deps.getYoutubeApiKey()) ?? null,
      tikhubBaseUrl: config.baseUrl,
      tikhubToken: (await this.deps.getResolverToken()) ?? null,
      customItemUrl: config.itemEndpointUrl,
      customCreatorUrl: config.creatorEndpointUrl,
      customToken: (await this.deps.getResolverToken()) ?? null,
    };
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
        'none',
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
    const config = this.deps.getConfig();
    const adapter = await this.adapterOptions();
    const ytdlpPath = this.deps.getYtdlpPath();

    try {
      let item: ResolvedContentItem;
      if (platform === 'bilibili') {
        item = await resolveBilibiliItem(canonicalUrl, adapter);
      } else if (platform === 'youtube') {
        item = await resolveYouTubeItem(canonicalUrl, adapter);
      } else if (platform === 'wechat') {
        item = await resolveWechatArticle(finalUrl, adapter);
      } else if (platform === 'douyin' || platform === 'xiaohongshu') {
        if (
          config.provider === 'tikhub' &&
          adapter.tikhubToken !== null &&
          adapter.tikhubToken !== undefined &&
          adapter.tikhubToken.length > 0
        ) {
          const json = await resolveTikhub(platform, 'item', finalUrl, parsed.hintTitle, adapter);
          item = mapTikhubItem(json, platform, canonicalUrl, parsed.hintTitle);
        } else if (config.provider === 'custom' && config.itemEndpointUrl.length > 0) {
          const json = await resolveCustom('item', canonicalUrl, platform, rawInput, adapter);
          item = mapCustomItem(json, platform, canonicalUrl, parsed.hintTitle);
        } else if (ytdlpPath !== null) {
          const json = await ytdlpJson(canonicalUrl, ytdlpPath);
          item = mapYtdlpItem(json, canonicalUrl);
        } else {
          item = partialItem(
            platform,
            canonicalUrl,
            parsed.hintTitle,
            [
              '受平台风控影响，未配置 TikHub/自定义解析且未检测到 yt-dlp，无法取回完整数据。',
              '可拖入本地视频走 ASR 提取口播，或粘贴口播文本立即拆解。',
            ],
            'none',
          );
        }
      } else {
        const fetched = await safeFetchText(finalUrl, { maxBytes: 3 * 1024 * 1024 });
        const titleMatch =
          /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(fetched.text) ??
          /<title[^>]*>([\s\S]*?)<\/title>/i.exec(fetched.text);
        item = partialItem(
          'web',
          canonicalUrl,
          titleMatch?.[1]?.trim() ?? parsed.hintTitle,
          ['通用网页仅抓取标题等公开信息，指标与逐字稿需专业解析。'],
          'og-meta',
        );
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
          `解析适配器失败：${error instanceof Error ? error.message : '未知错误'}`,
          '可稍后重试，或拖入本地视频/粘贴口播文本继续。',
        ],
        'adapter-error',
      );
    }
  }

  async resolveCreator(rawInput: string): Promise<ResolvedCreatorProfile> {
    const parsed = parseShareText(rawInput);
    if (parsed.url === null) {
      return partialCreator(
        parsed.platform,
        '',
        parsed.hintTitle,
        ['口令中没有可识别 URL。'],
        'none',
      );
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
    const config = this.deps.getConfig();
    const adapter = await this.adapterOptions();
    try {
      if (platform === 'bilibili') {
        const mid = /space\.bilibili\.com\/(\d+)/.exec(finalUrl)?.[1];
        if (mid === undefined) {
          return partialCreator(
            'bilibili',
            finalUrl,
            parsed.hintTitle,
            ['请提供 space.bilibili.com/<mid> 主页链接。'],
            'none',
          );
        }
        return await mapBilibiliCreator(mid);
      }
      if (platform === 'youtube') {
        const channelId = /youtube\.com\/channel\/([A-Za-z0-9_-]+)/.exec(finalUrl)?.[1];
        const apiKey = await this.deps.getYoutubeApiKey();
        if (channelId === undefined) {
          return partialCreator(
            'youtube',
            finalUrl,
            parsed.hintTitle,
            ['请提供 youtube.com/channel/<id> 频道链接（@handle 需要 YouTube Data API）。'],
            'none',
          );
        }
        if (apiKey === undefined || apiKey.length === 0) {
          return partialCreator(
            'youtube',
            finalUrl,
            parsed.hintTitle,
            ['未配置 YouTube Data API Key，无法读取频道粉丝与作品数。'],
            'none',
          );
        }
        const response = await fetch(
          `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&id=${encodeURIComponent(channelId)}&key=${encodeURIComponent(apiKey)}`,
          { signal: AbortSignal.timeout(15_000) },
        );
        const text = await response.text();
        if (!response.ok) {
          throw new MediaDeskError(
            'ERR_PROVIDER_REQUEST',
            `YouTube 频道接口 HTTP ${response.status}`,
          );
        }
        return mapYoutubeCreator(record(JSON.parse(text) as unknown), channelId);
      }
      if (platform === 'douyin' || platform === 'xiaohongshu') {
        if (
          config.provider === 'tikhub' &&
          adapter.tikhubToken !== null &&
          adapter.tikhubToken !== undefined &&
          adapter.tikhubToken.length > 0
        ) {
          const json = await resolveTikhub(
            platform,
            'creator',
            finalUrl,
            parsed.hintTitle,
            adapter,
          );
          return mapTikhubCreator(json, platform, finalUrl, parsed.hintTitle);
        }
        if (config.provider === 'custom' && config.creatorEndpointUrl.length > 0) {
          const json = await resolveCustom('creator', finalUrl, platform, rawInput, adapter);
          return {
            platform,
            kind: 'creator',
            canonicalUrl: finalUrl,
            uid: safeString(json['uid']) || null,
            name: safeString(json['name']) || parsed.hintTitle || '未命名博主',
            avatarUrl: safeString(json['avatarUrl']) || null,
            bio: safeString(json['bio']),
            ipLocation: safeString(json['ipLocation']) || null,
            tags: [],
            metrics: {
              followers: numberOrNull(record(json['metrics'])['followers']),
              totalLikes: numberOrNull(record(json['metrics'])['totalLikes']),
              totalWorks: numberOrNull(record(json['metrics'])['totalWorks']),
            },
            status: 'ok',
            missingHints: [],
            sourceLayer: 'custom',
          };
        }
        return partialCreator(
          platform,
          finalUrl,
          parsed.hintTitle,
          ['未配置 TikHub/自定义博主解析端点，无法自动拉取博主主页数据。'],
          'none',
        );
      }
      return partialCreator(
        platform,
        finalUrl,
        parsed.hintTitle,
        ['当前平台尚未支持博主解析。'],
        'none',
      );
    } catch (error) {
      if (error instanceof SsrfBlockedError) {
        throw error;
      }
      return partialCreator(
        platform,
        finalUrl,
        parsed.hintTitle,
        [error instanceof Error ? error.message : '解析失败'],
        'adapter-error',
      );
    }
  }

  exportBilibiliIdHint(url: string): string | null {
    return extractBilibiliId(url);
  }

  exportYoutubeIdHint(url: string): string | null {
    return extractYoutubeId(url);
  }
}
