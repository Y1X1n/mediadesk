import { MediaDeskError } from '../infra/errors.js';
import { safeFetch } from '../infra/ssrf.js';
import type { ChromiumCdpDriver, CdpTab } from '../browser/cdp-driver.js';
import {
  parseBilibiliCardJson,
  parseBilibiliSpaceRaw,
  parseBilibiliWorksJson,
  parseDouyinRaw,
  parseXhsRaw,
  parseYoutubeSearchIds,
  parseYoutubeVideosJson,
} from './parse.js';
import type {
  BilibiliSpaceRawProfile,
  CollectedProfile,
  CollectedWork,
  CollectorResult,
  DouyinRawProfile,
  XhsRawProfile,
} from './types.js';

const MAX_ITEMS = 30;
const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Referer: 'https://www.bilibili.com/',
  Accept: 'application/json, text/plain, */*',
};

export interface CollectInput {
  platform: string;
  uid?: string | null;
  profileUrl: string;
  cdp: ChromiumCdpDriver;
  getYoutubeApiKey?: () => Promise<string | undefined>;
}

function limitWorks(works: CollectedWork[], maxItems: number): CollectedWork[] {
  return works.filter((work) => work.title.trim().length > 0).slice(0, Math.min(100, maxItems));
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const response = await safeFetch(url, { headers });
  if (!response.ok) {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      `公开接口返回 HTTP ${response.status}：${url}`,
    );
  }
  return response.json();
}

export async function collectBilibili(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  const uid =
    input.uid ??
    /space\.bilibili\.com\/(\d+)/.exec(input.profileUrl)?.[1] ??
    /mid=(\d+)/.exec(input.profileUrl)?.[1] ??
    null;
  if (uid === null) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'B 站对标号缺少 UID，无法采集。');
  }
  try {
    const card = await fetchJson(
      `https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(uid)}`,
      BROWSER_HEADERS,
    );
    const profile = parseBilibiliCardJson(card);
    let works: CollectedWork[] = [];
    try {
      const list = await fetchJson(
        `https://api.bilibili.com/x/space/arc/search?mid=${encodeURIComponent(uid)}&ps=30&pn=1`,
        BROWSER_HEADERS,
      );
      works = parseBilibiliWorksJson(list);
    } catch {
      works = [];
    }
    if (works.length === 0) {
      const space = await collectBilibiliSpaceViaChromium(input, maxItems);
      works = space.works;
    }
    return { profile, works: limitWorks(works, maxItems), source: 'bilibili-api' };
  } catch (error) {
    if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
      throw error;
    }
    return collectBilibiliSpaceViaChromium(input, maxItems);
  }
}

async function collectBilibiliSpaceViaChromium(
  input: CollectInput,
  maxItems: number,
): Promise<CollectorResult> {
  const profileUrl = input.profileUrl.includes('space.bilibili.com')
    ? input.profileUrl
    : `https://space.bilibili.com/${input.uid ?? ''}/video`;
  return input.cdp.withTab(
    profileUrl,
    async (tab) => {
      await input.cdp.detectHumanGate(tab, 'bilibili');
      await tab.waitFor('document.querySelectorAll(\'a[href*="/video/BV"]\').length > 0', 12_000);
      const raw = await tab.evaluate<BilibiliSpaceRawProfile>(BILIBILI_SPACE_SCRIPT);
      const parsed = parseBilibiliSpaceRaw(raw);
      const works = limitWorks(parsed.works, maxItems);
      return {
        profile: { ...parsed.profile, profileUrl: raw.pageUrl || profileUrl },
        works,
        source: 'chromium',
      };
    },
    { rateLimitKey: 'bilibili', waitMs: 1200, timeoutMs: 45_000 },
  );
}

export async function collectDouyin(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  return input.cdp.withTab(
    input.profileUrl,
    async (tab) => {
      await input.cdp.detectHumanGate(tab, 'douyin');
      await tab.waitFor('document.querySelectorAll(\'a[href*="/video/"]\').length > 0', 12_000);
      for (let i = 0; i < 3; i += 1) {
        await tab.scrollContainer();
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      const raw = await tab.evaluate<DouyinRawProfile>(DOUYIN_SCRIPT);
      const parsed = parseDouyinRaw(raw);
      return {
        profile: { ...parsed.profile, profileUrl: raw.pageUrl || input.profileUrl },
        works: limitWorks(parsed.works, maxItems),
        source: 'chromium',
      };
    },
    { rateLimitKey: 'douyin', waitMs: 1500, timeoutMs: 60_000 },
  );
}

export async function collectXiaohongshu(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  return input.cdp.withTab(
    input.profileUrl,
    async (tab) => {
      await input.cdp.detectHumanGate(tab, 'xiaohongshu');
      await tab.waitFor(
        'document.querySelectorAll(\'a[href*="/explore/"], a[href*="/discovery/item/"]\').length > 0',
        12_000,
      );
      for (let i = 0; i < 2; i += 1) {
        await tab.scrollContainer();
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      const raw = await tab.evaluate<XhsRawProfile>(XHS_SCRIPT);
      const parsed = parseXhsRaw(raw);
      return {
        profile: { ...parsed.profile, profileUrl: raw.pageUrl || input.profileUrl },
        works: limitWorks(parsed.works, maxItems),
        source: 'chromium',
      };
    },
    { rateLimitKey: 'xiaohongshu', waitMs: 1500, timeoutMs: 60_000 },
  );
}

export async function collectYoutube(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  const key = await input.getYoutubeApiKey?.();
  const channelId = input.uid ?? /channel\/([^/?#]+)/.exec(input.profileUrl)?.[1] ?? null;
  if (key !== undefined && key.trim().length > 0 && channelId !== null) {
    const search = await fetchJson(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${encodeURIComponent(channelId)}&order=date&maxResults=30&type=video&key=${encodeURIComponent(key)}`,
      { Accept: 'application/json' },
    );
    const ids = parseYoutubeSearchIds(search).slice(0, maxItems);
    if (ids.length > 0) {
      const videos = await fetchJson(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(ids.join(','))}&key=${encodeURIComponent(key)}`,
        { Accept: 'application/json' },
      );
      const parsed = parseYoutubeVideosJson(videos);
      return {
        profile: {
          platform: 'youtube',
          uid: channelId,
          name: parsed.name.length > 0 ? parsed.name : input.profileUrl,
          profileUrl: `https://www.youtube.com/channel/${channelId}`,
          avatarUrl: null,
          bio: '',
          ipLocation: null,
          followers: null,
          totalLikes: null,
          totalWorks: parsed.works.length,
        },
        works: limitWorks(parsed.works, maxItems),
        source: 'youtube-api',
      };
    }
  }
  return input.cdp.withTab(
    input.profileUrl.endsWith('/videos') ? input.profileUrl : `${input.profileUrl}/videos`,
    async (tab) => {
      await input.cdp.detectHumanGate(tab, 'youtube');
      await tab.waitFor('document.querySelectorAll(\'a[href*="/watch?v="]\').length > 0', 15_000);
      for (let i = 0; i < 2; i += 1) {
        await tab.scrollContainer();
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      const raw = await tab.evaluate<YoutubeRawProfile>(YOUTUBE_SCRIPT);
      return {
        profile: {
          platform: 'youtube',
          uid: channelId,
          name: raw.nickname.trim().length > 0 ? raw.nickname.trim() : raw.pageUrl,
          profileUrl: raw.pageUrl || input.profileUrl,
          avatarUrl: raw.avatarUrl,
          bio: raw.bio.trim(),
          ipLocation: null,
          followers: null,
          totalLikes: null,
          totalWorks: raw.works.length,
        },
        works: limitWorks(
          raw.works.map((work) => ({
            platformItemId: /[?&]v=([^&]+)/.exec(work.url)?.[1] ?? null,
            title: work.title,
            url: work.url,
            coverUrl: work.coverUrl,
            publishedAt: null,
            durationSec: null,
            views: null,
            likes: null,
            collects: null,
            shares: null,
            comments: null,
          })),
          maxItems,
        ),
        source: 'chromium',
      };
    },
    { rateLimitKey: 'youtube', waitMs: 1500, timeoutMs: 60_000 },
  );
}

export async function collectCreator(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  switch (input.platform) {
    case 'bilibili':
      return collectBilibili(input, maxItems);
    case 'douyin':
      return collectDouyin(input, maxItems);
    case 'xiaohongshu':
    case 'xhs':
      return collectXiaohongshu(input, maxItems);
    case 'youtube':
      return collectYoutube(input, maxItems);
    default:
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        `平台「${input.platform}」暂不支持 CDP 公开主页采集；请使用 CSV 导入或手动补录。`,
      );
  }
}

interface YoutubeRawProfile {
  pageUrl: string;
  nickname: string;
  bio: string;
  avatarUrl: string | null;
  works: Array<{ url: string; title: string; coverUrl: string | null }>;
}

const DOUYIN_SCRIPT = `(() => {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const nickname = txt(q('[data-e2e="user-title"]')) || txt(q('h1')) || document.title.replace(/\\s*-\\s*抖音.*$/, '');
  const bio = txt(q('[data-e2e="user-desc"]')) || txt(q('.user-desc')) || '';
  const stats = txt(q('[data-e2e="user-info"]')) || txt(q('.user-info')) || txt(document.body).slice(0, 800);
  const avatarEl = q('[data-e2e="user-avatar"] img') || q('.avatar img') || q('img');
  const seen = new Set();
  const works = [];
  for (const anchor of all('a[href*="/video/"]')) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const card = anchor.closest('li') || anchor.closest('[data-e2e="user-post-item"]') || anchor.parentElement;
    const cardText = txt(card);
    const title = (txt(anchor).split('\\n').map((line) => line.trim()).filter(Boolean)[0] || cardText.split('\\n').map((line) => line.trim()).filter(Boolean)[0] || '');
    if (!title) continue;
    const likeMatch = cardText.match(/([\\d.,]+\\s*[万亿wW]?)\\s*(?:点赞|赞)/);
    const dateMatch = cardText.match(/(\\d+\\s*(?:分钟|小时|天|周)前|昨天|前天|\\d{1,2}月\\d{1,2}日)/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ url: href, title, likesText: likeMatch ? likeMatch[1] : '', coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '' });
    if (works.length >= 60) break;
  }
  return { pageUrl: location.href, nickname, bio, avatarUrl: avatarEl ? avatarEl.src : null, statsText: stats, works };
})()`;

const XHS_SCRIPT = `(() => {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const nickname = txt(q('.user-name')) || txt(q('.user-nickname')) || txt(q('h1')) || document.title.replace(/\\s*-\\s*小红书.*$/, '');
  const bio = txt(q('.user-desc')) || txt(q('.user-bio')) || '';
  const stats = txt(q('.user-interactions')) || txt(q('.user-info')) || txt(document.body).slice(0, 800);
  const avatarEl = q('.avatar img') || q('.user-avatar img') || q('img');
  const seen = new Set();
  const works = [];
  for (const anchor of all('a[href*="/explore/"], a[href*="/discovery/item/"]')) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const card = anchor.closest('section') || anchor.closest('li') || anchor.parentElement;
    const cardText = txt(card);
    const title = (txt(anchor).split('\\n').map((line) => line.trim()).filter(Boolean)[0] || cardText.split('\\n').map((line) => line.trim()).filter(Boolean)[0] || (anchor.querySelector('img') ? anchor.querySelector('img').alt : ''));
    if (!title) continue;
    const likeMatch = cardText.match(/([\\d.,]+\\s*[万亿wW]?)\\s*(?:赞|点赞)/);
    const dateMatch = cardText.match(/(\\d+\\s*(?:分钟|小时|天|周)前|昨天|前天|\\d{1,2}-\\d{1,2})/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ url: href, title, likesText: likeMatch ? likeMatch[1] : '', coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '' });
    if (works.length >= 60) break;
  }
  return { pageUrl: location.href, nickname, bio, avatarUrl: avatarEl ? avatarEl.src : null, statsText: stats, works };
})()`;

const BILIBILI_SPACE_SCRIPT = `(() => {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const nickname = txt(q('.nickname')) || txt(q('h1')) || document.title.replace(/\\s*-\\s*哔哩哔哩.*$/, '');
  const bio = txt(q('.sign')) || txt(q('.user-sign')) || '';
  const stats = txt(q('.n-statistics')) || txt(q('.user-statistics')) || txt(document.body).slice(0, 800);
  const avatarEl = q('.bili-avatar img') || q('.avatar img') || q('img');
  const seen = new Set();
  const works = [];
  for (const anchor of all('a[href*="/video/BV"]')) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const bvid = (href.match(/\\/video\\/(BV[0-9A-Za-z]+)/) || [])[1] || '';
    const card = anchor.closest('.bili-video-card') || anchor.closest('li') || anchor.parentElement;
    const cardText = txt(card);
    const title = (txt(anchor).split('\\n').map((line) => line.trim()).filter(Boolean)[0] || cardText.split('\\n').map((line) => line.trim()).filter(Boolean)[0] || '');
    if (!title || !bvid) continue;
    const viewMatch = cardText.match(/([\\d.,]+\\s*[万亿wW]?)\\s*(?:播放|观看)/);
    const commentMatch = cardText.match(/([\\d.,]+\\s*[万亿wW]?)\\s*(?:评论|弹幕)/);
    const durationMatch = cardText.match(/(\\d{1,2}:\\d{2}(?::\\d{2})?)/);
    const dateMatch = cardText.match(/(\\d+\\s*(?:分钟|小时|天|周)前|昨天|前天|\\d{4}-\\d{1,2}-\\d{1,2})/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ bvid, title, coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '', viewsText: viewMatch ? viewMatch[1] : '', commentsText: commentMatch ? commentMatch[1] : '', durationText: durationMatch ? durationMatch[1] : '' });
    if (works.length >= 60) break;
  }
  return { pageUrl: location.href, nickname, bio, avatarUrl: avatarEl ? avatarEl.src : null, statsText: stats, works };
})()`;

const YOUTUBE_SCRIPT = `(() => {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const nickname = txt(q('yt-page-header h1')) || txt(q('h1')) || document.title.replace(/\\s*-\\s*YouTube.*$/, '');
  const bio = txt(q('#description')) || '';
  const avatarEl = q('#avatar img') || q('yt-page-header img') || q('img');
  const seen = new Set();
  const works = [];
  for (const anchor of all('a[href*="/watch?v="]')) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const title = txt(anchor) || (anchor.getAttribute('title') || '');
    if (!title) continue;
    const card = anchor.closest('ytd-rich-item-renderer') || anchor.closest('ytd-grid-video-renderer') || anchor.parentElement;
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ url: href, title, coverUrl: img ? (img.src || img.getAttribute('data-thumb') || null) : null });
    if (works.length >= 60) break;
  }
  return { pageUrl: location.href, nickname, bio, avatarUrl: avatarEl ? avatarEl.src : null, works };
})()`;

export type { CdpTab, CollectedProfile };
