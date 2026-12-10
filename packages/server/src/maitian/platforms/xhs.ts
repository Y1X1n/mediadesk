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

const LOGIN_URL = 'https://creator.xiaohongshu.com/login';
const HOME_URL = 'https://creator.xiaohongshu.com/new/home';
const FANS_URL = 'https://creator.xiaohongshu.com/statistics/fans-data';
const NOTES_URL = 'https://creator.xiaohongshu.com/new/note-manager';

interface XhsHomeRaw {
  url: string;
  nickname: string;
  avatarUrl: string;
  userOk: boolean;
  fansOk: boolean;
}

async function check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult> {
  try {
    const raw = await driver.withTab(
      HOME_URL,
      async (tab) => {
        const url = await tab.currentUrl();
        if (/\/login/i.test(url)) {
          return {
            url,
            nickname: '',
            avatarUrl: '',
            userOk: false,
            fansOk: false,
          } satisfies XhsHomeRaw;
        }
        const result = await tab.waitForValue<XhsHomeRaw>(
          `(async () => {
            const textOf = (el) => (el && (el.innerText || el.textContent) ? (el.innerText || el.textContent).trim() : '');
            let user = null;
            let fans = null;
            try { user = await fetch('/api/galaxy/user/info', { credentials: 'include' }).then(r => r.json()); } catch (e) { user = null; }
            try { fans = await fetch('/api/galaxy/creator/data/fans/overall_new', { credentials: 'include' }).then(r => r.json()); } catch (e) { fans = null; }
            const nickname =
              textOf(document.querySelector('.name-box')) ||
              textOf(document.querySelector('.user-name')) ||
              textOf(document.querySelector('[class*="nickname"]'));
            const avatarEl = document.querySelector('.avatar img, [class*="avatar"] img');
            return {
              url: location.href,
              nickname,
              avatarUrl: avatarEl ? (avatarEl.currentSrc || avatarEl.src || '') : '',
              userOk: Boolean(user && (user.code === 0 || user.success === true)),
              fansOk: Boolean(fans && (fans.code === 0 || fans.success === true)),
            };
          })()`,
          {
            timeoutMs: 12_000,
            intervalMs: 1000,
            accept: (value) =>
              value !== null && (value.nickname.length > 0 || value.userOk || value.fansOk),
          },
        );
        return result;
      },
      { rateLimitKey: 'maitian:xhs', initialWaitMs: 3500, timeoutMs: 30_000, skipHumanGate: true, background: true },
    );
    if (raw === null) {
      return unknownState('12 秒内未读取到小红书创作者后台登录态');
    }
    if (/\/login/i.test(raw.url)) {
      return loggedOut('小红书跳转到 /login');
    }
    if (raw.userOk || raw.fansOk || raw.nickname.length > 0) {
      return {
        loggedIn: true,
        status: 'logged_in',
        nickname: raw.nickname.trim().length > 0 ? raw.nickname.trim() : null,
        avatarUrl: raw.avatarUrl.length > 0 ? raw.avatarUrl : null,
        platformUid: null,
        profileUrl: null,
        reason: null,
      };
    }
    return unknownState('小红书接口未返回有效登录数据');
  } catch (error) {
    return unknownState(error instanceof Error ? error.message : String(error));
  }
}

interface OverallNewResponse {
  code?: number;
  success?: boolean;
  data?: {
    thirty?: {
      fans_count?: number;
      fans_list?: unknown;
      rise_fans_list?: unknown;
      leave_fans_list?: unknown;
    };
    seven?: { fans_count?: number };
  };
}

function seriesValues(list: unknown): Array<{ day: string | null; value: number | null }> {
  if (Array.isArray(list)) {
    return list.map((item) => {
      if (typeof item === 'number' || typeof item === 'string') {
        return { day: null, value: parseMaitianNum(item) };
      }
      const record = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const day =
        typeof record['date'] === 'string'
          ? record['date']
          : typeof record['day'] === 'string'
            ? record['day']
            : typeof record['date_key'] === 'string' || typeof record['date_key'] === 'number'
              ? String(record['date_key'])
              : typeof record['stat_date'] === 'string'
                ? record['stat_date']
                : null;
      return {
        day,
        value: parseMaitianNum(record['count'] ?? record['value'] ?? record['total'] ?? record['fans']),
      };
    });
  }
  if (typeof list === 'object' && list !== null) {
    return Object.entries(list as Record<string, unknown>).map(([day, value]) => ({
      day,
      value: parseMaitianNum(value),
    }));
  }
  return [];
}

async function collectFollowers(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformFollowersResult> {
  const raw = await driver.withTab(
    FANS_URL,
    async (tab) =>
      tab.waitForValue<OverallNewResponse>(
        `fetch('/api/galaxy/creator/data/fans/overall_new', { credentials: 'include' }).then(r => r.json())`,
        {
          timeoutMs: 12_000,
          intervalMs: 1000,
          accept: (value) => value !== null && (value.code === 0 || value.success === true || value.data !== undefined),
        },
      ),
    { rateLimitKey: 'maitian:xhs', initialWaitMs: 3500, timeoutMs: 30_000, skipHumanGate: true, background: true },
  );
  const thirty = raw?.data?.thirty;
  const total = parseMaitianNum(thirty?.fans_count ?? raw?.data?.seven?.fans_count);
  if (total === null) {
    // DOM 兜底：总粉丝数 / 粉丝总数
    const domText = await driver.withTab(
      FANS_URL,
      async (tab) => tab.bodyText(8000),
      { rateLimitKey: 'maitian:xhs', initialWaitMs: 3500, timeoutMs: 30_000, skipHumanGate: true, background: true },
    );
    const match = /(?:总粉丝数|粉丝总数)\s*[:：]?\s*([\d.,]+\s*[万亿wW]?)/.exec(domText);
    const fallbackTotal = match?.[1] === undefined ? null : parseMaitianNum(match[1]);
    if (fallbackTotal === null) {
      throw new Error('小红书 overall_new 未返回 fans_count');
    }
    return { total: fallbackTotal, nickname: checkResult.nickname, history: [] };
  }
  const fansList = seriesValues(thirty?.fans_list);
  const riseList = seriesValues(thirty?.rise_fans_list);
  const leaveList = seriesValues(thirty?.leave_fans_list);
  const count = Math.max(fansList.length, riseList.length, leaveList.length);
  const history: Array<{ day: string; total?: number | null; gain?: number | null; loss?: number | null }> = [];
  for (let index = 0; index < count; index += 1) {
    const dayRaw = fansList[index]?.day ?? riseList[index]?.day ?? leaveList[index]?.day ?? null;
    const day = dayOf(dayRaw);
    if (day === null) {
      continue;
    }
    history.push({
      day,
      total: fansList[index]?.value ?? null,
      gain: riseList[index]?.value ?? null,
      loss: leaveList[index]?.value ?? null,
    });
  }
  if (history.length > 0 && history[0]?.total === null) {
    let running = total;
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const entry = history[index];
      if (entry === undefined) continue;
      entry.total = Math.max(0, running);
      running = running - (entry.gain ?? 0) + (entry.loss ?? 0);
    }
  }
  return { total, nickname: checkResult.nickname, history: history.slice(-30) };
}

interface XhsNoteRaw {
  id: string;
  title: string;
  publishedText: string;
  coverUrl: string | null;
  stats: string[];
}

const XHS_NOTES_SCRIPT = `(() => {
  const out = [];
  for (const card of Array.from(document.querySelectorAll('.note-card'))) {
    let id = '';
    try {
      const impression = JSON.parse(card.getAttribute('data-impression') || '{}');
      id = String(impression.noteTarget && impression.noteTarget.value && impression.noteTarget.value.noteId || '');
    } catch (e) { id = ''; }
    const titleEl = card.querySelector('.note-card__title');
    const title = titleEl ? (titleEl.innerText || titleEl.textContent || '').trim() : '';
    const stats = Array.from(card.querySelectorAll('.note-card__stat')).map((el) => (el.innerText || el.textContent || '').trim());
    const img = card.querySelector('img');
    const cardText = (card.innerText || card.textContent || '');
    const timeMatch = cardText.match(/\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}/);
    out.push({
      id,
      title,
      publishedText: timeMatch ? timeMatch[0] : '',
      coverUrl: img ? (img.currentSrc || img.src || null) : null,
      stats,
      cardText: cardText.slice(0, 300),
    });
  }
  return out;
})()`;

async function collectWorks(
  driver: ChromiumCdpDriver,
  _checkResult: PlatformCheckResult,
): Promise<PlatformWorkItem[]> {
  return driver.withTab(
    NOTES_URL,
    async (tab) => {
      const ready = await tab.waitForValue<string>(
        `(() => {
          if (document.querySelectorAll('.note-card').length > 0) return 'cards';
          const text = document.body ? document.body.innerText : '';
          if (text.includes('暂无笔记')) return 'empty';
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
        const batch = (await tab.evaluateSafe<XhsNoteRaw[]>(XHS_NOTES_SCRIPT, 20_000)) ?? [];
        let added = 0;
        for (const raw of batch) {
          if (!raw.id || collected.has(raw.id)) {
            continue;
          }
          const statusText = (raw as unknown as { cardText?: string }).cardText ?? '';
          if (/审核中|审核未通过|定时发布|草稿|已删除/.test(`${raw.title}${statusText}`)) {
            continue;
          }
          const [views, comments, likes, collects, shares] = raw.stats;
          const publishedAt = (() => {
            const match = /(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(raw.publishedText);
            if (match === null) {
              return null;
            }
            return new Date(
              `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00+08:00`,
            ).toISOString();
          })();
          collected.set(raw.id, {
            platformWorkId: raw.id,
            title: raw.title || raw.id,
            url: `https://www.xiaohongshu.com/explore/${raw.id}`,
            coverUrl: raw.coverUrl,
            publishedAt,
            views: parseMaitianNum(views),
            comments: parseMaitianNum(comments),
            likes: parseMaitianNum(likes),
            collects: parseMaitianNum(collects),
            shares: parseMaitianNum(shares),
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
        await tab.scrollContainer();
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      return [...collected.values()].slice(0, 100);
    },
    { rateLimitKey: 'maitian:xhs', initialWaitMs: 6000, timeoutMs: 120_000, skipHumanGate: true, background: true },
  );
}

export const xhsAdapter: MaitianPlatformAdapter = {
  id: 'xhs',
  label: '小红书',
  loginUrl: LOGIN_URL,
  check,
  collectFollowers,
  collectWorks,
};

