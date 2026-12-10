import { describe, expect, test } from 'vitest';
import { CdpResolverService } from '../src/resolver/cdp-resolver.js';
import { buildItemScript, normalizeCdpItem, type CdpItemRaw } from '../src/resolver/cdp-parse.js';
import {
  NeedsHumanActionError,
  type CdpTab,
  type ChromiumCdpDriver,
} from '../src/browser/cdp-driver.js';
import {
  parseShareText,
  type ResolvedContentItem,
  type ResolverLike,
} from '../src/resolver/share.js';
import { fetchPageWithChromium } from '../src/research/fetch-page.js';
import { extractReadableContent } from '../src/research/readability.js';
import { ResearchService, searchSearxng } from '../src/research/web-search.js';
import type { DeepseekTools } from '../src/integrations/deepseek-tools.js';

function rawItem(overrides: Partial<CdpItemRaw> = {}): CdpItemRaw {
  return {
    pageUrl: 'https://www.douyin.com/video/7300000000000000000',
    title: '冬天门店没客流，先做门口这 3 件事',
    author: '阿强聊门店',
    authorAvatar: 'https://img.example/avatar.jpg',
    coverUrl: 'https://img.example/cover.jpg',
    description: '门店引流实操',
    publishedText: '2026-12-08',
    metricsText: '粉丝 5万 播放 8.8万 点赞 1.2万 收藏 3000 评论 320 转发 88',
    durationText: '03:25',
    transcriptText: '这是页面可见字幕，冬天门店没客流，问题不在天气，先做门口暖光。',
    comments: ['第一条真实评论', '第二条真实评论'],
    ...overrides,
  };
}

function fakeTab(raw: CdpItemRaw): CdpTab {
  return {
    id: 'tab-test',
    sessionId: 'session-test',
    evaluate: async <T>(): Promise<T> => raw as T,
    evaluateSafe: async <T>(): Promise<T | null> => raw as unknown as T,
    waitFor: async () => true,
    waitForValue: async <T>(): Promise<T | null> => true as unknown as T,
    navigate: async () => undefined,
    scrollContainer: async () => undefined,
    captureScreenshot: async () => Buffer.alloc(0),
    currentUrl: async () => raw.pageUrl,
    bodyText: async () => '',
  };
}

function baseOf(): ResolverLike {
  return {
    parseShareText,
    resolve: async () => {
      throw new Error('base resolver 不应被调用');
    },
    resolveCreator: async () => ({
      platform: 'douyin',
      kind: 'creator',
      canonicalUrl: 'https://www.douyin.com/user/x',
      uid: null,
      name: '基座',
      avatarUrl: null,
      bio: '',
      ipLocation: null,
      tags: [],
      metrics: { followers: null, totalLikes: null, totalWorks: null },
      status: 'partial',
      missingHints: [],
      sourceLayer: 'html_meta',
    }),
  };
}

describe('自研 Readability 正文提取', () => {
  test('剔除脚本/导航并按标签提取标题、作者、时间与正文', () => {
    const html = `<!doctype html><html><head>
      <title> 门店引流实战 </title>
      <meta name="author" content="阿强">
      <meta property="article:published_time" content="2026-12-08T10:00:00Z">
      <link rel="canonical" href="https://example.com/articles/1">
      <script>window.bad = 'should not appear';</script>
      <style>.x{color:red}</style>
    </head><body>
      <nav>首页 登录 订阅</nav>
      <article>
        <h1>门店引流实战</h1>
        <p>第一段：冬天门店没客流，问题不在天气，先把门口最亮的位置换成价目表。</p>
        <p>第二段：第二步做试吃台，第三步做晚间套餐，一周后对比进店人数。</p>
        <ul><li>先做门口暖光</li><li>再做试吃台</li></ul>
      </article>
      <footer>版权信息</footer>
    </body></html>`;
    const page = extractReadableContent(html, 'https://example.com/articles/1');
    expect(page.title).toBe('门店引流实战');
    expect(page.author).toBe('阿强');
    expect(page.publishedAt).toBe('2026-12-08T10:00:00Z');
    expect(page.canonicalUrl).toBe('https://example.com/articles/1');
    expect(page.contentMarkdown).toContain('冬天门店没客流');
    expect(page.contentMarkdown).toContain('- 先做门口暖光');
    expect(page.contentMarkdown).not.toContain('should not appear');
    expect(page.contentMarkdown).not.toContain('首页 登录 订阅');
    expect(page.charCount).toBeGreaterThan(50);
  });

  test('微信公众号 #js_content 嵌套容器可完整提取', () => {
    const html = `<html><head><title>公众号文章</title></head><body>
      <div id="js_content"><div><p>这是公众号正文第一段。</p><div><p>嵌套的第二段，包含真实门店数据。</p></div></div></div>
      <footer>底部广告</footer></body></html>`;
    const page = extractReadableContent(html, 'https://mp.weixin.qq.com/s/abc');
    expect(page.contentMarkdown).toContain('这是公众号正文第一段');
    expect(page.contentMarkdown).toContain('嵌套的第二段');
    expect(page.contentMarkdown).not.toContain('底部广告');
  });
});

describe('CDP DOM 解析归一化', () => {
  test('抖音指标/评论/发布时间全部真实解析，缺失值不补 0', () => {
    const item = normalizeCdpItem(rawItem(), 'douyin', rawItem().pageUrl, '口令标题');
    expect(item.sourceLayer).toBe('chromium');
    expect(item.metrics.views).toBe(88000);
    expect(item.metrics.likes).toBe(12000);
    expect(item.metrics.collects).toBe(3000);
    expect(item.metrics.comments).toBe(320);
    expect(item.metrics.shares).toBe(88);
    expect(item.metrics.fans).toBe(50000);
    expect(item.comments).toEqual(['第一条真实评论', '第二条真实评论']);
    expect(item.publishedAt).toContain('2026-12-08');
    expect(item.itemId).toBe('7300000000000000000');
    expect(item.durationSec).toBe(205);
    const missing = normalizeCdpItem(
      rawItem({ metricsText: '页面暂无数据', transcriptText: '' }),
      'douyin',
      rawItem().pageUrl,
      '口令标题',
    );
    expect(missing.metrics.views).toBeNull();
    expect(missing.metrics.likes).toBeNull();
    expect(missing.transcript).toBeNull();
  });

  test('小红书笔记正文作为可见 transcript；平台选择器脚本为合法 JS', () => {
    const item = normalizeCdpItem(
      rawItem({
        pageUrl: 'https://www.xiaohongshu.com/explore/note1',
        title: '开店 3 个月踩过的 5 个坑',
        author: '小绿书老板娘',
        transcriptText: '开店三个月踩过五个坑，第一是选址只看人流，第二是只做低价。',
        metricsText: '点赞 1.1万 收藏 8000 评论 120',
      }),
      'xiaohongshu',
      'https://www.xiaohongshu.com/explore/note1',
      '',
    );
    expect(item.transcript).toContain('开店三个月');
    expect(item.transcriptSource).toBe('article_body');
    expect(item.itemId).toBe('note1');
    for (const platform of ['douyin', 'xiaohongshu', 'bilibili', 'wechat', 'youtube', 'web']) {
      const script = buildItemScript(platform);
      expect(script.startsWith('(() => {')).toBe(true);
      expect(script.endsWith('})()')).toBe(true);
    }
  });
});

describe('CDP 解析链路与人工接管', () => {
  test('真实 DOM 解析返回 chromium 结果', async () => {
    const cdp = {
      detectHumanGate: async () => undefined,
      withTab: async <T>(_url: string, fn: (tab: CdpTab) => Promise<T>): Promise<T> =>
        fn(fakeTab(rawItem())),
    } as unknown as ChromiumCdpDriver;
    const resolver = new CdpResolverService(baseOf(), () => cdp);
    const item = await resolver.resolve('https://www.douyin.com/video/7300000000000000000', {});
    expect(item.sourceLayer).toBe('chromium');
    expect(item.title).toContain('冬天门店没客流');
    expect(item.metrics.likes).toBe(12000);
  });

  test('登录墙/验证码抛 NeedsHumanAction，绝不降级绕过', async () => {
    let baseCalled = false;
    const base: ResolverLike = {
      ...baseOf(),
      resolve: async (): Promise<ResolvedContentItem> => {
        baseCalled = true;
        throw new Error('不应降级');
      },
    };
    const cdp = {
      detectHumanGate: async () => undefined,
      withTab: async () => {
        throw new NeedsHumanActionError({
          platform: 'douyin',
          url: 'https://www.douyin.com/login',
          reason: '页面要求扫码登录',
        });
      },
    } as unknown as ChromiumCdpDriver;
    const resolver = new CdpResolverService(base, () => cdp);
    await expect(resolver.resolve('https://www.douyin.com/video/1', {})).rejects.toBeInstanceOf(
      NeedsHumanActionError,
    );
    expect(baseCalled).toBe(false);
  });

  test('抓取私有地址在启动 Chromium 前即被 SSRF 拦截', async () => {
    let cdpCalled = false;
    const cdp = {
      withTab: async () => {
        cdpCalled = true;
        return '';
      },
    } as unknown as ChromiumCdpDriver;
    await expect(fetchPageWithChromium(cdp, 'http://127.0.0.1:8080/admin')).rejects.toThrow(
      /拒绝访问/,
    );
    expect(cdpCalled).toBe(false);
  });
});

describe('多引擎搜索', () => {
  test('SearXNG JSON 适配器与参数正确，且允许显式配置的本地实例', async () => {
    const calls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      calls.push(input instanceof URL ? input.toString() : String(input));
      return new Response(
        JSON.stringify({
          results: [
            { title: '结果 A', url: 'https://a.example.com', content: '摘要 A', engine: 'bing' },
            { title: '结果 B', url: 'https://b.example.com', content: '摘要 B', engine: 'google' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };
    const items = await searchSearxng('http://127.0.0.1:8080', '门店引流', 5, fakeFetch);
    expect(items).toHaveLength(2);
    expect(items[0]?.title).toBe('结果 A');
    expect(items[0]?.rank).toBe(1);
    expect(calls[0]).toContain('/search?');
    expect(calls[0]).toContain('format=json');
    expect(calls[0]).toContain('q=%E9%97%A8%E5%BA%97%E5%BC%95%E6%B5%81');
  });

  test('单后端失败不阻断下一个后端，并记录真实 attempts', async () => {
    const deepseek = {
      search: async () => [
        {
          title: 'DeepSeek 结果',
          url: 'https://deepseek.example.com',
          snippet: '摘要',
          summary: '总结',
          siteName: 'Example',
          date: null,
        },
      ],
    } as unknown as DeepseekTools;
    const research = new ResearchService({
      cdp: () => {
        throw new Error('本测试不启动 Chromium');
      },
      deepseek,
      getConfig: () => ({
        searxngBaseUrl: 'http://127.0.0.1:8080',
        order: ['searxng', 'deepseek'],
        chromiumEngine: 'bing',
      }),
      fetchImpl: async () => {
        throw new Error('SearXNG 连接失败');
      },
    });
    const result = await research.search({ query: 'AI 剪辑', count: 5 });
    expect(result.backend).toBe('deepseek');
    expect(result.items).toHaveLength(1);
    expect(result.attempts[0]?.ok).toBe(false);
    expect(result.attempts[0]?.message).toContain('SearXNG 连接失败');
    expect(result.attempts[1]?.ok).toBe(true);
  });
});
