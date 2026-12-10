import type { ChromiumCdpDriver } from '../../browser/cdp-driver.js';
import { parseMaitianNum } from '../parse-num.js';
import {
  dayOf,
  loggedOut,
  toIso,
  unknownState,
  type MaitianPlatformAdapter,
  type PlatformCheckResult,
  type PlatformFollowersResult,
  type PlatformWorkItem,
} from './types.js';

const LOGIN_URL = 'https://mp.weixin.qq.com/';
const HOME_URL = 'https://mp.weixin.qq.com/';

function tokenOf(url: string): string | null {
  try {
    return new URL(url).searchParams.get('token');
  } catch {
    return null;
  }
}

async function waitForToken(
  tab: { waitForValue: <T>(expression: string, opts: { timeoutMs: number; intervalMs?: number; accept?: (value: T) => boolean }) => Promise<T | null> },
): Promise<string | null> {
  const href = await tab.waitForValue<string>(`location.href`, {
    timeoutMs: 10_000,
    intervalMs: 1000,
    accept: (value) => value !== null && /[?&]token=([^&#]+)/.test(value),
  });
  return href === null ? null : tokenOf(href);
}

async function check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult> {
  try {
    return await driver.withTab(
      HOME_URL,
      async (tab) => {
        const token = await waitForToken(tab);
        if (token === null) {
          return loggedOut('公众号主页未自动重定向出 token，判定未登录');
        }
        const profile = await tab.evaluateSafe<{
          nickname: string;
          avatarUrl: string;
        }>(
          `(() => {
            const textOf = (el) => (el && (el.innerText || el.textContent) ? (el.innerText || el.textContent).trim() : '');
            const nickEl = document.querySelector('.weui-desktop-account__nickname, .account_meta, #js_name');
            const avatarEl = document.querySelector('.weui-desktop-account__thumb, .weui-desktop-account img');
            let nickname = textOf(nickEl);
            try {
              const data = window.wx && window.wx.commonData && window.wx.commonData.data;
              if (!nickname && data && (data.nick_name || data.nickname)) nickname = String(data.nick_name || data.nickname);
            } catch (e) { /* ignore */ }
            return { nickname, avatarUrl: avatarEl ? (avatarEl.currentSrc || avatarEl.src || '') : '' };
          })()`,
          5000,
        );
        return {
          loggedIn: true,
          status: 'logged_in',
          nickname: profile?.nickname.trim() || null,
          avatarUrl: profile?.avatarUrl || null,
          platformUid: null,
          profileUrl: `${HOME_URL}?t=home/index&lang=zh_CN&token=${token}`,
          reason: null,
        };
      },
      { rateLimitKey: 'maitian:wechat', initialWaitMs: 3000, timeoutMs: 25_000, skipHumanGate: true, background: true },
    );
  } catch (error) {
    return unknownState(error instanceof Error ? error.message : String(error));
  }
}

interface UserAnalysisResponse {
  list?: Array<{
    ref_date?: string;
    cumulate_user?: number;
    new_user?: number;
    cancel_user?: number;
  }>;
}

async function collectFollowers(
  driver: ChromiumCdpDriver,
  checkResult: PlatformCheckResult,
): Promise<PlatformFollowersResult> {
  return driver.withTab(
    HOME_URL,
    async (tab) => {
      const token = await waitForToken(tab);
      if (token === null) {
        throw new Error('公众号未登录（无 token）');
      }
      const end = new Date();
      const begin = new Date(end.getTime() - 29 * 86_400_000);
      const fmt = (date: Date): string => date.toISOString().slice(0, 10);
      const payload = await tab.evaluateSafe<UserAnalysisResponse>(
        `fetch('/misc/useranalysis?action=get_user_data&begin_date=${fmt(begin)}&end_date=${fmt(end)}&token=${encodeURIComponent(token)}&lang=zh_CN&f=json', { credentials: 'include' }).then(r => r.json())`,
        20_000,
      );
      const history: Array<{ day: string; total?: number | null; gain?: number | null; loss?: number | null }> = [];
      for (const item of payload?.list ?? []) {
        const day = dayOf(item.ref_date);
        if (day === null) {
          continue;
        }
        history.push({
          day,
          total: parseMaitianNum(item.cumulate_user),
          gain: parseMaitianNum(item.new_user),
          loss: parseMaitianNum(item.cancel_user),
        });
      }
      const latest = history[history.length - 1];
      if (latest?.total !== undefined && latest.total !== null) {
        return { total: latest.total, nickname: checkResult.nickname, history: history.slice(-30) };
      }
      // DOM 兜底：主页数据卡「总用户数 / 昨日新增」
      const text = await tab.bodyText(10_000);
      const totalMatch = /总用户数\s*[:：]?\s*([\d.,]+\s*[万亿wW]?)/.exec(text);
      const total = totalMatch?.[1] === undefined ? null : parseMaitianNum(totalMatch[1]);
      if (total === null) {
        throw new Error('公众号主页未读取到总用户数');
      }
      return { total, nickname: checkResult.nickname, history: [] };
    },
    { rateLimitKey: 'maitian:wechat', initialWaitMs: 3000, timeoutMs: 35_000, skipHumanGate: true, background: true },
  );
}

interface FreePublishItem {
  appmsg_info?: Record<string, unknown>;
  app_msg_info?: Record<string, unknown>;
  title?: string;
  content_url?: string;
  url?: string;
  create_time?: number;
  read_num?: number;
  like_num?: number;
  old_like_num?: number;
  comment_num?: number;
}

interface FreePublishResponse {
  list?: FreePublishItem[];
  app_msg_list?: FreePublishItem[];
  publish_list?: FreePublishItem[];
}

async function collectWorks(
  driver: ChromiumCdpDriver,
  _checkResult: PlatformCheckResult,
): Promise<PlatformWorkItem[]> {
  return driver.withTab(
    HOME_URL,
    async (tab) => {
      const token = await waitForToken(tab);
      if (token === null) {
        throw new Error('公众号未登录（无 token）');
      }
      const payload = await tab.evaluateSafe<FreePublishResponse>(
        `fetch('/cgi-bin/freepublish?sub=list&begin=0&count=20&token=${encodeURIComponent(token)}&lang=zh_CN&f=json&ajax=1', { credentials: 'include' }).then(r => r.json())`,
        20_000,
      );
      const items = payload?.list ?? payload?.app_msg_list ?? payload?.publish_list ?? [];
      const works: PlatformWorkItem[] = [];
      for (const item of items) {
        const info = (item.appmsg_info ?? item.app_msg_info ?? item) as Record<string, unknown>;
        const title = String(info['title'] ?? item.title ?? '').trim();
        if (title.length === 0) {
          continue;
        }
        const url = String(info['content_url'] ?? item.content_url ?? item.url ?? '').trim();
        works.push({
          platformWorkId: String(info['appmsgid'] ?? info['msg_id'] ?? info['aid'] ?? title).slice(0, 120),
          title,
          url: url.length > 0 ? url : null,
          coverUrl: typeof info['cover'] === 'string' ? info['cover'] : null,
          publishedAt: toIso(info['create_time'] ?? item.create_time),
          views: parseMaitianNum(item.read_num ?? info['read_num']),
          likes: parseMaitianNum(item.like_num ?? info['like_num']),
          comments: parseMaitianNum(item.comment_num ?? info['comment_num']),
          collects: null,
          shares: null,
          extra: { 在看: parseMaitianNum(item.old_like_num ?? info['old_like_num']) },
        });
      }
      if (works.length > 0) {
        return works.slice(0, 20);
      }
      // DOM 兜底：主页近期已发表列表
      return tab.evaluateSafe<PlatformWorkItem[]>(
        `(() => {
          const textOf = (el) => (el && (el.innerText || el.textContent) ? (el.innerText || el.textContent).trim() : '');
          const out = [];
          for (const node of Array.from(document.querySelectorAll('.weui-desktop-mass-appmsg__title'))) {
            const title = textOf(node);
            if (!title) continue;
            const card = node.closest('.weui-desktop-mass-appmsg, .weui-desktop-card') || node.parentElement;
            const cardText = textOf(card);
            const read = /阅读\\s*([\\d,.万]+)/.exec(cardText);
            const like = /(?:点赞|赞)\\s*([\\d,.万]+)/.exec(cardText);
            out.push({
              platformWorkId: title.slice(0, 120),
              title,
              url: null,
              publishedAt: null,
              views: read ? read[1] : null,
              likes: like ? like[1] : null,
              comments: null,
              collects: null,
              shares: null
            });
            if (out.length >= 20) break;
          }
          return out;
        })()`,
        10_000,
      ).then((rows) =>
        (rows ?? []).map((row) => ({
          ...row,
          views: parseMaitianNum(row.views),
          likes: parseMaitianNum(row.likes),
        })),
      );
    },
    { rateLimitKey: 'maitian:wechat', initialWaitMs: 3000, timeoutMs: 40_000, skipHumanGate: true, background: true },
  );
}

export const wechatAdapter: MaitianPlatformAdapter = {
  id: 'wechat',
  label: '公众号',
  loginUrl: LOGIN_URL,
  check,
  collectFollowers,
  collectWorks,
};
