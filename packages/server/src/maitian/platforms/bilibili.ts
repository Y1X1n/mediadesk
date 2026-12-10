import type { ChromiumCdpDriver } from '../../browser/cdp-driver.js';
import { parseMaitianNum } from '../parse-num.js';
import {
  backfillTotals,
  dayOf,
  loggedOut,
  toIso,
  unknownState,
  type MaitianPlatformAdapter,
  type PlatformCheckResult,
  type PlatformFollowersResult,
  type PlatformWorkItem,
} from './types.js';

const LOGIN_URL = 'https://member.bilibili.com/platform/home';
const ARTICLE_URL = 'https://member.bilibili.com/platform/upload-manager/article';

interface NavResponse {
  code?: number;
  data?: {
    isLogin?: boolean;
    uname?: string;
    mid?: number;
    face?: string;
  };
}

async function check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult> {
  try {
    return await driver.withTab(
      LOGIN_URL,
      async (tab) => {
        const url = await tab.currentUrl();
        if (/passport\.bilibili\.com/i.test(url)) {
          return loggedOut('页面跳转到 passport.bilibili.com 登录页');
        }
        const nav = await tab.waitForValue<NavResponse>(
          `fetch('https://api.bilibili.com/x/web-interface/nav', { credentials: 'include' }).then(r => r.json())`,
          {
            timeoutMs: 12_000,
            accept: (value) => value !== null && (value.data?.isLogin !== undefined || value.code === -101),
          },
        );
        if (nav === null) {
          return unknownState('12 秒内未读取到 B站 nav 接口响应');
        }
        if (nav.code === -101 || nav.data?.isLogin === false) {
          return loggedOut('B站 nav 接口返回未登录');
        }
        if (nav.data?.isLogin !== true) {
          return unknownState(`B站 nav 接口返回异常：code ${nav.code ?? '未知'}`);
        }
        const mid = String(nav.data.mid ?? '');
        return {
          loggedIn: true,
          status: 'logged_in',
          nickname: nav.data.uname?.trim() || null,
          avatarUrl: nav.data.face || null,
          platformUid: mid.length > 0 ? mid : null,
          profileUrl: mid.length > 0 ? `https://space.bilibili.com/${mid}` : null,
          reason: null,
        };
      },
      { rateLimitKey: 'maitian:bilibili', initialWaitMs: 2500, timeoutMs: 30_000, skipHumanGate: true, background: true },
    );
  } catch (error) {
    return unknownState(error instanceof Error ? error.message : String(error));
  }
}

interface StatResponse {
  code?: number;
  data?: { total_fans?: number; incr_fans?: number };
}

interface GraphResponse {
  code?: number;
  data?: { tendency?: Array<{ date_key?: number; total_inc?: number }> };
}

async function collectFollowers(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformFollowersResult> {
  const raw = await driver.withTab(
    LOGIN_URL,
    async (tab) => {
      return tab.waitForValue<{ a: StatResponse; b: GraphResponse }>(
        `Promise.all([
          fetch('/x/web/index/stat', { credentials: 'include' }).then(r => r.json()),
          fetch('/x/web/data/v2/overview/stat/graph?period=2&s_locale=zh_CN&type=fan', { credentials: 'include' }).then(r => r.json())
        ]).then(([a, b]) => ({ a, b }))`,
        {
          timeoutMs: 15_000,
          accept: (value) => value !== null && value.a?.code !== undefined,
        },
      );
    },
    { rateLimitKey: 'maitian:bilibili', initialWaitMs: 2000, timeoutMs: 35_000, skipHumanGate: true, background: true },
  );
  if (raw === null || raw.a?.code === -101) {
    throw new Error('B站粉丝接口返回未登录（code -101）');
  }
  const total = parseMaitianNum(raw.a.data?.total_fans);
  if (total === null) {
    throw new Error('B站粉丝接口未返回 total_fans');
  }
  const todayNet = parseMaitianNum(raw.a.data?.incr_fans) ?? 0;
  const tendency = raw.b.data?.tendency ?? [];
  const history = tendency
    .map((item) => ({
      day: dayOf(item.date_key),
      net: parseMaitianNum(item.total_inc),
    }))
    .filter((item): item is { day: string; net: number | null } => item.day !== null)
    .slice(-90);
  return {
    total,
    todayNet,
    nickname: checkResult.nickname,
    history: backfillTotals(history, total, todayNet).map((item) => ({
      day: item.day,
      total: item.total,
      net: item.net,
    })),
  };
}

interface ArchiveResponse {
  code?: number;
  data?: {
    arc_audits?: Array<{
      Archive?: {
        bvid?: string;
        title?: string;
        pic?: string;
        pubdate?: number;
        stat?: {
          view?: number;
          like?: number;
          reply?: number;
          favorite?: number;
          share?: number;
          coin?: number;
          danmaku?: number;
        };
      };
    }>;
    page?: { count?: number };
  };
}

async function collectWorks(
  _driver: ChromiumCdpDriver,
  _checkResult: PlatformCheckResult,
): Promise<PlatformWorkItem[]> {
  const driver = _driver;
  return driver.withTab(
    ARTICLE_URL,
    async (tab) => {
      const works: PlatformWorkItem[] = [];
      const seen = new Set<string>();
      for (let pn = 1; pn <= 10; pn += 1) {
        const page = await tab.evaluateSafe<ArchiveResponse>(
          `fetch('/x/web/archives?status=pubed&pn=${pn}&ps=50&coop=1', { credentials: 'include' }).then(r => r.json())`,
          20_000,
        );
        if (page === null || page.code === -101) {
          break;
        }
        const rows = page.data?.arc_audits ?? [];
        if (rows.length === 0) {
          break;
        }
        for (const row of rows) {
          const archive = row.Archive;
          const bvid = archive?.bvid?.trim();
          const title = archive?.title?.trim();
          if (!bvid || !title || seen.has(bvid)) {
            continue;
          }
          seen.add(bvid);
          const stat = archive?.stat ?? {};
          works.push({
            platformWorkId: bvid,
            title,
            url: `https://www.bilibili.com/video/${bvid}`,
            coverUrl: archive?.pic ?? null,
            publishedAt: toIso(archive?.pubdate),
            views: parseMaitianNum(stat.view),
            likes: parseMaitianNum(stat.like),
            comments: parseMaitianNum(stat.reply),
            collects: parseMaitianNum(stat.favorite),
            shares: parseMaitianNum(stat.share),
            extra: {
              coin: parseMaitianNum(stat.coin),
              danmaku: parseMaitianNum(stat.danmaku),
            },
          });
          if (works.length >= 500) {
            break;
          }
        }
        if (works.length >= 500 || rows.length < 50) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      return works;
    },
    { rateLimitKey: 'maitian:bilibili', initialWaitMs: 2000, timeoutMs: 120_000, skipHumanGate: true, background: true },
  );
}

export const bilibiliAdapter: MaitianPlatformAdapter = {
  id: 'bilibili',
  label: 'B站',
  loginUrl: LOGIN_URL,
  check,
  collectFollowers,
  collectWorks,
};
