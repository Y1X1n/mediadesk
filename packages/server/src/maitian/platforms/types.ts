import type { ChromiumCdpDriver } from '../../browser/cdp-driver.js';
import type { MaitianPlatform } from '../types.js';

export interface PlatformCheckResult {
  loggedIn: boolean;
  status: 'logged_in' | 'logged_out' | 'unknown';
  nickname: string | null;
  avatarUrl: string | null;
  platformUid: string | null;
  profileUrl: string | null;
  reason: string | null; // 失败/未登录的具体原因，便于用户排查
}

export interface PlatformFollowerHistoryItem {
  day: string; // YYYY-MM-DD
  total?: number | null;
  net?: number | null;
  gain?: number | null;
  loss?: number | null;
}

export interface PlatformFollowersResult {
  total: number;
  todayNet?: number;
  nickname?: string | null;
  history: PlatformFollowerHistoryItem[];
}

export interface PlatformWorkItem {
  platformWorkId: string;
  title: string;
  url: string | null;
  coverUrl?: string | null;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  collects: number | null;
  shares: number | null;
  extra?: Record<string, number | null>;
}

export interface MaitianPlatformAdapter {
  id: MaitianPlatform;
  label: string;
  loginUrl: string;
  check(driver: ChromiumCdpDriver): Promise<PlatformCheckResult>;
  collectFollowers(
    driver: ChromiumCdpDriver,
    check: PlatformCheckResult,
  ): Promise<PlatformFollowersResult>;
  collectWorks(
    driver: ChromiumCdpDriver,
    check: PlatformCheckResult,
  ): Promise<PlatformWorkItem[]>;
}

/** 平台模块内部共用的安全结果构造器。 */
export function loggedOut(reason: string): PlatformCheckResult {
  return {
    loggedIn: false,
    status: 'logged_out',
    nickname: null,
    avatarUrl: null,
    platformUid: null,
    profileUrl: null,
    reason,
  };
}

export function unknownState(reason: string): PlatformCheckResult {
  return {
    loggedIn: false,
    status: 'unknown',
    nickname: null,
    avatarUrl: null,
    platformUid: null,
    profileUrl: null,
    reason,
  };
}

/** 将毫秒/秒时间戳或日期字符串统一转为 ISO；失败返回 null。 */
export function toIso(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 10_000_000_000 ? value : value * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return null;
}

/** 将日期字符串/时间戳转为 YYYY-MM-DD（本地时区）。 */
export function dayOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 10_000_000_000 ? value : value * 1000;
    const date = new Date(ms);
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  const direct = /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/.exec(trimmed);
  if (direct !== null) {
    const pad = (n: string): string => n.padStart(2, '0');
    return `${direct[1]}-${pad(direct[2] ?? '1')}-${pad(direct[3] ?? '1')}`;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return new Date(parsed).toISOString().slice(0, 10);
}

/** 按最新日期倒推每日总数：run = total - todayNet，再逐日减 net。 */
export function backfillTotals(
  history: Array<{ day: string; net?: number | null }>,
  total: number,
  todayNet: number | null,
): Array<{ day: string; total: number | null; net: number | null }> {
  const sorted = [...history].sort((left, right) => (left.day < right.day ? 1 : -1));
  let running = total - (todayNet ?? 0);
  const results: Array<{ day: string; total: number | null; net: number | null }> = [];
  for (const item of sorted) {
    results.push({ day: item.day, total: Math.max(0, running), net: item.net ?? null });
    running -= item.net ?? 0;
  }
  return results.reverse();
}
