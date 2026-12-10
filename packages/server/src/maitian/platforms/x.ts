import type { ChromiumCdpDriver } from '../../browser/cdp-driver.js';
import { parseMaitianNum } from '../parse-num.js';
import {
  loggedOut,
  toIso,
  unknownState,
  type MaitianPlatformAdapter,
  type PlatformCheckResult,
  type PlatformFollowersResult,
  type PlatformWorkItem,
} from './types.js';

const LOGIN_URL = 'https://x.com/home';

interface XHomeRaw {
  href: string;
  profileHref: string;
  nickname: string;
}

const X_HOME_SCRIPT = `(() => {
  const textOf = (el) => (el && (el.innerText || el.textContent) ? (el.innerText || el.textContent).trim() : '');
  const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
  const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  return {
    href: location.href,
    profileHref: profileLink ? (profileLink.getAttribute('href') || '') : '',
    nickname: textOf(switcher)
  };
})()`;

async function check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult> {
  try {
    return await driver.withTab(
      LOGIN_URL,
      async (tab) => {
        const state = await tab.waitForValue<XHomeRaw>(X_HOME_SCRIPT, {
          timeoutMs: 15_000,
          intervalMs: 1000,
          accept: (value) =>
            value !== null &&
            (value.profileHref.length > 0 ||
              /\/i\/flow\/login|\/login/.test(value.href)),
        });
        if (state === null) {
          return unknownState('15 秒内未读取到 X 个人主页入口');
        }
        if (/\/i\/flow\/login|\/login/.test(state.href)) {
          return loggedOut('X 跳转到 /i/flow/login 或 /login');
        }
        if (state.profileHref.length === 0) {
          return unknownState('X 未找到 AppTabBar_Profile_Link');
        }
        const handle = state.profileHref.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, '').split(/[/?#]/)[0] ?? '';
        return {
          loggedIn: true,
          status: 'logged_in',
          nickname: state.nickname.trim().length > 0 ? state.nickname.trim() : handle || null,
          avatarUrl: null,
          platformUid: handle.length > 0 ? handle : null,
          profileUrl: handle.length > 0 ? `https://x.com/${handle}` : null,
          reason: null,
        };
      },
      { rateLimitKey: 'maitian:x', initialWaitMs: 4000, timeoutMs: 35_000, skipHumanGate: true, background: true },
    );
  } catch (error) {
    return unknownState(error instanceof Error ? error.message : String(error));
  }
}

async function collectFollowers(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformFollowersResult> {
  if (checkResult.profileUrl === null) {
    throw new Error('X 未解析到本人主页 handle');
  }
  return driver.withTab(
    checkResult.profileUrl,
    async (tab) => {
      const text = await tab.waitForValue<string>(
        `(() => {
          const link = document.querySelector('a[href$="/verified_followers"], a[href$="/followers"]');
          return link ? (link.innerText || link.textContent || '').trim() : '';
        })()`,
        {
          timeoutMs: 15_000,
          intervalMs: 1000,
          accept: (value) => value !== null && value.length > 0,
        },
      );
      const total = text === null ? null : parseMaitianNum(text);
      if (total === null) {
        throw new Error('15 秒内未读取到 X 粉丝数');
      }
      return { total, nickname: checkResult.nickname, history: [] };
    },
    { rateLimitKey: 'maitian:x', initialWaitMs: 4000, timeoutMs: 35_000, skipHumanGate: true, background: true },
  );
}

interface XTweetRaw {
  id: string;
  title: string;
  publishedAt: string | null;
  ariaLabel: string;
}

const X_TWEETS_SCRIPT = `(() => {
  const out = [];
  for (const article of Array.from(document.querySelectorAll('article'))) {
    const timeEl = article.querySelector('time');
    const link = timeEl ? timeEl.closest('a[href*="/status/"]') : article.querySelector('a[href*="/status/"]');
    const href = link ? link.href : '';
    const id = (href.match(/\\/status\\/(\\d+)/) || [])[1] || '';
    if (!id) continue;
    const titleEl = article.querySelector('[data-testid="tweetText"]');
    const title = titleEl ? (titleEl.innerText || titleEl.textContent || '').trim().split('\\n')[0] : '';
    const group = article.querySelector('[role="group"][aria-label]');
    out.push({
      id,
      title: title || id,
      publishedAt: timeEl ? timeEl.getAttribute('datetime') : null,
      ariaLabel: group ? group.getAttribute('aria-label') : ''
    });
    if (out.length >= 20) break;
  }
  return out;
})()`;

function metricFromAria(label: string, patterns: RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(label);
    if (match?.[1] !== undefined) {
      return parseMaitianNum(match[1]);
    }
  }
  return null;
}

async function collectWorks(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformWorkItem[]> {
  if (checkResult.profileUrl === null) {
    throw new Error('X 未解析到本人主页 handle');
  }
  return driver.withTab(
    checkResult.profileUrl,
    async (tab) => {
      await tab.waitForValue<number>(`document.querySelectorAll('article').length`, {
        timeoutMs: 15_000,
        intervalMs: 1000,
        accept: (value) => typeof value === 'number' && value > 0,
      });
      const rows = (await tab.evaluateSafe<XTweetRaw[]>(X_TWEETS_SCRIPT, 15_000)) ?? [];
      return rows.map((row) => ({
        platformWorkId: row.id,
        title: row.title,
        url: `https://x.com/i/status/${row.id}`,
        coverUrl: null,
        publishedAt: toIso(row.publishedAt),
        views: metricFromAria(row.ariaLabel, [/([\d,.KM]+)\s*views?/i, /([\d,.万]+)\s*次查看/]),
        likes: metricFromAria(row.ariaLabel, [/([\d,.KM]+)\s*likes?/i, /([\d,.万]+)\s*次喜欢/]),
        comments: metricFromAria(row.ariaLabel, [/([\d,.KM]+)\s*repl(?:y|ies)/i, /([\d,.万]+)\s*条回复/]),
        collects: metricFromAria(row.ariaLabel, [/([\d,.KM]+)\s*bookmarks?/i, /([\d,.万]+)\s*个书签/]),
        shares: metricFromAria(row.ariaLabel, [/([\d,.KM]+)\s*reposts?/i, /([\d,.万]+)\s*次转帖/]),
      }));
    },
    { rateLimitKey: 'maitian:x', initialWaitMs: 4000, timeoutMs: 45_000, skipHumanGate: true, background: true },
  );
}

export const xAdapter: MaitianPlatformAdapter = {
  id: 'x',
  label: 'X',
  loginUrl: LOGIN_URL,
  check,
  collectFollowers,
  collectWorks,
};
