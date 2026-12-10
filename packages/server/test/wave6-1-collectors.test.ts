import { describe, expect, test } from 'vitest';
import { expandShortLink, collectCreator } from '../src/benchmark/collectors.js';
import { parseDouyinRaw, parseXhsRaw, parseYoutubeInitialData } from '../src/benchmark/parse.js';
import { parseYoutubeSearchHtml } from '../src/radar/discover-service.js';
import { DEFAULT_RESEARCH_CONFIG } from '../src/research/web-search.js';
import { buildItemScript } from '../src/resolver/cdp-parse.js';

describe('v6.1 对标采集与自研搜索加固', () => {
  test('研究默认后端顺序为 chromium → searxng（不再默认依赖付费搜索）', () => {
    expect(DEFAULT_RESEARCH_CONFIG.order).toEqual(['chromium', 'searxng']);
    expect(DEFAULT_RESEARCH_CONFIG.chromiumEngine).toBe('bing');
  });

  test('抖音无「赞」字卡片：从图标旁裸数字读取点赞，并优先 RENDER_DATA 精确值', () => {
    const parsed = parseDouyinRaw({
      pageUrl: 'https://www.douyin.com/user/MS4wLjABAAAA',
      nickname: '门店阿强',
      bio: '门店引流',
      avatarUrl: null,
      statsText: '粉丝 12.3万 获赞 88万 IP属地：广东',
      renderFollowers: 123456,
      renderLikes: 880000,
      works: [
        {
          url: 'https://www.douyin.com/video/7300000000000000001',
          title: '冬天门店没客流',
          likesText: '1.2万',
          coverUrl: null,
          publishedText: '3天前',
        },
      ],
    });
    expect(parsed.profile.followers).toBe(123456);
    expect(parsed.profile.totalLikes).toBe(880000);
    expect(parsed.works[0]?.likes).toBe(12000);
    expect(parsed.works[0]?.platformItemId).toBe('7300000000000000001');
  });

  test('小红书 __INITIAL_STATE__ 精确粉丝/获赞与 DOM 兜底点赞', () => {
    const parsed = parseXhsRaw({
      pageUrl: 'https://www.xiaohongshu.com/user/profile/abc',
      nickname: '小绿书老板娘',
      bio: '',
      avatarUrl: null,
      statsText: '粉丝 1.1万 获赞与收藏 8.8万',
      stateFans: 11234,
      stateLiked: 88990,
      works: [
        {
          url: 'https://www.xiaohongshu.com/explore/note1',
          title: '开店三个月踩过的五个坑',
          likesText: '3,201',
          coverUrl: null,
          publishedText: '2天前',
        },
      ],
    });
    expect(parsed.profile.followers).toBe(11234);
    expect(parsed.profile.totalLikes).toBe(88990);
    expect(parsed.works[0]?.likes).toBe(3201);
    expect(parsed.works[0]?.platformItemId).toBe('note1');
  });

  test('YouTube ytInitialData 零 API Key 提取频道与视频', () => {
    const initialData = JSON.stringify({
      metadata: {
        channelMetadataRenderer: {
          title: '门店增长实验室',
          description: '门店引流实操频道',
          channelUrl: 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv',
          avatar: { thumbnails: [{ url: 'https://img.example/avatar.jpg' }] },
        },
      },
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  richGridRenderer: {
                    contents: [
                      {
                        richItemRenderer: {
                          content: {
                            videoRenderer: {
                              videoId: 'dQw4w9WgXcQ',
                              title: { runs: [{ text: '门店引流 3 步法' }] },
                              viewCountText: { simpleText: '1.2万次观看' },
                              publishedTimeText: { simpleText: '3天前' },
                              thumbnail: { thumbnails: [{ url: 'https://img.example/cover.jpg' }] },
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    });
    const parsed = parseYoutubeInitialData(initialData);
    expect(parsed.channelId).toBe('UCabcdefghijklmnopqrstuv');
    expect(parsed.name).toBe('门店增长实验室');
    expect(parsed.bio).toContain('门店引流');
    expect(parsed.avatarUrl).toBe('https://img.example/avatar.jpg');
    expect(parsed.works[0]?.platformItemId).toBe('dQw4w9WgXcQ');
    expect(parsed.works[0]?.views).toBe(12000);
    expect(parsed.works[0]?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  test('雷达 YouTube 栏目改用公开搜索页 ytInitialData（零 API Key）', () => {
    const html = `<script>var ytInitialData = ${JSON.stringify({
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      {
                        videoRenderer: {
                          videoId: 'abc12345678',
                          title: { runs: [{ text: 'AI 剪辑教程' }] },
                          ownerText: { runs: [{ text: '某频道' }] },
                          viewCountText: { simpleText: '12万次观看' },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    })};</script>`;
    const items = parseYoutubeSearchHtml(html);
    expect(items[0]?.videoId).toBe('abc12345678');
    expect(items[0]?.title).toBe('AI 剪辑教程');
    expect(items[0]?.views).toBe(120000);
  });

  test('抖音作品解析脚本读取 RENDER_DATA / data-e2e 精确节点', () => {
    const script = buildItemScript('douyin');
    expect(script).toContain('RENDER_DATA');
    expect(script).toContain('video-player-digg');
    expect(script).toContain('feed-comment-icon');
    expect(script).toContain('video-player-collect');
    expect(script).toContain('video-player-share');
  });

  test('小红书笔记解析脚本读取 __INITIAL_STATE__ noteDetailMap', () => {
    const script = buildItemScript('xiaohongshu');
    expect(script).toContain('__INITIAL_STATE__');
    expect(script).toContain('noteDetailMap');
    expect(script).toContain('interactInfo');
  });

  test('YouTube 视频解析脚本读取 ytInitialPlayerResponse 与 ytInitialData', () => {
    const script = buildItemScript('youtube');
    expect(script).toContain('ytInitialPlayerResponse');
    expect(script).toContain('ytInitialData');
    expect(script).toContain('captionTracks');
  });

  test('非短链 URL 原样返回；未知平台采集给出明确不支持提示', async () => {
    await expect(expandShortLink('https://www.douyin.com/user/abc')).resolves.toBe(
      'https://www.douyin.com/user/abc',
    );
    await expect(
      collectCreator({
        platform: 'weibo',
        profileUrl: 'https://weibo.com/u/1',
        cdp: {} as never,
      }),
    ).rejects.toThrow(/暂不支持/);
  });
});
