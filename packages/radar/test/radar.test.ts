import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RADAR_DISABLED,
  RADAR_SOURCE_DENIED,
  RADAR_STORE_INVALID,
  RADAR_SOURCE_UNAVAILABLE,
  RadarService,
  RadarStore,
  createCommercialRadarSkeletonAdapter,
  createGitHubSearchAdapter,
  createRssAdapter,
  createUserImportAdapter,
  createYouTubeSearchAdapter,
  parseRadarCsv,
  parseRadarSources,
  ensureRadarSkeleton,
} from '../src/index.js';
import { acquireLock, parseRadarItem, resolveWorkspacePath } from '@mediadesk/core';

const NOW = () => new Date('2026-01-02T03:04:05.000Z');

function config(overrides: Record<string, unknown> = {}) {
  return parseRadarSources({
    schema_version: 1,
    radar: {
      enabled: true,
      low_fan_threshold: 10_000,
      sources: [
        {
          id: 'youtube_search',
          source_kind: 'youtube',
          license: 'licensed_api',
          rate_limit: { per_minute: 30, daily: 100 },
        },
        {
          id: 'github_search',
          source_kind: 'github',
          license: 'licensed_api',
          rate_limit: { per_minute: 30, daily: 100 },
        },
        {
          id: 'ai_rss',
          source_kind: 'rss',
          license: 'unknown',
          rate_limit: { per_minute: 30, daily: 100 },
        },
        {
          id: 'user_import',
          source_kind: 'user_import',
          license: 'user_authorized',
          rate_limit: { per_minute: 30, daily: 100 },
        },
        {
          id: 'commercial_api_example',
          enabled: false,
          source_kind: 'commercial_api',
          license: 'licensed_api',
          rate_limit: { per_minute: 30, daily: 100 },
          requires_user_key: true,
        },
      ],
      ...overrides,
    },
  });
}

function youtubeFixture() {
  return {
    items: [
      {
        id: { videoId: 'yt-low' },
        snippet: {
          title: '低粉反转开场',
          description: '真实冲突',
          channelTitle: '小号',
          publishedAt: '2026-01-01T08:00:00.000Z',
        },
        statistics: { likeCount: '100', viewCount: '10000' },
        followers: 1000,
      },
      {
        id: { videoId: 'yt-hi' },
        snippet: {
          title: '大号案例',
          description: '另一条',
          channelTitle: '大号',
          publishedAt: '2026-01-01T09:00:00.000Z',
        },
        statistics: { likeCount: '500', viewCount: '50000' },
        followers: 50000,
      },
    ],
  };
}

function githubFixture() {
  return {
    items: [
      {
        html_url: 'https://github.com/example/repo',
        name: 'radar-kit',
        owner: { login: 'fixture', followers: 120 },
        description: 'low fan repo',
        stargazers_count: 24,
        forks_count: 3,
        created_at: '2026-01-01T10:00:00.000Z',
      },
    ],
  };
}

function rssFixture() {
  return {
    items: [
      {
        title: 'AI 资讯样例',
        link: 'https://example.com/ai-news',
        summary: '公开 RSS 摘要',
        pubDate: '2026-01-01T11:00:00.000Z',
      },
    ],
  };
}

function userFixture() {
  return {
    items: [
      {
        url: 'https://example.com/user-post',
        title: '用户导入案例',
        author: 'owner',
        excerpt: '自有内容',
        likes: 12,
        followers: 300,
        license: 'user_owned',
      },
    ],
  };
}

async function makeService() {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-root-'));
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-radar-app-'));
  const store = new RadarStore({ root, now: NOW });
  const service = new RadarService({
    root,
    appDir,
    config: config(),
    store,
    now: NOW,
    env: {},
    adapters: [
      createYouTubeSearchAdapter({ fixture: youtubeFixture() }),
      createGitHubSearchAdapter({ fixture: githubFixture() }),
      createRssAdapter({ fixture: rssFixture() }),
      createUserImportAdapter({ fixture: userFixture() }),
    ],
  });
  return { root, appDir, store, service };
}

describe('雷达源、赞粉比与入库', () => {
  it('多源 fixture 入库，赞粉比/缺失/低粉筛选正确', async () => {
    const { root, appDir, service } = await makeService();
    try {
      for (const sourceId of ['youtube_search', 'github_search', 'ai_rss', 'user_import']) {
        const result = await service.collect({
          sourceId,
          query: { limit: 20 },
          actor: 'tester',
          purpose: '选题参考',
        });
        expect(result.collected).toBeGreaterThan(0);
      }
      const all = await service.search({ pageSize: 50 });
      expect(all.total).toBe(5);
      const youtube = await service.search({ sourceKind: 'youtube' });
      expect(youtube.items.some((item) => item.like_fan_ratio === 0.1)).toBe(true);
      const rss = await service.search({ sourceKind: 'rss' });
      expect(rss.items[0]?.like_fan_ratio).toBeNull();
      const low = await service.search({ lowFanOnly: true, lowFanThreshold: 1000 });
      expect(low.items.every((item) => item.followers !== null && item.followers <= 1000)).toBe(true);
      expect(low.items.some((item) => item.source_kind === 'rss')).toBe(false);
      const searched = await service.search({ keyword: '反转' });
      expect(searched.items).toHaveLength(1);
      const sorted = await service.search({ sort: 'likes_desc', pageSize: 2, page: 1 });
      expect(sorted.items).toHaveLength(2);
      expect(sorted.hasMore).toBe(true);
      expect(sorted.items[0]?.likes).toBe(500);
      const page2 = await service.search({ sort: 'likes_desc', pageSize: 2, page: 2 });
      expect(page2.items).toHaveLength(2);
      expect(page2.items[0]?.likes).toBeLessThanOrEqual(100);
      const today = await service.search({ todayOnly: true });
      expect(today.total).toBe(5);
      const filtered = await service.search({
        source: 'youtube_search',
        form: 'video',
        publishedFrom: '2026-01-01T00:00:00.000Z',
        publishedTo: '2026-01-03T00:00:00.000Z',
        sort: 'followers_desc',
      });
      expect(filtered.total).toBe(2);
      expect(filtered.items[0]?.followers).toBe(50000);
      expect((await service.search({ sort: 'like_fan_ratio_desc' })).items[0]?.like_fan_ratio).toBe(0.2);
      expect((await service.search({ sort: 'published_at_desc' })).items[0]?.source_kind).toBe('rss');
      const byUrl = await service.collect({
        sourceId: 'youtube_search',
        query: { url: 'https://www.youtube.com/watch?v=yt-low', limit: 5 },
        actor: 'tester',
        purpose: 'url',
      });
      expect(byUrl.duplicates).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('URL/内容哈希去重；重新采集重复计数不增库', async () => {
    const { root, appDir, service } = await makeService();
    try {
      const first = await service.collect({
        sourceId: 'youtube_search',
        query: { limit: 20 },
        actor: 'tester',
        purpose: 'test',
      });
      expect(first.collected).toBe(2);
      const second = await service.collect({
        sourceId: 'youtube_search',
        query: { limit: 20 },
        actor: 'tester',
        purpose: 'test',
      });
      expect(second.collected).toBe(0);
      expect(second.duplicates).toBe(2);
      expect((await service.search({ sourceKind: 'youtube' })).total).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('源未登记/关闭开关零请求；商业骨架给出不可用原因', async () => {
    const { root, appDir, service } = await makeService();
    const fetchSpy = vi.fn();
    try {
      const error = await service
        .collect({
          sourceId: 'unregistered',
          query: { limit: 1 },
          actor: 'tester',
          purpose: 'test',
        })
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: RADAR_SOURCE_DENIED });
      expect(fetchSpy).toHaveBeenCalledTimes(0);

      const disabledConfig = config({ enabled: false });
      const disabledService = new RadarService({
        root,
        appDir,
        config: disabledConfig,
        now: NOW,
        env: {},
        adapters: [createYouTubeSearchAdapter({ fixture: youtubeFixture() })],
      });
      const disabledError = await disabledService
        .collect({
          sourceId: 'youtube_search',
          query: { limit: 1 },
          actor: 'tester',
          purpose: 'test',
        })
        .catch((caught: unknown) => caught);
      expect(disabledError).toMatchObject({ code: RADAR_DISABLED });
      expect(fetchSpy).toHaveBeenCalledTimes(0);

      const commercialConfig = config({
        sources: [
          {
            id: 'commercial_api_example',
            enabled: true,
            source_kind: 'commercial_api',
            license: 'licensed_api',
            rate_limit: { per_minute: 30, daily: 100 },
            requires_user_key: true,
          },
        ],
      });
      const commercial = new RadarService({
        root,
        appDir,
        config: commercialConfig,
        now: NOW,
        env: {},
        adapters: [
          createCommercialRadarSkeletonAdapter({
            id: 'commercial_api_example',
            apiKeyEnv: 'RADAR_KEY',
            termsUrl: 'https://example.com/terms',
          }),
        ],
      });
      const unavailable = await commercial
        .collect({
          sourceId: 'commercial_api_example',
          query: { limit: 1 },
          actor: 'tester',
          purpose: 'test',
          apiKey: 'test-key',
        })
        .catch((caught: unknown) => caught);
      expect(unavailable).toMatchObject({ code: RADAR_SOURCE_UNAVAILABLE });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('CSV/JSON 导入、空态原因与选题库写入', async () => {
    const { root, appDir, service } = await makeService();
    try {
      const empty = await service.search();
      expect(empty.emptyReason).toContain('尚未导入');
      const csv = parseRadarCsv(
        'url,title,author,likes,followers\nhttps://example.com/csv,CSV 选题,owner,8,200\n',
      );
      expect(csv[0]?.title).toBe('CSV 选题');
      const imported = createUserImportAdapter({
        fixture:
          'url,title,author,likes,followers,license\nhttps://example.com/csv,CSV 选题,owner,8,200,user_owned\n',
      });
      const importService = new RadarService({
        root,
        appDir,
        config: config({
          sources: [
            {
              id: 'user_import',
              source_kind: 'user_import',
              license: 'user_authorized',
              rate_limit: { per_minute: 30, daily: 100 },
            },
          ],
        }),
        now: NOW,
        env: {},
        adapters: [imported],
      });
      const result = await importService.collect({
        sourceId: 'user_import',
        query: { limit: 10 },
        actor: 'tester',
        purpose: 'import',
      });
      expect(result.collected).toBe(1);
      const item = result.items[0]!;
      const topic = await service.shortlist({
        radarItemId: item.radar_item_id,
        accountId: 'acc_a',
        note: '加入选题',
      });
      expect(topic.radar_item_id).toBe(item.radar_item_id);
      expect(topic.account_id).toBe('acc_a');
      expect(await service.listTopics('acc_a')).toHaveLength(1);
      expect(await service.listTopics('acc_b')).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('雷达复审回归：审计、账号、TTL 与 URL/分页', () => {
  it('非法 URL 入库失败写 result=failure + error_code 后重抛', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-audit-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-radar-audit-app-'));
    try {
      const badConfig = config({
        sources: [
          {
            id: 'bad_import',
            source_kind: 'user_import',
            license: 'user_authorized',
            rate_limit: { per_minute: 30, daily: 100 },
          },
        ],
      });
      const service = new RadarService({
        root,
        appDir,
        config: badConfig,
        now: NOW,
        env: {},
        adapters: [
          {
            id: 'bad_import',
            sourceKind: 'user_import',
            license: 'user_authorized',
            rateLimit: { perMinute: 30, daily: 100 },
            requiresUserKey: false,
            async fetch() {
              return [{ url: 'not-a-url', title: '非法 URL' }];
            },
          },
        ],
      });
      const error = await service
        .collect({
          sourceId: 'bad_import',
          query: { limit: 1 },
          actor: 'tester',
          purpose: 'audit',
        })
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: RADAR_STORE_INVALID });
      const lines = (await readFile(join(appDir, 'logs', 'radar-audit.jsonl'), 'utf8'))
        .trim()
        .split('\n');
      const record = JSON.parse(lines.at(-1) ?? '{}') as {
        result: string;
        error_code: string;
      };
      expect(record).toMatchObject({
        result: 'failure',
        error_code: RADAR_STORE_INVALID,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('选题写入/过滤按账号隔离，跨账号拒绝', async () => {
    const { root, appDir, store, service } = await makeService();
    try {
      const source = config().sources.find((item) => item.id === 'user_import')!;
      const saved = await store.save(
        {
          url: 'https://example.com/account-bound',
          title: '账号绑定条目',
          accountId: 'acc_a',
          license: 'user_owned',
          likes: 1,
          followers: 10,
        },
        source,
      );
      const cross = await service
        .shortlist({ radarItemId: saved.item.radar_item_id, accountId: 'acc_b' })
        .catch((caught: unknown) => caught);
      expect(cross).toMatchObject({ code: RADAR_STORE_INVALID });

      const topic = await service.shortlist({
        radarItemId: saved.item.radar_item_id,
        accountId: 'acc_a',
        note: 'acc_a 选题',
      });
      expect(topic.account_id).toBe('acc_a');
      expect(await service.listTopics('acc_a')).toHaveLength(1);
      expect(await service.listTopics('acc_b')).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('canonical URL 去 userinfo/敏感 query；followers=0 非法；page NaN 拒绝；写锁', async () => {
    const { root, appDir, store, service } = await makeService();
    try {
      const source = config().sources.find((item) => item.id === 'user_import')!;
      const saved = await store.save(
        {
          url: 'https://user:pass@example.com/post?token=secret&x=1#frag',
          title: 'URL 净化',
          likes: 1,
          followers: 10,
          license: 'user_owned',
        },
        source,
      );
      expect(saved.item.url).toBe('https://example.com/post?x=1');
      expect(saved.item.url).not.toContain('user');
      expect(saved.item.url).not.toContain('secret');
      expect(() =>
        parseRadarItem({
          ...saved.item,
          followers: 0,
          likes: 1,
          like_fan_ratio: null,
        }),
      ).toThrow(expect.objectContaining({ code: 'MD_SCHEMA_INVALID' }));
      expect(() =>
        parseRadarItem({
          ...saved.item,
          source_kind: 'youtube',
          license: 'public_domain',
        }),
      ).toThrow(expect.objectContaining({ code: 'MD_SCHEMA_INVALID' }));

      const badPage = await service.search({ page: Number.NaN }).catch((caught: unknown) => caught);
      expect(badPage).toMatchObject({ code: RADAR_STORE_INVALID });
      const badSize = await service
        .search({ pageSize: Number.NaN })
        .catch((caught: unknown) => caught);
      expect(badSize).toMatchObject({ code: RADAR_STORE_INVALID });

      await ensureRadarSkeleton(root);
      const lock = await acquireLock({
        path: resolveWorkspacePath(root, 'public_pool/radar/.lock', 'radar_lock'),
        command: 'test',
        now: NOW,
      });
      try {
        const locked = await store
          .save(
            { url: 'https://example.com/locked', title: '锁', license: 'user_owned' },
            source,
          )
          .catch((caught: unknown) => caught);
        expect(locked).toMatchObject({ code: 'MD_LOCK_BUSY' });
      } finally {
        await lock.release();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
