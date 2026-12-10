import { describe, expect, test } from 'vitest';
import {
  parseBaiduHot,
  parseBilibiliSearchHot,
  parseDouyinHot,
  parseGithubTrendingHtml,
  parseJuejinHot,
  parseKr36Newsflash,
  parseRssItems,
  parseThepaperHot,
  parseToutiaoHot,
  parseWeiboHot,
  parseZhihuHot,
} from '../src/hotspot/parsers.js';
import { BUILTIN_SOURCES } from '../src/hotspot/types.js';

const SAMPLE_RSS = `<?xml version="1.0"?><rss><channel>
  <item><title>IT之家：AI 芯片发布</title><link>https://www.ithome.com/0/1.htm</link><description>芯片快讯</description></item>
  <item><title>少数派：效率工具</title><link>https://sspai.com/post/1</link><description>工具测评</description></item>
</channel></rss>`;

describe('v6.1 十二源热点解析契约', () => {
  test('知乎新接口从 target.url 提取 question 数字串（不丢大整数精度）', () => {
    const items = parseZhihuHot({
      data: [
        {
          target: {
            title: '如何评价 AI 剪辑？',
            url: 'https://api.zhihu.com/questions/1234567890123456789',
            excerpt: '摘要',
          },
          detail_text: '3839 万热度',
        },
      ],
    });
    expect(items[0]?.url).toBe('https://www.zhihu.com/question/1234567890123456789');
    expect(items[0]?.hotScoreNum).toBe(38_390_000);
  });

  test('百度必须解两层 content[0].content 并过滤 isTop 置顶条', () => {
    const items = parseBaiduHot({
      data: {
        cards: [
          {
            content: [
              {
                content: [
                  { word: '置顶宣传', hotScore: 999, isTop: true },
                  { word: '真实热搜词', hotScore: 501, url: 'https://www.baidu.com/s?wd=x', desc: '描述' },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe('真实热搜词');
    expect(items[0]?.hotScoreNum).toBe(501);
  });

  test('36氪快讯走 gateway 结构 templateMaterial', () => {
    const items = parseKr36Newsflash({
      data: {
        itemList: [
          {
            itemId: '1',
            templateMaterial: { widgetTitle: '36氪快讯标题', widgetContent: '快讯正文', itemId: '9001' },
          },
        ],
      },
    });
    expect(items[0]?.title).toBe('36氪快讯标题');
    expect(items[0]?.url).toBe('https://36kr.com/newsflashes/9001');
    expect(items[0]?.summary).toBe('快讯正文');
  });

  test('微博过滤广告、B站热搜/头条/澎湃/掘金字段精确解析', () => {
    expect(
      parseWeiboHot({
        data: { realtime: [{ word: '广告', num: 1, is_ad: 1 }, { word: '真热搜', num: 2 }] },
      })[0]?.title,
    ).toBe('真热搜');
    expect(
      parseBilibiliSearchHot({
        list: [{ show_name: 'B站热搜词', keyword: 'bili', heat_score: 888 }],
      })[0]?.url,
    ).toContain('search.bilibili.com');
    expect(
      parseToutiaoHot({
        data: [{ Title: '头条热榜', Url: 'https://www.toutiao.com/trending/1/', HotValue: '123', LabelDesc: '标签' }],
      })[0]?.hotScoreNum,
    ).toBe(123);
    expect(
      parseThepaperHot({
        data: { hotNews: [{ name: '澎湃新闻', contId: '266666', interactionNum: 99, nodeInfo: { name: '国内' } }] },
      })[0]?.url,
    ).toBe('https://www.thepaper.cn/newsDetail_forward_266666');
    expect(
      parseJuejinHot({
        data: [
          {
            content: { title: '掘金热文', content_id: '7001' },
            content_counter: { hot_rank: 12, view: 1000 },
            author: { name: '作者' },
          },
        ],
      })[0]?.url,
    ).toBe('https://juejin.cn/post/7001');
  });

  test('抖音备用接口 data.word_list 同样可解析', () => {
    const items = parseDouyinHot({ data: { word_list: [{ word: '备用热榜词', hot_value: 66 }] } });
    expect(items[0]?.title).toBe('备用热榜词');
    expect(items[0]?.hotScoreNum).toBe(66);
  });

  test('GitHub Trending HTML article.Box-row 解析（零 API 限流）', () => {
    const html = `
      <article class="Box-row">
        <h2 class="h3"><a href="/owner/repo">owner / repo</a></h2>
        <p class="col-9">An AI tool for editing</p>
        <span class="float-sm-right">1,234 stars today</span>
      </article>`;
    const items = parseGithubTrendingHtml(html);
    expect(items[0]?.title).toBe('owner/repo');
    expect(items[0]?.url).toBe('https://github.com/owner/repo');
    expect(items[0]?.hotScoreNum).toBe(1234);
  });

  test('IT之家 / 少数派 RSS 解析', () => {
    const items = parseRssItems(SAMPLE_RSS, '2026-12-10T00:00:00Z');
    expect(items).toHaveLength(2);
    expect(items[0]?.title).toContain('IT之家');
    expect(items[1]?.url).toBe('https://sspai.com/post/1');
  });

  test('内置源覆盖 12 个国内源 + HN/GitHub', () => {
    const keys = BUILTIN_SOURCES.map((source) => source.adapterKey);
    for (const key of [
      'zhihu_hot',
      'douyin_hot',
      'bilibili_hot',
      'bilibili_search',
      'weibo_hot',
      'baidu_hot',
      'toutiao_hot',
      'kr36_flash',
      'thepaper_hot',
      'juejin_hot',
      'ithome_rss',
      'sspai_rss',
      'hackernews',
      'github_trending',
    ]) {
      expect(keys, key).toContain(key);
    }
  });
});

describe('老库升级：内置源 URL 必须被 DO UPDATE 刷新', () => {
  test('旧 36氪/知乎 URL 在重启 ensureSources 后被替换，且保留用户 enabled 开关', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { openDatabase, runMigrations } = await import('../src/storage/db.js');
    const { Workspace } = await import('../src/storage/workspace.js');
    const { AccountsService } = await import('../src/accounts/service.js');
    const { HotspotService } = await import('../src/hotspot/service.js');
    const root = await mkdtemp(join(tmpdir(), 'mediadesk-hotspot-upgrade-'));
    const workspace = new Workspace(root);
    await workspace.ensureLayout();
    const db = openDatabase(join(root, 'mediadesk.db'));
    runMigrations(db);
    try {
      // 模拟老库：写入 v6.0 的旧 URL 与用户手动关闭状态。
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO hotspot_sources (id, name, kind, adapter_key, url, enabled, created_at)
         VALUES ('src-kr36', '36氪快讯', 'builtin_hot', 'kr36_flash', 'https://36kr.com/feed', 0, ?)`,
      ).run(now);
      db.prepare(
        `INSERT INTO hotspot_sources (id, name, kind, adapter_key, url, enabled, created_at)
         VALUES ('src-zhihu', '知乎热榜', 'builtin_hot', 'zhihu_hot', 'https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=50', 1, ?)`,
      ).run(now);

      const service = new HotspotService(
        db,
        new AccountsService(db, workspace),
        { list: () => [] } as never,
        {} as never,
        () => ({ intervalMinutes: 0, keywords: [] }),
        () => undefined,
        {},
      );
      service.ensureSources();

      const kr36 = db
        .prepare("SELECT url, enabled FROM hotspot_sources WHERE id = 'src-kr36'")
        .get<{ url: string; enabled: number }>();
      expect(kr36?.url).toBe('https://gateway.36kr.com/api/mis/nav/newsflash/flow');
      expect(kr36?.enabled).toBe(0);

      const zhihu = db
        .prepare("SELECT url FROM hotspot_sources WHERE id = 'src-zhihu'")
        .get<{ url: string }>();
      expect(zhihu?.url).toBe('https://api.zhihu.com/topstory/hot-list?limit=50');
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
