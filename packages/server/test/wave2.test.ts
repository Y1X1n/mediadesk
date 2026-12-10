import { expect, test } from 'vitest';
import { parseShareText, extractYoutubeId } from '../src/resolver/share.js';
import { followRedirects } from '../src/resolver/redirect.js';
import { mapGithubRepos } from '../src/radar/discover.js';
import { parseFeedXml } from '../src/news/rss.js';
import { computeOverview, medianOf } from '../src/creators/service.js';
import type { CreatorWork } from '../src/creators/service.js';

test('5 类真实分享口令提取平台、URL 与 hintTitle', () => {
  const douyin = parseShareText(
    '7.89 复制打开抖音，看看【某某的作品】今天教你一个AI神技 https://v.douyin.com/iRNBxyz1/ e@O.kP',
  );
  expect(douyin.platform).toBe('douyin');
  expect(douyin.url).toBe('https://v.douyin.com/iRNBxyz1/');
  expect(douyin.hintTitle).toContain('今天教你一个AI神技');
  expect(douyin.isShortLink).toBe(true);

  const xhs = parseShareText(
    '54 阿康发布了一篇小红书笔记 😆 abc 😆 http://xhslink.com/a/xyz123，复制本条信息，打开【小红书】App',
  );
  expect(xhs.platform).toBe('xiaohongshu');
  expect(xhs.url).toBe('http://xhslink.com/a/xyz123');
  expect(xhs.hintTitle).toContain('阿康');

  const bili = parseShareText('【用AI做一个面试教练-哔哩哔哩】 https://b23.tv/abc1234');
  expect(bili.platform).toBe('bilibili');
  expect(bili.hintTitle).toBe('用AI做一个面试教练');

  expect(parseShareText('https://youtu.be/dQw4w9WgXcQ').platform).toBe('youtube');
  expect(extractYoutubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  expect(parseShareText('https://mp.weixin.qq.com/s/abcdef').platform).toBe('wechat');
});

test('短链逐跳 SSRF：跳转到私网被拦截，公网 302 正常还原', async () => {
  const privateFetch = async (): Promise<Response> =>
    new Response('', { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
  await expect(
    followRedirects('https://example.com/a', { fetchImpl: privateFetch }),
  ).rejects.toThrow();

  let calls = 0;
  const publicFetch = async (): Promise<Response> => {
    calls += 1;
    if (calls === 1) {
      return new Response('', { status: 302, headers: { location: 'https://example.com/final' } });
    }
    return new Response('ok', { status: 200 });
  };
  const result = await followRedirects('https://example.com/short', { fetchImpl: publicFetch });
  expect(result.finalUrl).toBe('https://example.com/final');
  expect(result.hops.length).toBeGreaterThanOrEqual(1);
});

test('GitHub 公开 API 映射 stars→点赞、forks→收藏', () => {
  const items = mapGithubRepos({
    items: [
      {
        id: 1,
        full_name: 'a/b',
        html_url: 'https://github.com/a/b',
        stargazers_count: 1200,
        forks_count: 30,
        owner: { login: 'a' },
      },
    ],
  });
  expect(items).toHaveLength(1);
  expect(items[0]?.likes).toBe(1200);
  expect(items[0]?.collects).toBe(30);
});

test('RSS 2.0 与 Atom 解析：CDATA/实体/链接去重', () => {
  const rss = `<rss><channel><item><title><![CDATA[AI &amp; 工具]]></title><link>https://example.com/a</link><description><![CDATA[<p>Hello &amp; world</p>]]></description><pubDate>Tue, 09 Dec 2026 10:00:00 GMT</pubDate></item><item><title>重复</title><link>https://example.com/a</link></item></channel></rss>`;
  const rssItems = parseFeedXml(rss, '2026-12-09T00:00:00.000Z');
  expect(rssItems).toHaveLength(1);
  expect(rssItems[0]?.title).toBe('AI & 工具');
  expect(rssItems[0]?.summary).toContain('Hello & world');

  const atom = `<feed><entry><title>Atom 标题</title><link rel="alternate" href="https://example.com/atom"/><summary>摘要 &lt;ok&gt;</summary><updated>2026-12-09T10:00:00Z</updated></entry></feed>`;
  const atomItems = parseFeedXml(atom, '2026-12-09T00:00:00.000Z');
  expect(atomItems[0]?.url).toBe('https://example.com/atom');
  expect(atomItems[0]?.summary).toContain('摘要');
});

test('对标博主中位数、2× 爆款与评赞比确定性算法', () => {
  const works = [
    {
      id: '1',
      title: 'a',
      views: 1000,
      likes: 100,
      comments: 10,
      collects: null,
      shares: null,
      publishedAt: new Date().toISOString(),
      creatorId: 'c',
      platformItemId: null,
      url: null,
      coverUrl: null,
      durationSec: null,
      transcript: null,
      createdAt: '',
      updatedAt: '',
    },
    { id: '2', title: 'b', views: 2000, likes: 200, comments: 20 },
    { id: '3', title: 'c', views: 3000, likes: 300, comments: 30 },
    { id: '4', title: 'd', views: 10000, likes: 500, comments: 100 },
  ] as CreatorWork[];
  expect(medianOf([1, 5, 2, 3])).toBe(3);
  const overview = computeOverview(works, 'views');
  expect(overview.median).toBe(2500);
  expect(overview.hitThreshold).toBe(5000);
  expect(overview.hitCount).toBe(1);
  expect(overview.hits[0]?.ratio).toBe(4);
  expect(overview.commentLikeRatio).toBe(14.5);
  expect(overview.last30Count).toBe(1);
});
