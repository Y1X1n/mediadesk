import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AccountsService } from '../src/accounts/service.js';
import { BenchmarkService } from '../src/benchmark/service.js';
import { buildComparisonMatrix } from '../src/benchmark/compute.js';
import {
  parseBilibiliSpaceRaw,
  parseCompactNumber,
  parseDouyinRaw,
  parseRelativeDate,
  parseXhsRaw,
} from '../src/benchmark/parse.js';
import { BUILTIN_FRAMEWORKS } from '../src/frameworks/builtins.js';
import type { CopyFramework } from '../src/frameworks/schema.js';
import type { FrameworksService } from '../src/frameworks/service.js';
import type { ModelRegistry } from '../src/pi/models.js';
import { CreatorsService, type CreatorWork } from '../src/creators/service.js';
import type { LinkResolverService } from '../src/resolver/service.js';
import { openDatabase, runMigrations, type Db } from '../src/storage/db.js';
import { Workspace } from '../src/storage/workspace.js';

let root: string;
let db: Db;
let creators: CreatorsService;
let accounts: AccountsService;
let benchmark: BenchmarkService;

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

function reportOf(creatorIds: string[]): unknown {
  return {
    commonPatterns: [
      '标题都采用反差数字开场，前 3 秒直接给结果',
      '正文都用清单式结构降低理解成本',
      '结尾统一用具体动作引导评论与收藏',
    ],
    eachCreatorEdge: creatorIds.map((id) => ({
      creatorId: id,
      name: `对标号${id.slice(0, 2)}`,
      moat: '真实门店老板身份与稳定更新节奏',
      copyable: ['反常识钩子', '三步清单结构'],
      notCopyable: ['线下门店独家案例'],
    })),
    blueOceanGaps: [
      {
        gap: '缺少给同城小店老板的失败复盘',
        evidence: '两个账号 Top 作品均为成功案例，无失败样本',
        angle: '讲一次真实亏损与止损',
      },
      {
        gap: '缺少低预算投放的完整账本',
        evidence: '矩阵中评论问成本但没有对应作品',
        angle: '公开 300 元投放账本',
      },
      {
        gap: '缺少老板娘第一视角的日常运营',
        evidence: '作品标题以教程为主，缺少人物故事',
        angle: '跟拍一天真实开店流程',
      },
    ],
    actionableTopics: Array.from({ length: 5 }, (_, index) => ({
      title: `差异化选题 ${index + 1}：门店真实账本`,
      angle: index === 0 ? '失败复盘切入' : '成本账本切入',
      whyItWorks: '对标号尚未覆盖失败与成本细节，能形成差异化记忆点',
      frameworkId: 'builtin-pain-reversal-v1',
      factHints: ['真实亏损金额', '具体时间线', '真实门店场景'],
    })),
  };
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

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-benchmark-'));
  const workspace = new Workspace(root);
  await workspace.ensureLayout();
  db = openDatabase(join(root, 'mediadesk.db'));
  runMigrations(db);
  accounts = new AccountsService(db, workspace);
  creators = new CreatorsService(db, {} as unknown as LinkResolverService, {
    getYoutubeApiKey: async () => undefined,
    getTikhub: async () => null,
  });
});

afterAll(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('公开主页数据解析', () => {
  test('中文数量单位稳定解析', () => {
    expect(parseCompactNumber('1.2万')).toBe(12000);
    expect(parseCompactNumber('3.4w')).toBe(34000);
    expect(parseCompactNumber('10万+')).toBe(100000);
    expect(parseCompactNumber('1,234')).toBe(1234);
    expect(parseCompactNumber('2.5亿')).toBe(250000000);
    expect(parseCompactNumber('—')).toBeNull();
    expect(parseCompactNumber('')).toBeNull();
  });

  test('相对日期解析不臆造年份', () => {
    const now = Date.parse('2026-12-10T00:00:00.000Z');
    expect(parseRelativeDate('3天前', now)).toBe('2026-12-07T00:00:00.000Z');
    expect(parseRelativeDate('昨天', now)).toBe('2026-12-09T00:00:00.000Z');
    expect(parseRelativeDate('2小时前', now)).toBe('2026-12-09T22:00:00.000Z');
    expect(parseRelativeDate('2025-01-08', now)).toContain('2025-01-08');
    expect(parseRelativeDate('没有日期', now)).toBeNull();
  });

  test('抖音主页 DOM 快照解析出昵称/粉丝/作品指标', () => {
    const parsed = parseDouyinRaw({
      pageUrl: 'https://www.douyin.com/user/MS4wLjABAAAA',
      nickname: '阿强聊门店',
      bio: '社区火锅店老板',
      avatarUrl: 'https://img.example/a.jpg',
      statsText: '粉丝 1.2万 获赞 30万 IP属地：浙江',
      works: [
        {
          url: 'https://www.douyin.com/video/7300000000000000000',
          title: '冬天门店没客流，先做门口这 3 件事',
          likesText: '2.3万',
          coverUrl: 'https://img.example/cover.jpg',
          publishedText: '3天前',
        },
      ],
    });
    expect(parsed.profile.name).toBe('阿强聊门店');
    expect(parsed.profile.uid).toBe('MS4wLjABAAAA');
    expect(parsed.profile.followers).toBe(12000);
    expect(parsed.profile.totalLikes).toBe(300000);
    expect(parsed.profile.ipLocation).toBe('浙江');
    expect(parsed.works[0]?.platformItemId).toBe('7300000000000000000');
    expect(parsed.works[0]?.likes).toBe(23000);
    expect(parsed.works[0]?.publishedAt).not.toBeNull();
  });

  test('小红书与 B 站主页快照解析', () => {
    const xhs = parseXhsRaw({
      pageUrl: 'https://www.xiaohongshu.com/user/profile/abc123',
      nickname: '小绿书老板娘',
      bio: '门店经营笔记',
      avatarUrl: null,
      statsText: '粉丝 3.2万 获赞与收藏 12万',
      works: [
        {
          url: 'https://www.xiaohongshu.com/explore/note1',
          title: '开店 3 个月踩过的 5 个坑',
          likesText: '1.1万',
          coverUrl: null,
          publishedText: '1周前',
        },
      ],
    });
    expect(xhs.profile.followers).toBe(32000);
    expect(xhs.profile.totalLikes).toBe(120000);
    expect(xhs.works[0]?.platformItemId).toBe('note1');
    expect(xhs.works[0]?.likes).toBe(11000);
    const bili = parseBilibiliSpaceRaw({
      pageUrl: 'https://space.bilibili.com/12345/video',
      nickname: 'B站老板',
      bio: '实体店经营',
      avatarUrl: null,
      statsText: '粉丝 5000 获赞 2.2万',
      works: [
        {
          bvid: 'BV1xx411c7mD',
          title: '门店引流实录',
          coverUrl: null,
          publishedText: '2025-01-08',
          viewsText: '8.8万',
          commentsText: '320',
          durationText: '03:25',
        },
      ],
    });
    expect(bili.profile.uid).toBe('12345');
    expect(bili.works[0]?.url).toBe('https://www.bilibili.com/video/BV1xx411c7mD');
    expect(bili.works[0]?.durationSec).toBe(205);
    expect(bili.works[0]?.views).toBe(88000);
  });
});

describe('横向对比量化矩阵', () => {
  function work(
    id: string,
    likes: number | null,
    comments: number | null,
    daysAgo: number,
  ): CreatorWork {
    return {
      id,
      creatorId: 'creator-a',
      platformItemId: id,
      title: `作品-${id}`,
      url: null,
      coverUrl: null,
      publishedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
      durationSec: null,
      views: null,
      likes,
      collects: null,
      shares: null,
      comments,
      transcript: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  test('中位数/2×爆款率/评赞比/Top 标题与最高值标记全部确定性计算', () => {
    const matrix = buildComparisonMatrix([
      {
        creator: {
          id: 'creator-a',
          platform: 'douyin',
          uid: null,
          name: 'A',
          profileUrl: null,
          avatarUrl: null,
          ipLocation: null,
          bio: '',
          tags: [],
          followers: 10000,
          totalLikes: null,
          totalWorks: null,
          lastSyncedAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        works: [
          work('1', 100, 10, 2),
          work('2', 200, 20, 5),
          work('3', 1000, 80, 8),
          work('4', 300, 30, 40),
        ],
      },
      {
        creator: {
          id: 'creator-b',
          platform: 'xiaohongshu',
          uid: null,
          name: 'B',
          profileUrl: null,
          avatarUrl: null,
          ipLocation: null,
          bio: '',
          tags: [],
          followers: 30000,
          totalLikes: null,
          totalWorks: null,
          lastSyncedAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        works: [work('5', 50, 5, 1), work('6', 60, 6, 3), work('7', null, null, 60)],
      },
    ]);
    const a = matrix.rows.find((row) => row.creatorId === 'creator-a');
    const b = matrix.rows.find((row) => row.creatorId === 'creator-b');
    expect(a?.medianLikes).toBe(250);
    expect(a?.hitCount).toBe(1);
    expect(a?.hitRate).toBe(25);
    expect(a?.commentLikeRatio).toBe(8.75);
    expect(a?.topHitTitle).toBe('作品-3');
    expect(a?.monthlyCount).toBe(3);
    expect(b?.medianLikes).toBe(55);
    expect(b?.sampleSize).toBe(3);
    expect(matrix.best.followers).toBe('creator-b');
    expect(matrix.best.medianLikes).toBe('creator-a');
    expect(matrix.best.hitRate).toBe('creator-a');
  });
});

describe('多对标号横向对比与 AI 蓝海报告', () => {
  test('2-5 个账号生成矩阵并落库报告，框架 ID 严格校验', async () => {
    const creatorA = creators.upsertFromCollected({
      platform: 'douyin',
      uid: 'dy-a',
      name: '门店老板A',
      profileUrl: 'https://www.douyin.com/user/dy-a',
      avatarUrl: null,
      bio: '社区火锅店',
      ipLocation: '浙江',
      followers: 12000,
      totalLikes: 300000,
      totalWorks: null,
    });
    const creatorB = creators.upsertFromCollected({
      platform: 'xiaohongshu',
      uid: 'xhs-b',
      name: '门店老板B',
      profileUrl: 'https://www.xiaohongshu.com/user/profile/xhs-b',
      avatarUrl: null,
      bio: '同城小店',
      ipLocation: '上海',
      followers: 32000,
      totalLikes: 120000,
      totalWorks: null,
    });
    const now = Date.now();
    for (const creator of [creatorA, creatorB]) {
      creators.insertCollectedWorks(
        creator.id,
        [1, 2, 3].map((index) => ({
          platformItemId: `${creator.id}-${index}`,
          title: `${creator.name} 作品 ${index}`,
          url: null,
          coverUrl: null,
          publishedAt: new Date(now - index * 86_400_000).toISOString(),
          durationSec: 60,
          views: null,
          likes: index * 100,
          collects: null,
          shares: null,
          comments: index * 10,
        })),
      );
    }
    const report = reportOf([creatorA.id, creatorB.id]);
    benchmark = new BenchmarkService(
      db,
      creators,
      accounts,
      { list: () => frameworkFixtures() } as unknown as FrameworksService,
      fakeModels(report),
      () => {
        throw new Error('本测试不启动浏览器');
      },
      async () => undefined,
    );
    const result = await benchmark.compare([creatorA.id, creatorB.id]);
    expect(result.matrix.rows).toHaveLength(2);
    expect(result.report.actionableTopics).toHaveLength(5);
    expect(result.report.blueOceanGaps.length).toBeGreaterThanOrEqual(3);
    expect(result.comparisonId.length).toBeGreaterThan(0);
    const stored = benchmark.listComparisons();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.creatorIds).toEqual([creatorA.id, creatorB.id]);
    expect(stored[0]?.matrix.rows).toHaveLength(2);
  });

  test('AI 返回不存在的框架 ID 时拒绝入库', async () => {
    const creatorA = creators.upsertFromCollected({
      platform: 'douyin',
      uid: 'dy-bad',
      name: '账号A',
      profileUrl: 'https://www.douyin.com/user/dy-bad',
      avatarUrl: null,
      bio: '',
      ipLocation: null,
      followers: 1,
      totalLikes: null,
      totalWorks: null,
    });
    const creatorB = creators.upsertFromCollected({
      platform: 'bilibili',
      uid: '123',
      name: '账号B',
      profileUrl: 'https://space.bilibili.com/123',
      avatarUrl: null,
      bio: '',
      ipLocation: null,
      followers: 2,
      totalLikes: null,
      totalWorks: null,
    });
    const badReport = reportOf([creatorA.id, creatorB.id]) as {
      actionableTopics: Array<{ frameworkId: string }>;
    };
    badReport.actionableTopics[0]!.frameworkId = 'not-exist-framework';
    const badBenchmark = new BenchmarkService(
      db,
      creators,
      accounts,
      { list: () => frameworkFixtures() } as unknown as FrameworksService,
      fakeModels(badReport),
      () => {
        throw new Error('本测试不启动浏览器');
      },
      async () => undefined,
    );
    const before = badBenchmark.listComparisons().length;
    await expect(badBenchmark.compare([creatorA.id, creatorB.id])).rejects.toThrow(
      /不存在的文案框架 ID/,
    );
    expect(badBenchmark.listComparisons()).toHaveLength(before);
  });
});
