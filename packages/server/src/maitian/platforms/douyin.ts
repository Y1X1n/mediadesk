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

const LOGIN_URL = 'https://creator.douyin.com/';
const HOME_URL = 'https://creator.douyin.com/creator-micro/home';
const MANAGE_URL = 'https://creator.douyin.com/creator-micro/content/manage';

interface UserInfoResponse {
  user?: {
    uid?: string;
    unique_id?: string;
    nickname?: string;
    follower_count?: number;
    avatar_larger?: { url_list?: string[] };
    avatar_thumb?: { url_list?: string[] };
  };
}

async function fetchUserInfo(
  driver: ChromiumCdpDriver,
): Promise<UserInfoResponse | null> {
  return driver.withTab(
    HOME_URL,
    async (tab) =>
      tab.waitForValue<UserInfoResponse>(
        `fetch('/web/api/media/user/info/', { credentials: 'include' }).then(r => r.json())`,
        {
          timeoutMs: 12_000,
          accept: (value) =>
            value !== null && Boolean(value.user?.uid || value.user?.nickname || value.user?.unique_id),
        },
      ),
    {
      rateLimitKey: 'maitian:douyin',
      initialWaitMs: 3500,
      timeoutMs: 30_000,
      skipHumanGate: true,
      background: true,
    },
  );
}

async function check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult> {
  try {
    const info = await fetchUserInfo(driver);
    if (info?.user !== undefined && (info.user.uid || info.user.nickname)) {
      const uid = String(info.user.uid || info.user.unique_id || '');
      return {
        loggedIn: true,
        status: 'logged_in',
        nickname: info.user.nickname?.trim() || null,
        avatarUrl:
          info.user.avatar_larger?.url_list?.[0] ?? info.user.avatar_thumb?.url_list?.[0] ?? null,
        platformUid: uid.length > 0 ? uid : null,
        profileUrl: uid.length > 0 ? `https://www.douyin.com/user/${uid}` : null,
        reason: null,
      };
    }
    const page = await driver.withTab(
      HOME_URL,
      async (tab) => {
        const url = await tab.currentUrl();
        const hasQr = await tab.evaluateSafe<boolean>(
          `Boolean(document.querySelector('[class*="qrcode"], [class*="scan-login"], [class*="login-scan"]'))`,
          5000,
        );
        return { url, hasQr: hasQr === true };
      },
      { rateLimitKey: 'maitian:douyin', initialWaitMs: 1000, timeoutMs: 15_000, skipHumanGate: true, background: true },
    );
    if (new URL(page.url).pathname === '/' && page.hasQr) {
      return loggedOut('抖音创作者中心跳回扫码登录页');
    }
    return unknownState('12 秒内未读取到抖音 user/info 数据');
  } catch (error) {
    return unknownState(error instanceof Error ? error.message : String(error));
  }
}

async function collectFollowers(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformFollowersResult> {
  const info = await fetchUserInfo(driver);
  const total = parseMaitianNum(info?.user?.follower_count);
  if (total === null) {
    throw new Error('抖音 user/info 未返回 follower_count');
  }
  return { total, nickname: checkResult.nickname, history: [] };
}

interface DouyinWorkRaw {
  id: string;
  title: string;
  coverUrl: string | null;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  collects: number | null;
  shares: number | null;
}

const DOUYIN_WORKS_SCRIPT = `(() => {
  const out = [];
  const cards = Array.from(document.querySelectorAll('[class*=video-card-]'));
  const visitFiber = (start) => {
    let fiber = start;
    for (let i = 0; i < 50 && fiber; i += 1) {
      const props = fiber.memoizedProps;
      const candidates = [props, props && props.children, props && props.data, props && props.item, props && props.record];
      for (const value of candidates) {
        if (value && typeof value === 'object' && value.aweme_id && value.desc !== undefined) return value;
        if (value && typeof value === 'object' && value.item && value.item.aweme_id) return value.item;
      }
      fiber = fiber.return;
    }
    return null;
  };
  for (const card of cards) {
    let found = null;
    let node = card;
    for (let depth = 0; depth < 25 && node && !found; depth += 1) {
      for (const key of Object.keys(node)) {
        if (key.startsWith('__reactFiber')) {
          found = visitFiber(node[key]);
          if (found) break;
        }
      }
      node = node.parentElement;
    }
    if (!found) continue;
    const id = String(found.aweme_id);
    if (!id || out.some((item) => item.id === id)) continue;
    const stat = found.stats || found.statistics || {};
    const cover = found.video && found.video.cover && found.video.cover.url_list ? found.video.cover.url_list[0] : null;
    out.push({
      id,
      title: String(found.item_title || found.desc || id),
      coverUrl: cover,
      publishedAt: found.publish_time || found.create_time || null,
      views: stat.play_count ?? null,
      likes: stat.digg_count ?? null,
      comments: stat.comment_count ?? null,
      collects: stat.collect_count ?? null,
      shares: stat.share_count ?? null,
    });
    if (out.length >= 100) break;
  }
  return out;
})()`;

async function collectWorks(
  driver: ChromiumCdpDriver,
  _checkResult: PlatformCheckResult,
): Promise<PlatformWorkItem[]> {
  return driver.withTab(
    MANAGE_URL,
    async (tab) => {
      const ready = await tab.waitForValue<string>(
        `(() => {
          const count = document.querySelectorAll('[class*=video-card-]').length;
          if (count > 0) return 'cards';
          const text = document.body ? document.body.innerText : '';
          if (text.includes('暂无作品')) return 'empty';
          return '';
        })()`,
        { timeoutMs: 25_000, intervalMs: 1000, accept: (value) => value === 'cards' || value === 'empty' },
      );
      if (ready === 'empty') {
        return [];
      }
      const collected = new Map<string, PlatformWorkItem>();
      let idleRounds = 0;
      for (let round = 0; round < 8 && collected.size < 100; round += 1) {
        const batch = (await tab.evaluateSafe<DouyinWorkRaw[]>(DOUYIN_WORKS_SCRIPT, 20_000)) ?? [];
        let added = 0;
        for (const raw of batch) {
          if (collected.has(raw.id)) {
            continue;
          }
          collected.set(raw.id, {
            platformWorkId: raw.id,
            title: raw.title,
            url: `https://www.douyin.com/video/${raw.id}`,
            coverUrl: raw.coverUrl,
            publishedAt: toIso(raw.publishedAt),
            views: parseMaitianNum(raw.views),
            likes: parseMaitianNum(raw.likes),
            comments: parseMaitianNum(raw.comments),
            collects: parseMaitianNum(raw.collects),
            shares: parseMaitianNum(raw.shares),
          });
          added += 1;
        }
        if (added === 0) {
          idleRounds += 1;
          if (idleRounds >= 2) {
            break;
          }
        } else {
          idleRounds = 0;
        }
        await tab.scrollContainer('div[class*="list-scroll"]');
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      return [...collected.values()].slice(0, 100);
    },
    { rateLimitKey: 'maitian:douyin', initialWaitMs: 5000, timeoutMs: 120_000, skipHumanGate: true, background: true },
  );
}

export const douyinAdapter: MaitianPlatformAdapter = {
  id: 'douyin',
  label: '抖音',
  loginUrl: LOGIN_URL,
  check,
  collectFollowers,
  collectWorks,
};
