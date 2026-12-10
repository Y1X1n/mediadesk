import type { Db } from '../storage/db.js';
import { nowIso } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import {
  MAITIAN_PLATFORMS,
  PLATFORM_BY_ID,
  type DoctorResult,
  type DoctorResultItem,
  type LoginStatus,
  type MaitianPlatform,
  type MaitianPlatformState,
} from './types.js';
import { PLATFORM_ADAPTERS, type PlatformCheckResult } from './platforms/index.js';

interface StateRow {
  platform: string;
  enabled: number;
  login_status: string;
  account_nickname: string | null;
  platform_uid: string | null;
  avatar_url: string | null;
  last_checked_at: string | null;
  last_error: string | null;
  updated_at: string;
  latest_followers: number | null;
  work_count: number;
  channel_last_synced_at: string | null;
}

function platformOf(value: string): MaitianPlatform {
  const match = MAITIAN_PLATFORMS.find((definition) => definition.platform === value);
  if (match === undefined) {
    throw new Error(`未知平台：${value}`);
  }
  return match.platform;
}

function analyticsPlatformOf(platform: MaitianPlatform): string {
  return platform === 'xhs' ? 'xiaohongshu' : platform;
}

export class LoginDoctorService {
  constructor(
    private readonly db: Db,
    private readonly getCdp: () => ChromiumCdpDriver,
  ) {}

  ensureStates(): void {
    const now = nowIso();
    for (const definition of MAITIAN_PLATFORMS) {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO maitian_platform_states
            (platform, enabled, login_status, account_nickname, last_checked_at, last_error, updated_at)
           VALUES (?, 1, 'unknown', NULL, NULL, NULL, ?)`,
        )
        .run(definition.platform, now);
    }
  }

  listStates(): MaitianPlatformState[] {
    this.ensureStates();
    const rows = this.db
      .prepare(
        `SELECT s.*,
           (SELECT f.followers FROM maitian_follower_history f
             WHERE f.platform = s.platform ORDER BY f.stat_date DESC LIMIT 1) AS latest_followers,
           (SELECT COUNT(*) FROM maitian_account_works w WHERE w.platform = s.platform) AS work_count,
           (SELECT MAX(c.last_synced_at) FROM channel_accounts c
             WHERE c.platform = CASE WHEN s.platform = 'xhs' THEN 'xiaohongshu' ELSE s.platform END) AS channel_last_synced_at
         FROM maitian_platform_states s`,
      )
      .all<StateRow>();
    return rows
      .map((row) => this.toState(row))
      .sort(
        (left, right) =>
          MAITIAN_PLATFORMS.findIndex((item) => item.platform === left.platform) -
          MAITIAN_PLATFORMS.findIndex((item) => item.platform === right.platform),
      );
  }

  getState(platform: MaitianPlatform): MaitianPlatformState {
    this.ensureStates();
    const state = this.listStates().find((item) => item.platform === platform);
    if (state === undefined) {
      throw new Error(`平台状态不存在：${platform}`);
    }
    return state;
  }

  setEnabled(platform: string, enabled: boolean): MaitianPlatformState {
    const id = platformOf(platform);
    this.ensureStates();
    this.db
      .prepare(
        `UPDATE maitian_platform_states SET enabled = ?, login_status = CASE WHEN ? = 0 THEN 'disabled' ELSE CASE WHEN login_status = 'disabled' THEN 'unknown' ELSE login_status END END, updated_at = ? WHERE platform = ?`,
      )
      .run(enabled ? 1 : 0, enabled ? 1 : 0, nowIso(), id);
    return this.getState(id);
  }

  async openLogin(
    platform: string,
  ): Promise<{ platform: MaitianPlatform; tabId: string; url: string }> {
    const id = platformOf(platform);
    const definition = PLATFORM_BY_ID[id];
    const result = await this.getCdp().openVisibleTab(definition.loginUrl);
    return { platform: id, tabId: result.tabId, url: result.url };
  }

  async doctor(platforms?: string[]): Promise<DoctorResult> {
    this.ensureStates();
    const states = this.listStates().filter(
      (state) => state.enabled && (platforms === undefined || platforms.includes(state.platform)),
    );
    let browserAvailable = true;
    let browserError = '';
    try {
      await this.getCdp().ensureBrowser({});
    } catch (error) {
      browserAvailable = false;
      browserError = error instanceof Error ? error.message : String(error);
      logger.warn('平台体检时专用 Chromium 不可用', { message: browserError });
    }
    const items: DoctorResultItem[] = [];
    for (const state of states) {
      if (!browserAvailable) {
        const reason = `专用 Chromium 不可用：${browserError}`;
        this.markStatus(state.platform, 'unknown', null, reason);
        items.push({
          platform: state.platform,
          label: state.label,
          status: 'unknown',
          nickname: null,
          reason,
        });
        continue;
      }
      items.push(await this.checkPlatform(state.platform));
    }
    return { checkedAt: nowIso(), browserAvailable, items };
  }

  async checkPlatform(platform: MaitianPlatform): Promise<DoctorResultItem> {
    const definition = PLATFORM_BY_ID[platform];
    const result = await PLATFORM_ADAPTERS[platform].check(this.getCdp());
    this.applyCheckResult(platform, result);
    return {
      platform,
      label: definition.label,
      status: result.status,
      nickname: result.nickname,
      reason: result.reason ?? (result.status === 'logged_in' ? '已登录' : '未登录'),
    };
  }

  markStatus(
    platform: MaitianPlatform,
    status: LoginStatus,
    nickname: string | null,
    error: string | null,
  ): void {
    this.db
      .prepare(
        `UPDATE maitian_platform_states SET login_status = ?, account_nickname = COALESCE(?, account_nickname),
          last_checked_at = ?, last_error = ?, updated_at = ? WHERE platform = ?`,
      )
      .run(status, nickname, nowIso(), error?.slice(0, 500) ?? null, nowIso(), platform);
  }

  private applyCheckResult(platform: MaitianPlatform, result: PlatformCheckResult): void {
    this.db
      .prepare(
        `UPDATE maitian_platform_states SET login_status = ?, account_nickname = COALESCE(?, account_nickname),
          platform_uid = COALESCE(?, platform_uid), avatar_url = COALESCE(?, avatar_url),
          last_checked_at = ?, last_error = ?, updated_at = ? WHERE platform = ?`,
      )
      .run(
        result.status,
        result.nickname,
        result.platformUid,
        result.avatarUrl,
        nowIso(),
        result.reason?.slice(0, 500) ?? null,
        nowIso(),
        platform,
      );
  }

  private toState(row: StateRow): MaitianPlatformState {
    const definition = PLATFORM_BY_ID[row.platform as MaitianPlatform];
    const status = row.login_status;
    const loginStatus: LoginStatus =
      status === 'logged_in' || status === 'logged_out' ? status : 'unknown';
    return {
      platform: row.platform as MaitianPlatform,
      label: definition?.label ?? row.platform,
      enabled: row.enabled === 1,
      loginStatus,
      accountNickname: row.account_nickname,
      platformUid: row.platform_uid ?? null,
      avatarUrl: row.avatar_url ?? null,
      followers: row.latest_followers ?? null,
      workCount: Number(row.work_count ?? 0),
      lastCheckedAt: row.last_checked_at,
      lastSyncedAt:
        row.channel_last_synced_at ??
        (row.last_checked_at !== null && row.latest_followers !== null ? row.last_checked_at : null),
      lastError: row.last_error,
      updatedAt: row.updated_at,
    };
  }
}

export { analyticsPlatformOf };
