import { radarError, RADAR_FETCH_FAILED } from './errors.js';
import type {
  RadarAdapterQuery,
  RadarLicense,
  RadarRawItem,
  RadarRateLimit,
  RadarSourceAdapter,
  RadarSourceKind,
} from './types.js';

const HTTP_URL = /^https?:\/\/[^\s]+$/;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function itemsOf(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  const record = asRecord(value);
  return Array.isArray(record['items']) ? record['items'] : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function numberOrNull(value: unknown): number | null {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0
    ? Math.round(number)
    : null;
}

function firstText(item: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = text(item[key]);
    if (value.length > 0) {
      return value;
    }
  }
  return '';
}

function firstNumber(item: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = numberOrNull(item[key]);
    if (value !== null) {
      return value;
    }
  }
  return null;
}

function filterQuery(items: RadarRawItem[], query: RadarAdapterQuery): RadarRawItem[] {
  if (query.url !== undefined) {
    return items.filter((item) => item.url === query.url).slice(0, query.limit);
  }
  const keyword = query.keyword?.toLowerCase();
  return items
    .filter(
      (item) =>
        keyword === undefined ||
        item.title.toLowerCase().includes(keyword) ||
        item.author?.toLowerCase().includes(keyword) ||
        item.excerpt?.toLowerCase().includes(keyword),
    )
    .slice(0, query.limit);
}

function baseAdapter(
  id: string,
  sourceKind: RadarSourceKind,
  license: RadarLicense,
  rateLimit: RadarRateLimit,
  items: RadarRawItem[],
  requiresUserKey = false,
): RadarSourceAdapter {
  return {
    id,
    sourceKind,
    license,
    rateLimit,
    requiresUserKey,
    async fetch(query) {
      return filterQuery(items, query);
    },
  };
}

export interface FixtureAdapterOptions {
  id?: string;
  license?: RadarLicense;
  rateLimit?: RadarRateLimit;
  fixture?: unknown;
}

export function normalizeYouTubeFixture(value: unknown): RadarRawItem[] {
  return itemsOf(value).flatMap((entry) => {
    const item = asRecord(entry);
    const snippet = asRecord(item['snippet']);
    const statistics = asRecord(item['statistics']);
    const id = asRecord(item['id']);
    const videoId = text(id['videoId']) || text(item['videoId']);
    const url =
      text(item['url']) ||
      (videoId.length > 0 ? `https://www.youtube.com/watch?v=${videoId}` : '');
    const title = firstText(item, ['title']) || text(snippet['title']);
    if (!HTTP_URL.test(url) || title.length === 0) {
      return [];
    }
    return [{
      url,
      title,
      author: firstText(item, ['author']) || text(snippet['channelTitle']),
      excerpt: firstText(item, ['excerpt']) || text(snippet['description']),
      followers: firstNumber(item, ['followers', 'subscriberCount', 'subscriber_count']),
      likes:
        firstNumber(item, ['likes', 'likeCount', 'like_count']) ??
        numberOrNull(statistics['likeCount']),
      saves: firstNumber(item, ['saves', 'saveCount']),
      plays:
        firstNumber(item, ['plays', 'viewCount', 'view_count']) ??
        numberOrNull(statistics['viewCount']),
      publishedAt:
        firstText(item, ['publishedAt', 'published_at']) ||
        text(snippet['publishedAt']) ||
        null,
      tags: Array.isArray(item['tags'])
        ? item['tags'].filter((tag): tag is string => typeof tag === 'string')
        : [],
      form: 'video',
    } satisfies RadarRawItem];
  });
}

export function normalizeGitHubFixture(value: unknown): RadarRawItem[] {
  return itemsOf(value).flatMap((entry) => {
    const item = asRecord(entry);
    const owner = asRecord(item['owner']);
    const url = text(item['html_url']) || text(item['url']);
    const title = firstText(item, ['title', 'name', 'full_name']);
    if (!HTTP_URL.test(url) || title.length === 0) {
      return [];
    }
    return [{
      url,
      title,
      author: firstText(item, ['author']) || text(owner['login']),
      excerpt: firstText(item, ['excerpt', 'description']),
      followers:
        firstNumber(item, ['followers', 'owner_followers']) ??
        firstNumber(owner, ['followers', 'followers_count']),
      likes: firstNumber(item, ['likes', 'stargazers_count', 'stars']),
      saves: firstNumber(item, ['saves', 'forks_count']),
      plays: firstNumber(item, ['plays']),
      publishedAt: firstText(item, ['published_at', 'created_at', 'updated_at']) || null,
      tags: [
        ...(Array.isArray(item['topics'])
          ? item['topics'].filter((tag): tag is string => typeof tag === 'string')
          : []),
        ...(Array.isArray(item['tags'])
          ? item['tags'].filter((tag): tag is string => typeof tag === 'string')
          : []),
      ],
      form: 'repository',
    } satisfies RadarRawItem];
  });
}

export function normalizeRssFixture(value: unknown): RadarRawItem[] {
  return itemsOf(value).flatMap((entry) => {
    const item = asRecord(entry);
    const url = firstText(item, ['url', 'link']);
    const title = firstText(item, ['title', 'name']);
    if (!HTTP_URL.test(url) || title.length === 0) {
      return [];
    }
    return [{
      url,
      title,
      author: firstText(item, ['author', 'creator']),
      excerpt: firstText(item, ['excerpt', 'summary', 'description', 'contentSnippet']),
      followers: firstNumber(item, ['followers']),
      likes: firstNumber(item, ['likes']),
      saves: firstNumber(item, ['saves']),
      plays: firstNumber(item, ['plays']),
      publishedAt: firstText(item, ['published_at', 'publishedAt', 'pubDate']) || null,
      tags: Array.isArray(item['tags'])
        ? item['tags'].filter((tag): tag is string => typeof tag === 'string')
        : [],
      form: 'article',
    } satisfies RadarRawItem];
  });
}

/** 简洁 CSV（支持双引号转义）；列名使用 radar_item 字段。 */
export function parseRadarCsv(csv: string): Record<string, string>[] {
  const lines = csv
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) {
    return [];
  }
  const parseLine = (line: string): string[] => {
    const values: string[] = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index] as string;
      if (character === '"') {
        if (quoted && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (character === ',' && !quoted) {
        values.push(current);
        current = '';
      } else {
        current += character;
      }
    }
    values.push(current);
    return values;
  };
  const header = parseLine(lines[0] as string).map((value) => value.trim());
  return lines.slice(1).map((line) => {
    const values = parseLine(line);
    return Object.fromEntries(header.map((key, index) => [key, values[index]?.trim() ?? '']));
  });
}

export function normalizeUserImport(
  value: unknown,
  license: RadarLicense = 'unknown',
): RadarRawItem[] {
  const records = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? parseRadarCsv(value)
      : itemsOf(value);
  const allowed: RadarLicense[] = [
    'public_domain',
    'licensed_api',
    'user_owned',
    'user_authorized',
    'unknown',
  ];
  return records.flatMap((entry) => {
    const item = asRecord(entry);
    const url = firstText(item, ['url', 'canonical_url']);
    const title = firstText(item, ['title']);
    if (!HTTP_URL.test(url) || title.length === 0) {
      return [];
    }
    const rawLicense = firstText(item, ['license']);
    return [{
      url,
      title,
      author: firstText(item, ['author']),
      excerpt: firstText(item, ['excerpt', 'summary', 'description']),
      followers: firstNumber(item, ['followers']),
      likes: firstNumber(item, ['likes']),
      saves: firstNumber(item, ['saves']),
      plays: firstNumber(item, ['plays']),
      publishedAt: firstText(item, ['published_at', 'publishedAt']) || null,
      tags: Array.isArray(item['tags'])
        ? item['tags'].filter((tag): tag is string => typeof tag === 'string')
        : firstText(item, ['tags']).split(',').map((tag) => tag.trim()).filter(Boolean),
      license: allowed.includes(rawLicense as RadarLicense)
        ? (rawLicense as RadarLicense)
        : license,
      form: 'post',
    } satisfies RadarRawItem];
  });
}

export function createYouTubeSearchAdapter(
  options: FixtureAdapterOptions = {},
): RadarSourceAdapter {
  return baseAdapter(
    options.id ?? 'youtube_search',
    'youtube',
    options.license ?? 'public_domain',
    options.rateLimit ?? { perMinute: 6, daily: 60 },
    normalizeYouTubeFixture(options.fixture),
  );
}

export function createGitHubSearchAdapter(
  options: FixtureAdapterOptions = {},
): RadarSourceAdapter {
  return baseAdapter(
    options.id ?? 'github_search',
    'github',
    options.license ?? 'public_domain',
    options.rateLimit ?? { perMinute: 10, daily: 100 },
    normalizeGitHubFixture(options.fixture),
  );
}

export function createRssAdapter(options: FixtureAdapterOptions = {}): RadarSourceAdapter {
  return baseAdapter(
    options.id ?? 'ai_rss',
    'rss',
    options.license ?? 'public_domain',
    options.rateLimit ?? { perMinute: 6, daily: 60 },
    normalizeRssFixture(options.fixture),
  );
}

export function createUserImportAdapter(
  options: FixtureAdapterOptions = {},
): RadarSourceAdapter {
  return baseAdapter(
    options.id ?? 'user_import',
    'user_import',
    options.license ?? 'user_authorized',
    options.rateLimit ?? { perMinute: 60, daily: 1000 },
    normalizeUserImport(options.fixture, options.license ?? 'user_authorized'),
  );
}

export interface CommercialRadarSkeletonOptions {
  id: string;
  apiKeyEnv: string;
  termsUrl: string;
}

/** 商业 API 仅骨架，默认关闭；不发请求。 */
export function createCommercialRadarSkeletonAdapter(
  options: CommercialRadarSkeletonOptions,
): RadarSourceAdapter {
  return {
    id: options.id,
    sourceKind: 'commercial_api',
    license: 'licensed_api',
    rateLimit: { perMinute: 2, daily: 20 },
    requiresUserKey: true,
    async fetch() {
      throw radarError(RADAR_FETCH_FAILED, '商业雷达 API 未接入', {
        remediation: `需要 ${options.apiKeyEnv}、ToS 与费用确认（${options.termsUrl}）`,
        details: { sourceId: options.id, reason: 'commercial_skeleton' },
      });
    },
  };
}