import type { ChromiumCdpDriver } from '../../browser/cdp-driver.js';
import { parseMaitianNum } from '../parse-num.js';
import {
  dayOf,
  loggedOut,
  unknownState,
  type MaitianPlatformAdapter,
  type PlatformCheckResult,
  type PlatformFollowersResult,
  type PlatformWorkItem,
} from './types.js';

const LOGIN_URL = 'https://studio.youtube.com/';

interface StudioState {
  href: string;
  bodyText: string;
  nickname: string;
}

async function check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult> {
  try {
    return await driver.withTab(
      LOGIN_URL,
      async (tab) => {
        const state = await tab.waitForValue<StudioState>(
          `(() => {
            const textOf = (el) => (el && (el.innerText || el.textContent) ? (el.innerText || el.textContent).trim() : '');
            return {
              href: location.href,
              bodyText: (document.body ? document.body.innerText : '').slice(0, 30000),
              nickname: textOf(document.querySelector('#entity-name')) || textOf(document.querySelector('ytd-channel-name'))
            };
          })()`,
          {
            timeoutMs: 18_000,
            intervalMs: 1000,
            accept: (value) =>
              value !== null &&
              (value.href.includes('accounts.google.com') ||
                /\/channel\/([^/?]+)/.test(value.href) ||
                /当前订阅人数|Current subscribers|频道信息中心|Channel dashboard/.test(value.bodyText)),
          },
        );
        if (state === null) {
          return unknownState('18 秒内未读取到 YouTube Studio 登录态');
        }
        if (state.href.includes('accounts.google.com')) {
          return loggedOut('YouTube Studio 跳转到 accounts.google.com');
        }
        const channelId = /\/channel\/([^/?]+)/.exec(state.href)?.[1] ?? null;
        if (
          channelId !== null ||
          /当前订阅人数|Current subscribers|频道信息中心|Channel dashboard/.test(state.bodyText)
        ) {
          return {
            loggedIn: true,
            status: 'logged_in',
            nickname: state.nickname.trim().length > 0 ? state.nickname.trim() : null,
            avatarUrl: null,
            platformUid: channelId,
            profileUrl: channelId === null ? null : `https://studio.youtube.com/channel/${channelId}`,
            reason: null,
          };
        }
        return unknownState('YouTube Studio 页面未命中频道标识');
      },
      { rateLimitKey: 'maitian:youtube', initialWaitMs: 5000, timeoutMs: 40_000, skipHumanGate: true, background: true },
    );
  } catch (error) {
    return unknownState(error instanceof Error ? error.message : String(error));
  }
}

async function collectFollowers(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformFollowersResult> {
  return driver.withTab(
    LOGIN_URL,
    async (tab) => {
      const value = await tab.waitForValue<{ text: string; count: string }>(
        `(() => {
          const text = document.body ? document.body.innerText : '';
          const match = /(?:当前订阅人数|Current subscribers)\\s*\\n?\\s*([\\d,.]+\\s*[万KM]?)/.exec(text);
          return { text: text.slice(0, 30000), count: match ? match[1] : '' };
        })()`,
        {
          timeoutMs: 20_000,
          intervalMs: 1000,
          accept: (value) => value !== null && value.count.trim().length > 0,
        },
      );
      const total = value === null ? null : parseMaitianNum(value.count);
      if (total === null) {
        throw new Error('20 秒内未读取到 YouTube「当前订阅人数」');
      }
      return { total, nickname: checkResult.nickname, history: [] };
    },
    { rateLimitKey: 'maitian:youtube', initialWaitMs: 5000, timeoutMs: 45_000, skipHumanGate: true, background: true },
  );
}

interface YoutubeRowRaw {
  videoId: string;
  title: string;
  viewsText: string;
  commentsText: string;
  likesText: string;
  dateText: string;
}

const YOUTUBE_ROWS_SCRIPT = `(() => {
  const textOf = (el) => (el && (el.innerText || el.textContent) ? (el.innerText || el.textContent).trim() : '');
  const out = [];
  for (const row of Array.from(document.querySelectorAll('ytcp-video-row'))) {
    const anchor = row.querySelector('a[href*="/video/"]');
    if (!anchor) continue;
    const href = anchor.href || '';
    const videoId = (href.match(/\\/video\\/([^/?]+)/) || [])[1] || '';
    if (!videoId) continue;
    const title = textOf(row.querySelector('#video-title')) || textOf(anchor) || '';
    out.push({
      videoId,
      title,
      viewsText: textOf(row.querySelector('.tablecell-views')),
      commentsText: textOf(row.querySelector('.tablecell-comments')),
      likesText: textOf(row.querySelector('.tablecell-likes')),
      dateText: textOf(row.querySelector('.tablecell-date'))
    });
    if (out.length >= 100) break;
  }
  return out;
})()`;

async function collectWorks(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformWorkItem[]> {
  const channelId = checkResult.platformUid;
  if (channelId === null || channelId.trim().length === 0) {
    throw new Error('YouTube 频道缺少 channelId，无法打开作品列表');
  }
  return driver.withTab(
    LOGIN_URL,
    async (tab) => {
      await tab.navigate(`https://studio.youtube.com/channel/${channelId}/videos/upload`, 40_000);
      const ready = await tab.waitForValue<number>(`document.querySelectorAll('ytcp-video-row').length`, {
        timeoutMs: 30_000,
        intervalMs: 2500,
        accept: (value) => typeof value === 'number' && value > 0,
      });
      if (ready === null) {
        return [];
      }
      const rows = (await tab.evaluateSafe<YoutubeRowRaw[]>(YOUTUBE_ROWS_SCRIPT, 20_000)) ?? [];
      return rows.map((row) => ({
        platformWorkId: row.videoId,
        title: row.title || row.videoId,
        url: `https://www.youtube.com/watch?v=${row.videoId}`,
        coverUrl: null,
        publishedAt: (() => {
          const day = dayOf(row.dateText);
          return day === null ? null : new Date(`${day}T00:00:00Z`).toISOString();
        })(),
        views: parseMaitianNum(row.viewsText),
        likes: parseMaitianNum(row.likesText),
        comments: parseMaitianNum(row.commentsText),
        collects: null,
        shares: null,
      }));
    },
    { rateLimitKey: 'maitian:youtube', initialWaitMs: 5000, timeoutMs: 90_000, skipHumanGate: true, background: true },
  );
}

export const youtubeAdapter: MaitianPlatformAdapter = {
  id: 'youtube',
  label: 'YouTube',
  loginUrl: LOGIN_URL,
  check,
  collectFollowers,
  collectWorks,
};
