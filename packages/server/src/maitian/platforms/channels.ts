import { createHash } from 'node:crypto';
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

const LOGIN_URL = 'https://channels.weixin.qq.com/';
const PLATFORM_URL = 'https://channels.weixin.qq.com/platform';
const FOLLOWER_URL = 'https://channels.weixin.qq.com/platform/statistic/follower';
const POST_URL = 'https://channels.weixin.qq.com/platform/post/list';

/** 1:1 复刻 mdldm-maitian：穿透 wujie-app Shadow DOM 的 TreeWalker 文本采集。 */
const SHADOW_TEXT = `(() => {
  const host = document.querySelector('wujie-app');
  const R = host && host.shadowRoot ? host.shadowRoot : document.body;
  if (!R) return '';
  const w = document.createTreeWalker(R, NodeFilter.SHOW_TEXT);
  const out = []; let x;
  while ((x = w.nextNode())) {
    const p = x.parentElement;
    if (p && /STYLE|SCRIPT/.test(p.tagName)) continue;
    const v = x.textContent.trim().replace(/\\s+/g, ' ');
    if (v) out.push(v);
  }
  return out.join(' | ');
})()`;

interface ChannelsProfileRaw {
  nickname: string;
  avatarUrl: string;
}

const PROFILE_SCRIPT = `(() => {
  const host = document.querySelector('wujie-app');
  const root = host && host.shadowRoot ? host.shadowRoot : document;
  const nickEl = root.querySelector('.finder-nickname, .account-nickname, [class*="nickname"]');
  const avatarEl = root.querySelector('.finder-avatar img, [class*="avatar"] img, img');
  return {
    nickname: nickEl ? (nickEl.innerText || nickEl.textContent || '').trim() : '',
    avatarUrl: avatarEl ? (avatarEl.currentSrc || avatarEl.src || '') : ''
  };
})()`;

async function check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult> {
  try {
    return await driver.withTab(
      PLATFORM_URL,
      async (tab) => {
        const url = await tab.currentUrl();
        if (/\/login/i.test(url)) {
          return loggedOut('视频号跳转到 /login');
        }
        const text = await tab.waitForValue<string>(SHADOW_TEXT, {
          timeoutMs: 16_000,
          intervalMs: 1000,
          accept: (value) =>
            value !== null &&
            /内容管理|数据中心|关注者总数|发表动态|发表视频|首页/.test(value),
        });
        if (text === null) {
          return unknownState('16 秒内未读取到视频号后台内容');
        }
        const profile = await tab.evaluateSafe<ChannelsProfileRaw>(PROFILE_SCRIPT, 5000);
        return {
          loggedIn: true,
          status: 'logged_in',
          nickname: profile?.nickname.trim() || null,
          avatarUrl: profile?.avatarUrl || null,
          platformUid: null,
          profileUrl: null,
          reason: null,
        };
      },
      { rateLimitKey: 'maitian:channels', initialWaitMs: 4000, timeoutMs: 35_000, skipHumanGate: true, background: true },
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
    FOLLOWER_URL,
    async (tab) => {
      const text = await tab.waitForValue<string>(SHADOW_TEXT, {
        timeoutMs: 16_000,
        intervalMs: 2000,
        accept: (value) => value !== null && /关注者总数 \| \d/.test(value),
      });
      if (text === null) {
        throw new Error('16 秒内未读取到视频号「关注者总数」');
      }
      const totalMatch = /关注者总数 \| ([\d,.万]+)/.exec(text);
      const total = totalMatch?.[1] === undefined ? null : parseMaitianNum(totalMatch[1]);
      if (total === null) {
        throw new Error('视频号页面未解析到关注者总数');
      }
      const history: Array<{ day: string; total?: number | null; gain?: number | null; loss?: number | null }> = [];
      const pattern = /(\d{4})\/(\d{1,2})\/(\d{1,2}) \| (-?[\d,]+) \| ([\d,]+) \| ([\d,]+) \| ([\d,]+)/g;
      for (const match of text.matchAll(pattern)) {
        const day = dayOf(`${match[1]}-${match[2]}-${match[3]}`);
        if (day === null) {
          continue;
        }
        history.push({
          day,
          total: parseMaitianNum(match[7]),
          gain: parseMaitianNum(match[5]),
          loss: parseMaitianNum(match[6]),
        });
      }
      return {
        total,
        nickname: checkResult.nickname,
        history: history.slice(-7),
      };
    },
    { rateLimitKey: 'maitian:channels', initialWaitMs: 6000, timeoutMs: 40_000, skipHumanGate: true, background: true },
  );
}

interface ChannelsPostRaw {
  objectId: string;
  title: string;
  publishedText: string;
  url: string;
  metrics: Record<string, number | null>;
}

const POSTS_SCRIPT = `(() => {
  const host = document.querySelector('wujie-app');
  const root = host && host.shadowRoot ? host.shadowRoot : document;
  if (!root) return [];
  const out = [];
  const metricPattern = { views: /eyes/i, likes: /outlined-like/i, comments: /comment/i, shares: /icon-share/i, recommend: /thumb/i };
  for (const item of Array.from(root.querySelectorAll('.post-feed-item'))) {
    const text = (item.innerText || item.textContent || '').trim();
    const title = text.split('\\n').map((line) => line.trim()).filter(Boolean)[0] || '';
    const link = item.querySelector('a[href]');
    const href = link ? link.href : '';
    const outer = item.outerHTML || '';
    const objectId = (/objectId=([^&"']+)/.exec(href) || /objectId["':\\s]+([A-Za-z0-9_-]+)/.exec(outer) || [])[1] || '';
    const publishedMatch = text.match(/(\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d+\\s*(?:分钟|小时|天|周)前|昨天|前天)/);
    const metrics = {};
    for (const dataItem of Array.from(item.querySelectorAll('.data-item'))) {
      const icon = dataItem.querySelector('svg, i, [class*=icon], [class*=Icon]');
      const key = ((dataItem.className || '') + ' ' + (icon ? (icon.className && icon.className.baseVal !== undefined ? icon.className.baseVal : icon.className) || '' : '')).toString();
      const svg = dataItem.querySelector('svg');
      const svgClass = svg ? (svg.getAttribute('class') || '') : '';
      const useHref = dataItem.querySelector('use') ? (dataItem.querySelector('use').getAttribute('xlink:href') || '') : '';
      const haystack = key + ' ' + svgClass + ' ' + useHref;
      const numberMatch = /([\\d.,]+\\s*[万亿wW]?)/.exec((dataItem.innerText || dataItem.textContent || '').trim());
      const value = numberMatch ? numberMatch[1] : null;
      for (const [name, pattern] of Object.entries(metricPattern)) {
        if (pattern.test(haystack)) {
          metrics[name] = value;
          break;
        }
      }
    }
    out.push({
      objectId,
      title,
      publishedText: publishedMatch ? publishedMatch[1] : '',
      url: href,
      metrics,
    });
    if (out.length >= 100) break;
  }
  return out;
})()`;

function stableWorkId(raw: ChannelsPostRaw): string {
  if (raw.objectId.trim().length > 0) {
    return raw.objectId.trim();
  }
  return createHash('sha1').update(`${raw.title}${raw.publishedText}`).digest('hex').slice(0, 16);
}

async function collectWorks(
  driver: ChromiumCdpDriver,
  _checkResult: PlatformCheckResult,
): Promise<PlatformWorkItem[]> {
  return driver.withTab(
    POST_URL,
    async (tab) => {
      const ready = await tab.waitForValue<number>(
        `(() => {
          const host = document.querySelector('wujie-app');
          const root = host && host.shadowRoot ? host.shadowRoot : document;
          return root ? root.querySelectorAll('.post-feed-item').length : 0;
        })()`,
        { timeoutMs: 20_000, intervalMs: 1000, accept: (value) => typeof value === 'number' && value > 0 },
      );
      if (ready === null) {
        return [];
      }
      const raw = (await tab.evaluateSafe<ChannelsPostRaw[]>(POSTS_SCRIPT, 20_000)) ?? [];
      return raw.map((item) => ({
        platformWorkId: stableWorkId(item),
        title: item.title || stableWorkId(item),
        url: item.url || null,
        publishedAt: (() => {
          const day = dayOf(item.publishedText);
          return day === null ? null : new Date(`${day}T00:00:00+08:00`).toISOString();
        })(),
        views: parseMaitianNum(item.metrics['views']),
        likes: parseMaitianNum(item.metrics['likes']),
        comments: parseMaitianNum(item.metrics['comments']),
        collects: null,
        shares: parseMaitianNum(item.metrics['shares']),
        extra: { 推荐: parseMaitianNum(item.metrics['recommend']) },
      }));
    },
    { rateLimitKey: 'maitian:channels', initialWaitMs: 6000, timeoutMs: 60_000, skipHumanGate: true, background: true },
  );
}

export const channelsAdapter: MaitianPlatformAdapter = {
  id: 'channels',
  label: '视频号',
  loginUrl: LOGIN_URL,
  check,
  collectFollowers,
  collectWorks,
};
