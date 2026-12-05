import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RadarData } from '../src/main/radar.js';

const NOW = () => new Date('2026-01-02T03:04:05.000Z');

async function seed(root: string, items: Array<Record<string, unknown>>): Promise<void> {
  const dir = join(root, 'public_pool', 'radar', 'items');
  await mkdir(dir, { recursive: true });
  for (const item of items) {
    await writeFile(join(dir, `${String(item['radar_item_id'])}.json`), JSON.stringify(item), 'utf8');
  }
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(
    join(root, 'config', 'radar_sources.json'),
    JSON.stringify({
      schema_version: 1,
      radar: {
        enabled: true,
        low_fan_threshold: 5000,
        sources: [
          {
            id: 'youtube_search',
            source_kind: 'youtube',
            license: 'licensed_api',
            rate_limit: { per_minute: 6, daily: 60 },
          },
          {
            id: 'user_import',
            source_kind: 'user_import',
            license: 'user_authorized',
            rate_limit: { per_minute: 60, daily: 1000 },
          },
          {
            id: 'commercial_api_example',
            enabled: false,
            source_kind: 'commercial_api',
            license: 'licensed_api',
            rate_limit: { per_minute: 2, daily: 20 },
            requires_user_key: true,
          },
        ],
      },
    }),
    'utf8',
  );
}

function item(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    schema_version: 1,
    radar_item_id: 'r_11111111',
    source: 'youtube_search',
    source_kind: 'youtube',
    form: 'video',
    url: 'https://example.com/a',
    author: '小号',
    title: '低粉开场案例',
    excerpt: '冲突',
    followers: 1000,
    likes: 100,
    saves: 5,
    plays: 10_000,
    like_fan_ratio: 0.1,
    published_at: '2026-01-01T08:00:00.000Z',
    tags: ['案例'],
    license: 'licensed_api',
    status: 'new',
    imported_at: '2026-01-02T01:00:00.000Z',
    ttl_expires_at: '2026-02-01T03:04:05.000Z',
    raw_hash: 'a'.repeat(64),
    content_hash: 'b'.repeat(64),
    ...overrides,
  };
}

describe('desktop radar 数据层封装', () => {
  it('搜索/筛选/排序/分页/今日新增/赞粉比 N/A', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-ui-'));
    try {
      await seed(root, [
        item({}),
        item({
          radar_item_id: 'r_22222222',
          source: 'user_import',
          source_kind: 'user_import',
          form: 'post',
          url: 'https://example.com/b',
          title: '用户导入案例',
          followers: 300,
          likes: 12,
          like_fan_ratio: 0.04,
          license: 'user_owned',
        }),
        item({
          radar_item_id: 'r_33333333',
          source: 'user_import',
          source_kind: 'user_import',
          form: 'post',
          url: 'https://example.com/c',
          title: 'RSS 无粉丝',
          followers: null,
          likes: null,
          like_fan_ratio: null,
          source_kind: 'rss',
          source: 'ai_rss',
          license: 'unknown',
          tags: ['资讯'],
        }),
      ]);
      const radar = await RadarData.create({ root, env: {}, now: NOW });
      const config = radar.configDto();
      expect(config.lowFanThreshold).toBe(5000);
      expect(config.sources.find((entry) => entry.id === 'commercial_api_example')?.status).toBe(
        'commercial_disabled',
      );
      expect(config.sources.find((entry) => entry.id === 'user_import')?.status).toBe('ready');

      const all = await radar.search({ page: 1, pageSize: 10 });
      expect(all.total).toBe(3);
      expect(all.todayCount).toBe(3);
      expect(all.items.find((entry) => entry.radarItemId === 'r_33333333')?.likeFanRatio).toBeNull();
      expect(all.items.find((entry) => entry.radarItemId === 'r_11111111')?.likeFanRatio).toBe(0.1);

      const low = await radar.search({ lowFanOnly: true, page: 1, pageSize: 10 });
      expect(low.items.every((entry) => entry.followers !== null && entry.followers <= 5000)).toBe(true);
      expect(low.items.some((entry) => entry.radarItemId === 'r_33333333')).toBe(false);

      const sorted = await radar.search({ sort: 'likes_desc', page: 1, pageSize: 2 });
      expect(sorted.items).toHaveLength(2);
      expect(sorted.hasMore).toBe(true);
      expect(sorted.items[0]?.likes).toBe(100);

      const page2 = await radar.search({ sort: 'likes_desc', page: 2, pageSize: 2 });
      expect(page2.items).toHaveLength(1);
      expect(page2.hasMore).toBe(false);

      const keyword = await radar.search({ keyword: '开场', page: 1, pageSize: 10 });
      expect(keyword.total).toBe(1);

      const byKind = await radar.search({ sourceKind: 'user_import', page: 1, pageSize: 10 });
      expect(byKind.total).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('选题加入/列表/删除与跨账号隔离', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-ui-'));
    try {
      await seed(root, [item({})]);
      const radar = await RadarData.create({ root, env: {}, now: NOW });
      const topic = await radar.addTopic({
        accountId: 'acc_a',
        radarItemId: 'r_11111111',
        note: '选题备注',
      });
      expect(topic).toMatchObject({ accountId: 'acc_a', radarItemId: 'r_11111111', note: '选题备注' });
      expect(await radar.listTopics('acc_a')).toHaveLength(1);
      expect(await radar.listTopics('acc_b')).toHaveLength(0);

      const removed = await radar.removeTopic('acc_a', 'r_11111111');
      expect(removed.topicId).toBe('r_11111111');
      expect(await radar.listTopics('acc_a')).toHaveLength(0);
      await expect(radar.removeTopic('acc_b', 'r_11111111')).rejects.toMatchObject({
        code: 'MD_RADAR_NOT_FOUND',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('CSV：UTF-8 BOM、固定列、空值 N/A，无正文/成片', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-ui-'));
    try {
      await seed(root, [
        item({}),
        item({
          radar_item_id: 'r_44444444',
          source: 'ai_rss',
          source_kind: 'rss',
          form: 'article',
          url: 'https://example.com/rss',
          title: 'RSS 条目',
          followers: null,
          likes: null,
          saves: null,
          plays: null,
          like_fan_ratio: null,
          license: 'unknown',
        }),
      ]);
      const radar = await RadarData.create({ root, env: {}, now: NOW });
      const csv = await radar.exportCsv({ page: 1, pageSize: 10 });
      expect(csv.filename).toMatch(/^radar-\d{4}-\d{2}-\d{2}\.csv$/);
      expect(csv.content.charCodeAt(0)).toBe(0xfeff);
      const lines = csv.content.replace(/^\uFEFF/, '').trim().split('\n');
      expect(lines[0]).toBe(
        'radar_item_id,source,source_kind,form,url,author,title,followers,likes,saves,plays,like_fan_ratio,published_at,imported_at,license',
      );
      expect(lines).toHaveLength(3);
      expect(lines[2]).toContain('"N/A"');
      expect(csv.content).not.toContain('正文');
      expect(csv.content).not.toContain('成片');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺配置给出错误态，不抛裸异常', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-ui-'));
    try {
      const radar = await RadarData.create({ root, env: {}, now: NOW });
      const config = radar.configDto();
      expect(config.sources).toEqual([]);
      expect(config.error?.code).toBe('MD_RADAR_CONFIG');
      const empty = await radar.search({ page: 1, pageSize: 10 });
      expect(empty.total).toBe(0);
      expect(empty.emptyReason).toContain('尚未导入');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});


describe('B3 CSV 截断元数据', () => {
  it('150 条命中时导出前 100 条并标记 truncated', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-radar-ui-'));
    try {
      const items = Array.from({ length: 150 }, (_, index) =>
        item({
          radar_item_id: `r_${String(index).padStart(8, '0')}`,
          url: `https://example.com/${index}`,
          title: `条目 ${index}`,
        }),
      );
      await seed(root, items);
      const radar = await RadarData.create({ root, env: {}, now: NOW });
      const csv = await radar.exportCsv({ page: 1, pageSize: 100 });
      expect(csv.rows).toBe(100);
      expect(csv.total).toBe(150);
      expect(csv.truncated).toBe(true);
      const lines = csv.content.replace(String.fromCharCode(0xfeff), '').trim().split(String.fromCharCode(10));
      expect(lines).toHaveLength(101);
      expect(csv.content).toContain('条目 0');
      expect(csv.content).not.toContain('条目 149');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
