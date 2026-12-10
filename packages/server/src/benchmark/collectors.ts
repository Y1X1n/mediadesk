import { MediaDeskError } from '../infra/errors.js';
import { safeFetch } from '../infra/ssrf.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { followRedirects } from '../resolver/redirect.js';
import {
  parseBilibiliCardJson,
  parseBilibiliSpaceRaw,
  parseBilibiliWorksJson,
  parseDouyinRaw,
  parseXhsRaw,
  parseYoutubeInitialData,
} from './parse.js';
import type {
  BilibiliSpaceRawProfile,
  CollectedProfile,
  CollectedWork,
  CollectorResult,
  DouyinRawProfile,
  XhsRawProfile,
  YoutubeInitialDataRaw,
} from './types.js';

const MAX_ITEMS = 30;
const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Referer: 'https://www.bilibili.com/',
  Accept: 'application/json, text/plain, */*',
};

const SHORT_LINK_HOSTS = new Set(['v.douyin.com', 'xhslink.com', 'b23.tv', 'youtu.be']);

export interface CollectInput {
  platform: string;
  uid?: string | null;
  profileUrl: string;
  cdp: ChromiumCdpDriver;
}

function limitWorks(works: CollectedWork[], maxItems: number): CollectedWork[] {
  return works.filter((work) => work.title.trim().length > 0).slice(0, Math.min(100, maxItems));
}

/** 入口统一还原 v.douyin.com / xhslink.com / b23.tv / youtu.be 短链，拿到真实主页 URL。 */
export async function expandShortLink(rawUrl: string): Promise<string> {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (!SHORT_LINK_HOSTS.has(host)) {
      return rawUrl;
    }
  } catch {
    return rawUrl;
  }
  try {
    const redirect = await followRedirects(rawUrl, { fetchImpl: fetch });
    return redirect.finalUrl;
  } catch {
    return rawUrl;
  }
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
  const profileUrl = await expandShortLink(input.profileUrl);
  const uid =
    input.uid ??
    /space\.bilibili\.com\/(\d+)/.exec(profileUrl)?.[1] ??
    /mid=(\d+)/.exec(profileUrl)?.[1] ??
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
      const space = await collectBilibiliSpaceViaChromium({ ...input, profileUrl }, maxItems);
      works = space.works;
    }
    return { profile, works: limitWorks(works, maxItems), source: 'bilibili-api' };
  } catch (error) {
    if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
      throw error;
    }
    return collectBilibiliSpaceViaChromium({ ...input, profileUrl }, maxItems);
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
      await tab.waitForValue<number>(`document.querySelectorAll('a[href*="/video/BV"]').length`, {
        timeoutMs: 12_000,
        intervalMs: 800,
        accept: (value) => typeof value === 'number' && value > 0,
      });
      const raw = await tab.evaluate<BilibiliSpaceRawProfile>(BILIBILI_SPACE_SCRIPT);
      const parsed = parseBilibiliSpaceRaw(raw);
      const works = limitWorks(parsed.works, maxItems);
      return {
        profile: { ...parsed.profile, profileUrl: raw.pageUrl || profileUrl },
        works,
        source: 'chromium',
      };
    },
    { rateLimitKey: 'bilibili', initialWaitMs: 1200, timeoutMs: 45_000 },
  );
}

export async function collectDouyin(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  const profileUrl = await expandShortLink(input.profileUrl);
  return input.cdp.withTab(
    profileUrl,
    async (tab) => {
      await input.cdp.detectHumanGate(tab, 'douyin');
      await tab.waitForValue<number>(
        `document.querySelectorAll('[data-e2e="user-post-item"], a[href*="/video/"]').length`,
        { timeoutMs: 15_000, intervalMs: 1000, accept: (value) => typeof value === 'number' && value > 0 },
      );
      for (let i = 0; i < 3; i += 1) {
        await tab.scrollContainer();
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      const raw = await tab.evaluate<DouyinRawProfile>(DOUYIN_SCRIPT);
      const parsed = parseDouyinRaw(raw);
      return {
        profile: { ...parsed.profile, profileUrl: raw.pageUrl || profileUrl },
        works: limitWorks(parsed.works, maxItems),
        source: 'chromium',
      };
    },
    { rateLimitKey: 'douyin', initialWaitMs: 1500, timeoutMs: 60_000 },
  );
}

export async function collectXiaohongshu(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  const profileUrl = await expandShortLink(input.profileUrl);
  return input.cdp.withTab(
    profileUrl,
    async (tab) => {
      await input.cdp.detectHumanGate(tab, 'xiaohongshu');
      await tab.waitForValue<number>(
        `document.querySelectorAll('a[href*="/explore/"], a[href*="/discovery/item/"]').length`,
        { timeoutMs: 15_000, intervalMs: 1000, accept: (value) => typeof value === 'number' && value > 0 },
      );
      for (let i = 0; i < 2; i += 1) {
        await tab.scrollContainer();
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      const raw = await tab.evaluate<XhsRawProfile>(XHS_SCRIPT);
      const parsed = parseXhsRaw(raw);
      return {
        profile: { ...parsed.profile, profileUrl: raw.pageUrl || profileUrl },
        works: limitWorks(parsed.works, maxItems),
        source: 'chromium',
      };
    },
    { rateLimitKey: 'xiaohongshu', initialWaitMs: 1500, timeoutMs: 60_000 },
  );
}

export async function collectYoutube(
  input: CollectInput,
  maxItems = MAX_ITEMS,
): Promise<CollectorResult> {
  const profileUrl = await expandShortLink(input.profileUrl);
  const videosUrl = /\/videos(?:[?#]|$)/.test(profileUrl)
    ? profileUrl
    : `${profileUrl.replace(/\/+$/, '')}/videos`;
  return input.cdp.withTab(
    videosUrl,
    async (tab) => {
      await input.cdp.detectHumanGate(tab, 'youtube');
      const raw = await tab.waitForValue<YoutubeInitialDataRaw>(
        `(() => {
          const data = window.ytInitialData;
          if (!data) return null;
          return { pageUrl: location.href, initialData: JSON.stringify(data).slice(0, 3_000_000) };
        })()`,
        {
          timeoutMs: 20_000,
          intervalMs: 1000,
          accept: (value) => value !== null && typeof value.initialData === 'string' && value.initialData.length > 200,
        },
      );
      if (raw === null) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          '20 秒内未读取到 YouTube ytInitialData（频道页可能未加载完成）。',
        );
      }
      for (let i = 0; i < 2; i += 1) {
        await tab.scrollContainer();
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      const enriched = await tab.evaluate<YoutubeInitialDataRaw>(
        `(() => {
          const data = window.ytInitialData;
          return { pageUrl: location.href, initialData: data ? JSON.stringify(data) : '' };
        })()`,
      );
      const parsed = parseYoutubeInitialData(enriched.initialData);
      return {
        profile: {
          platform: 'youtube',
          uid: parsed.channelId ?? input.uid ?? null,
          name: parsed.name.length > 0 ? parsed.name : enriched.pageUrl,
          profileUrl: parsed.channelId === null ? enriched.pageUrl : `https://www.youtube.com/channel/${parsed.channelId}`,
          avatarUrl: parsed.avatarUrl,
          bio: parsed.bio,
          ipLocation: null,
          followers: parsed.subscribers,
          totalLikes: null,
          totalWorks: parsed.works.length,
        },
        works: limitWorks(parsed.works, maxItems),
        source: 'chromium',
      };
    },
    { rateLimitKey: 'youtube', initialWaitMs: 1500, timeoutMs: 60_000 },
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

/**
 * 抖音：卡片点赞是「心形图标 + 裸数字」，没有「赞」字。
 * 优先读 [data-e2e="user-post-item"] 内的 span/statistics 数字，再兜底 RENDER_DATA。
 */
const DOUYIN_SCRIPT = `(() => {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const nickname = txt(q('[data-e2e="user-title"]')) || txt(q('h1')) || document.title.replace(/\\s*-\\s*抖音.*$/, '');
  const bio = txt(q('[data-e2e="user-desc"]')) || txt(q('.user-desc')) || '';
  const stats = txt(q('[data-e2e="user-info"]')) || txt(q('.user-info')) || txt(document.body).slice(0, 800);
  const avatarEl = q('[data-e2e="user-avatar"] img') || q('.avatar img') || q('img');
  const numberFromNode = (node) => {
    const spans = Array.from(node.querySelectorAll('span'));
    for (const span of spans) {
      const value = txt(span);
      if (/^[\\d.,]+\\s*[万亿wW]?$/.test(value)) return value;
    }
    const raw = txt(node);
    const bare = raw.match(/(?:^|\\s)([\\d.,]+\\s*[万亿wW]?)(?:\\s|$)/);
    return bare ? bare[1] : '';
  };
  const seen = new Set();
  const works = [];
  for (const anchor of all('a[href*="/video/"]')) {
    const href = anchor.href;
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const card = anchor.closest('[data-e2e="user-post-item"]') || anchor.closest('li') || anchor.parentElement;
    const cardText = txt(card);
    const title = (txt(anchor).split('\\n').map((line) => line.trim()).filter(Boolean)[0] || cardText.split('\\n').map((line) => line.trim()).filter(Boolean)[0] || '');
    if (!title) continue;
    const likeNode = card ? card.querySelector('[data-e2e*="like"], [class*="like"], [class*="digg"]') : null;
    const likesText = likeNode ? numberFromNode(likeNode) : numberFromNode(card || anchor);
    const dateMatch = cardText.match(/(\\d+\\s*(?:分钟|小时|天|周)前|昨天|前天|\\d{1,2}月\\d{1,2}日)/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ url: href, title, likesText, coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '' });
    if (works.length >= 60) break;
  }
  let renderFollowers = null;
  let renderLikes = null;
  try {
    const script = document.querySelector('script#RENDER_DATA');
    if (script) {
      const data = JSON.parse(decodeURIComponent(script.textContent || '{}'));
      const user = data && data.app && data.app.user ? data.app.user : null;
      if (user) {
        renderFollowers = user.followerCount ?? null;
        renderLikes = user.totalFavorited ?? null;
      }
    }
  } catch (e) { /* ignore */ }
  return {
    pageUrl: location.href,
    nickname,
    bio,
    avatarUrl: avatarEl ? avatarEl.src : null,
    statsText: stats,
    renderFollowers,
    renderLikes,
    works
  };
})()`;

/**
 * 小红书：优先读 window.__INITIAL_STATE__.user（精确粉丝/获赞与收藏/笔记），
 * DOM 兜底点赞从 .like-wrapper .count / .count 读取，不依赖卡片里不存在的「赞」字。
 */
const XHS_SCRIPT = `(() => {
  const txt = (el) => (el && el.innerText ? el.innerText : '').trim();
  const q = (selector) => document.querySelector(selector);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const nickname = txt(q('.user-name')) || txt(q('.user-nickname')) || txt(q('h1')) || document.title.replace(/\\s*-\\s*小红书.*$/, '');
  const bio = txt(q('.user-desc')) || txt(q('.user-bio')) || '';
  const stats = txt(q('.user-interactions')) || txt(q('.user-info')) || txt(document.body).slice(0, 800);
  const avatarEl = q('.avatar img') || q('.user-avatar img') || q('img');
  let stateUser = null;
  try {
    const state = window.__INITIAL_STATE__;
    if (state && state.user) {
      stateUser = {
        nickname: state.user.nickname || state.user.nickName || '',
        avatarUrl: state.user.image || state.user.avatar || null,
        bio: state.user.desc || '',
        fans: state.user.fans ?? null,
        liked: state.user.liked ?? state.user.likedCount ?? null,
        notes: state.user.notes ?? null
      };
    }
  } catch (e) { stateUser = null; }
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
    const likeNode = card ? (card.querySelector('.like-wrapper .count') || card.querySelector('.count') || card.querySelector('[class*="like"]')) : null;
    const likeText = likeNode ? txt(likeNode) : '';
    const likesText = /^[\\d.,]+\\s*[万亿wW]?$/.test(likeText)
      ? likeText
      : (cardText.match(/([\\d.,]+\\s*[万亿wW]?)/) || [])[1] || '';
    const dateMatch = cardText.match(/(\\d+\\s*(?:分钟|小时|天|周)前|昨天|前天|\\d{1,2}-\\d{1,2})/);
    const img = anchor.querySelector('img') || (card && card.querySelector('img'));
    works.push({ url: href, title, likesText, coverUrl: img ? img.src : null, publishedText: dateMatch ? dateMatch[1] : '' });
    if (works.length >= 60) break;
  }
  return {
    pageUrl: location.href,
    nickname: (stateUser && stateUser.nickname) || nickname,
    bio: (stateUser && stateUser.bio) || bio,
    avatarUrl: (stateUser && stateUser.avatarUrl) || (avatarEl ? avatarEl.src : null),
    statsText: stats,
    stateFans: stateUser ? stateUser.fans : null,
    stateLiked: stateUser ? stateUser.liked : null,
    works
  };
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

export type { CollectedProfile };
