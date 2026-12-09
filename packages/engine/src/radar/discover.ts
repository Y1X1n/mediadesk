import { readFile } from 'node:fs/promises';
import { assertSafeUrl, safeFetch } from '../infra/ssrf.js';
import type { ResolvedContentItem } from '../resolver/share.js';

export const DISCOVER_COLUMNS = [
  { key: 'douyin', label: '抖音爆款' },
  { key: 'xiaohongshu', label: '小红书爆款' },
  { key: 'github', label: 'GitHub 项目' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'checklist', label: '清单类视频' },
  { key: 'aigc', label: 'AIGC' },
  { key: 'zhishi', label: '知识大赏' },
  { key: 'lowfan', label: '低粉高赞' },
] as const;

export type DiscoverColumnKey = (typeof DISCOVER_COLUMNS)[number]['key'];

interface GithubRepo {
  id?: number;
  full_name?: string;
  html_url?: string;
  description?: string | null;
  stargazers_count?: number;
  forks_count?: number;
  owner?: { login?: string };
}

export function mapGithubRepos(json: unknown): Array<{
  sourceItemId: string;
  title: string;
  url: string;
  author: string;
  description: string;
  likes: number | null;
  collects: number | null;
}> {
  if (typeof json !== 'object' || json === null) {
    return [];
  }
  const items = (json as { items?: unknown }).items;
  if (!Array.isArray(items)) {
    return [];
  }
  const mapped: Array<{
    sourceItemId: string;
    title: string;
    url: string;
    author: string;
    description: string;
    likes: number | null;
    collects: number | null;
  }> = [];
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) {
      continue;
    }
    const repo = raw as GithubRepo;
    if (typeof repo.full_name !== 'string' || typeof repo.html_url !== 'string') {
      continue;
    }
    mapped.push({
      sourceItemId: repo.id === undefined ? repo.html_url : String(repo.id),
      title: repo.full_name,
      url: repo.html_url,
      author: repo.owner?.login ?? '',
      description: repo.description ?? '',
      likes: typeof repo.stargazers_count === 'number' ? Math.round(repo.stargazers_count) : null,
      collects: typeof repo.forks_count === 'number' ? Math.round(repo.forks_count) : null,
    });
  }
  return mapped;
}

export async function fetchGithubRepos(
  fetchImpl: typeof fetch,
  days = 14,
): Promise<{ items: ReturnType<typeof mapGithubRepos>; status: number }> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const url = `https://api.github.com/search/repositories?q=created:%3E=${since}+stars:%3E=50&sort=stars&order=desc&per_page=30`;
  await assertSafeUrl(url);
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'MediaDesk/5.0',
    },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GitHub API 失败：HTTP ${response.status}`);
  }
  return { items: mapGithubRepos(JSON.parse(text) as unknown), status: response.status };
}

export interface DiscoverSyncResult {
  column: DiscoverColumnKey;
  fetched: number;
  inserted: number;
  updated: number;
  note: string;
}

export function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function buildMaterialsCsv(
  rows: Array<{
    platform: string;
    title: string;
    author: string;
    url: string | null;
    views: number | null;
    likes: number | null;
    collects: number | null;
    comments: number | null;
    shares: number | null;
    fans: number | null;
    publishedAt: string | null;
  }>,
): string {
  const header = '平台,标题,作者,链接,播放,点赞,收藏,评论,转发,粉丝,发布时间';
  const lines = rows.map((row) =>
    [
      row.platform,
      row.title,
      row.author,
      row.url ?? '',
      row.views ?? '',
      row.likes ?? '',
      row.collects ?? '',
      row.comments ?? '',
      row.shares ?? '',
      row.fans ?? '',
      row.publishedAt ?? '',
    ]
      .map((cell) => csvEscape(String(cell)))
      .join(','),
  );
  return [header, ...lines].join('\n');
}

export interface ResolveSaveRow {
  platform: string;
  category: string;
  title: string;
  author: string;
  url: string;
  coverUrl: string | null;
  durationSec: number | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  fans: number | null;
  contentText: string;
  transcript: string | null;
  transcriptSource: string | null;
}

export function resolvedItemToRow(item: ResolvedContentItem): ResolveSaveRow {
  return {
    platform: item.platform,
    category: item.platform === 'wechat' ? '公众号' : '发现素材',
    title: item.title,
    author: item.author,
    url: item.canonicalUrl,
    coverUrl: item.coverUrl,
    durationSec: item.durationSec,
    views: item.metrics.views,
    likes: item.metrics.likes,
    collects: item.metrics.collects,
    comments: item.metrics.comments,
    shares: item.metrics.shares,
    fans: item.metrics.fans,
    contentText: item.transcript ?? item.description,
    transcript: item.transcript,
    transcriptSource: item.transcriptSource,
  };
}

export async function readTextFileLimited(
  path: string,
  maxBytes = 10 * 1024 * 1024,
): Promise<string> {
  const buffer = await readFile(path);
  if (buffer.byteLength > maxBytes) {
    throw new Error('文件超过 10MB。');
  }
  return buffer.toString('utf8');
}

export { safeFetch };
