import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AccountsService } from '../src/accounts/service.js';
import { HotspotService, titleHash } from '../src/hotspot/service.js';
import { scoreRelevance, tokenizePersona } from '../src/hotspot/relevance.js';
import {
  parseBaiduHot,
  parseBilibiliPopular,
  parseDouyinHot,
  parseGithubTrending,
  parseHackerNewsItem,
  parseKr36Feed,
  parseWeiboHot,
  parseZhihuHot,
} from '../src/hotspot/parsers.js';
import { BUILTIN_FRAMEWORKS } from '../src/frameworks/builtins.js';
import type { CopyFramework } from '../src/frameworks/schema.js';
import type { FrameworksService } from '../src/frameworks/service.js';
import type { ModelRegistry } from '../src/pi/models.js';
import { openDatabase, runMigrations, type Db } from '../src/storage/db.js';
import { Workspace } from '../src/storage/workspace.js';
import type { HotspotConfig } from '../src/hotspot/types.js';
import type { HotspotAdapter } from '../src/hotspot/adapters.js';

const SAMPLE_RSS = `<?xml version="1.0"?><rss><channel>
  <item><title>36氪：AI 剪辑工具融资</title><link>https://36kr.com/p/1</link><description>融资快讯</description><pubDate>2026-12-10T08:00:00Z</pubDate></item>
  <item><title>36氪：门店数字化</title><link>https://36kr.com/p/2</link><description>门店快讯</description><pubDate>2026-12-10T09:00:00Z</pubDate></item>
</channel></rss>`;

let root: string;
let db: Db;
let accounts: AccountsService;
let service: HotspotService;
let config: HotspotConfig;

function frameworkFixtures(): CopyFramework[] {
  const now = new Date().toISOString();
  return BUILTIN_FRAMEWORKS.map((framework) => ({
    ...framework,
    isBuiltin: true,
    sourceRefId: null,
    usageCount: 0,
    createdAt: now,
    updatedAt: now,
  }));
}

function fakeModels(report: unknown): ModelRegistry {
  const message = {
    role: 'assistant',
    content: [{ type: 'text', text: JSON.stringify(report) }],
    api: 'test',
    provider: 'test',
    model: 'test',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
  return {
    resolveWithFallback: async () => ({ provider: 'test', id: 'test' }),
    models: { completeSimple: async () => message },
  } as unknown as ModelRegistry;
}

function buildService(
  adapters: Record<string, HotspotAdapter>,
  models: ModelRegistry,
): HotspotService {
  return new HotspotService(
    db,
    accounts,
    { list: () => frameworkFixtures() } as unknown as FrameworksService,
    models,
    () => config,
    (next) => {
      config = next;
    },
    adapters,
  );
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-hotspot-'));
  const workspace = new Workspace(root);
  await workspace.ensureLayout();
  db = openDatabase(join(root, 'mediadesk.db'));
  runMigrations(db);
  accounts = new AccountsService(db, workspace);
  config = { intervalMinutes: 0, keywords: ['AI'] };
});

afterAll(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('8 源热榜解析器', () => {
  test('抖音/B站/微博/知乎/百度/GitHub/HN/36氪 全部解析', () => {
    const douyin = parseDouyinHot({
      data: { word_list: [{ word: 'AI 剪辑', hot_value: 999000, position: 1 }] },
    });
    expect(douyin[0]?.title).toBe('AI 剪辑');
    expect(douyin[0]?.hotScoreNum).toBe(999000);
    expect(douyin[0]?.url).toContain('douyin.com/search');

    const bili = parseBilibiliPopular({
      data: {
        list: [
          {
            title: '门店引流实测',
            bvid: 'BV1xx411c7mD',
            short_link_v2: 'https://b23.tv/abc',
            desc: '真实复盘',
            owner: { name: 'UP主' },
            stat: { view: 88000 },
          },
        ],
      },
    });
    expect(bili[0]?.url).toBe('https://b23.tv/abc');
    expect(bili[0]?.hotScoreNum).toBe(88000);

    const weibo = parseWeiboHot({
      data: { realtime: [{ word: '热搜词', num: 123456, rank: 2, note: '备注' }] },
    });
    expect(weibo[0]?.rank).toBe(2);
    expect(weibo[0]?.url).toContain('s.weibo.com');

    const zhihu = parseZhihuHot({
      data: [
        {
          target: {
            title: '如何做门店引流？',
            excerpt: '摘要',
            link: { url: 'https://www.zhihu.com/question/1' },
          },
          detail_text: '1234 万热度',
        },
      ],
    });
    expect(zhihu[0]?.hotScoreNum).toBe(12340000);
    expect(zhihu[0]?.url).toBe('https://www.zhihu.com/question/1');

    const baidu = parseBaiduHot({
      data: { cards: [{ content: [{ word: '百度热搜词', hotScore: 500000, index: 3 }] }] },
    });
    expect(baidu[0]?.rank).toBe(3);
    expect(baidu[0]?.hotScoreNum).toBe(500000);

    const github = parseGithubTrending({
      items: [
        {
          full_name: 'owner/repo',
          html_url: 'https://github.com/owner/repo',
          description: 'AI tool',
          stargazers_count: 1200,
          forks_count: 80,
          language: 'TypeScript',
        },
      ],
    });
    expect(github[0]?.title).toBe('owner/repo');
    expect(github[0]?.hotScoreText).toContain('1200 stars');

    const hn = parseHackerNewsItem(
      { id: 1, title: 'HN Story', score: 99, url: 'https://example.com' },
      1,
    );
    expect(hn?.hotScoreNum).toBe(99);
    expect(hn?.rank).toBe(1);

    const kr = parseKr36Feed(SAMPLE_RSS, '2026-12-10T00:00:00Z');
    expect(kr).toHaveLength(2);
    expect(kr[0]?.url).toBe('https://36kr.com/p/1');
  });
});

describe('热点去重、排名变化与单源失败隔离', () => {
  test('title_hash 忽略大小写/标点，重复刷新更新排名并保留 first_seen', async () => {
    const firstSeen = new Map<string, string>();
    let round = 0;
    const adapters: Record<string, HotspotAdapter> = {
      douyin_hot: async () => {
        round += 1;
        return round === 1
          ? [
              {
                title: 'B 热点',
                url: 'https://example.com/b',
                summary: '',
                hotScoreText: '900',
                hotScoreNum: 900,
                rank: 1,
              },
              {
                title: 'AI 门店引流',
                url: 'https://example.com/a',
                summary: 'AI 门店',
                hotScoreText: '800',
                hotScoreNum: 800,
                rank: 2,
              },
            ]
          : [
              {
                title: 'AI 门店引流！',
                url: 'https://example.com/a',
                summary: 'AI 门店',
                hotScoreText: '950',
                hotScoreNum: 950,
                rank: 1,
              },
              {
                title: 'C 新热点',
                url: 'https://example.com/c',
                summary: '',
                hotScoreText: '700',
                hotScoreNum: 700,
                rank: 2,
              },
            ];
      },
    };
    service = buildService(adapters, fakeModels({ angles: [] }));
    service.ensureSources();
    const first = await service.refresh(['src-douyin']);
    expect(first[0]?.inserted).toBe(2);
    const initial = service.listItems({ sourceId: 'src-douyin' });
    const a = initial.find((item) => item.title.includes('AI'));
    expect(a).toBeDefined();
    if (a !== undefined) {
      firstSeen.set(a.title, a.firstSeenAt);
    }
    const second = await service.refresh(['src-douyin']);
    expect(second[0]?.inserted).toBe(1);
    expect(second[0]?.updated).toBe(1);
    const after = service.listItems({ sourceId: 'src-douyin' });
    const sameA = after.find((item) => item.titleHash === titleHash('AI 门店引流'));
    expect(sameA?.rankNow).toBe(1);
    expect(sameA?.rankDelta).toBe(1);
    expect(after.find((item) => item.title === 'C 新热点')?.rankDelta).toBeNull();
    expect(sameA?.firstSeenAt).toBe(a?.firstSeenAt);
    expect(titleHash('AI 门店引流！')).toBe(titleHash('ai 门店引流'));
    expect(titleHash('AI 门店引流')).not.toBe(titleHash('AI 门店引流 2'));
  });

  test('一个源抛错只记录该源 last_error，其余源继续成功', async () => {
    const adapters: Record<string, HotspotAdapter> = {
      douyin_hot: async () => [
        {
          title: '健康源热点',
          url: null,
          summary: '',
          hotScoreText: '',
          hotScoreNum: null,
          rank: 1,
        },
      ],
      bilibili_hot: async () => {
        throw new Error('B站接口 412 风控');
      },
    };
    const isolated = buildService(adapters, fakeModels({ angles: [] }));
    isolated.ensureSources();
    const results = await isolated.refresh(['src-douyin', 'src-bilibili']);
    expect(results).toHaveLength(2);
    const douyin = results.find((result) => result.sourceId === 'src-douyin');
    const bili = results.find((result) => result.sourceId === 'src-bilibili');
    expect(douyin?.error).toBeNull();
    expect(douyin?.inserted).toBe(1);
    expect(bili?.error).toContain('412');
    const sources = isolated.listSources();
    expect(sources.length).toBeGreaterThanOrEqual(8);
    expect(sources.find((source) => source.id === 'src-bilibili')?.lastError).toContain('412');
    expect(sources.find((source) => source.id === 'src-douyin')?.lastError).toBeNull();
  });
});

describe('赛道关键词相关度打分', () => {
  test('关键词 +35/个、人设分词 +8/个、封顶 100，匹配词去重', () => {
    const tokens = tokenizePersona('同城 3 公里内的家庭客，社区火锅店老板');
    expect(tokens.length).toBeGreaterThan(3);
    const scored = scoreRelevance({
      title: 'AI 门店引流：同城小店真实账本',
      summary: '家庭客复购',
      keywords: ['AI', '门店', '不存在'],
      personaText: '同城 3 公里内的家庭客，社区火锅店老板',
    });
    expect(scored.score).toBe(94);
    expect(scored.matched).toContain('AI');
    expect(scored.matched).toContain('门店');
    expect(scored.matched).toContain('同城');
    expect(new Set(scored.matched).size).toBe(scored.matched.length);
    expect(scoreRelevance({ title: '完全无关', keywords: [], personaText: '' }).score).toBe(0);
  });

  test('定时采集间隔可启停且不阻塞进程退出', () => {
    const scheduler = buildService({}, fakeModels({ angles: [] }));
    scheduler.ensureSources();
    const next = scheduler.saveConfig({ intervalMinutes: 30, keywords: [] });
    expect(next.intervalMinutes).toBe(30);
    scheduler.stopScheduler();
    expect(() => scheduler.ensureSources()).not.toThrow();
  });

  test('保存关键词会重算历史热点相关度', async () => {
    const adapters: Record<string, HotspotAdapter> = {
      douyin_hot: async () => [
        {
          title: 'AI 门店引流',
          url: null,
          summary: '门店真实案例',
          hotScoreText: '100',
          hotScoreNum: 100,
          rank: 1,
        },
      ],
    };
    config = { intervalMinutes: 0, keywords: ['AI'] };
    const scoring = buildService(adapters, fakeModels({ angles: [] }));
    scoring.ensureSources();
    await scoring.refresh(['src-douyin']);
    const before = scoring.listItems({ sourceId: 'src-douyin' })[0];
    expect(before?.relevanceScore).toBe(35);
    scoring.saveConfig({ intervalMinutes: 0, keywords: ['AI', '门店'] });
    const after = scoring.listItems({ sourceId: 'src-douyin' })[0];
    expect(after?.relevanceScore).toBe(70);
    expect(after?.matchedKeywords).toEqual(['AI', '门店']);
  });
});

describe('AI 借势选题', () => {
  test('生成 3 个选题并严格校验本地框架 ID', async () => {
    const adapters: Record<string, HotspotAdapter> = {
      douyin_hot: async () => [
        {
          title: 'AI 剪辑免费开放',
          url: null,
          summary: '真实热点',
          hotScoreText: '1000',
          hotScoreNum: 1000,
          rank: 1,
        },
      ],
    };
    const report = {
      angles: [1, 2, 3].map((index) => ({
        title: `借势选题 ${index}：AI 剪辑账本`,
        angle: `从门店老板真实成本账本切入-${index}`,
        whyItWorks: '与门店老板受众直接相关，能落到真实成本',
        frameworkId: 'builtin-pain-reversal-v1',
        factHints: ['真实剪辑耗时', '真实成本数字'],
      })),
    };
    const angled = buildService(adapters, fakeModels(report));
    angled.ensureSources();
    await angled.refresh(['src-douyin']);
    const item = angled.listItems({ sourceId: 'src-douyin' })[0];
    expect(item).toBeDefined();
    if (item === undefined) {
      return;
    }
    const result = await angled.angles(item.id);
    expect(result.angles).toHaveLength(3);
    expect(result.angles[0]?.frameworkId).toBe('builtin-pain-reversal-v1');
    const invalid = buildService(
      adapters,
      fakeModels({
        angles: report.angles.map((angle) => ({ ...angle, frameworkId: 'missing-framework' })),
      }),
    );
    invalid.ensureSources();
    await invalid.refresh(['src-douyin']);
    const invalidItem = invalid.listItems({ sourceId: 'src-douyin' })[0];
    if (invalidItem !== undefined) {
      await expect(invalid.angles(invalidItem.id)).rejects.toThrow(/不存在的文案框架 ID/);
    }
  });
});
