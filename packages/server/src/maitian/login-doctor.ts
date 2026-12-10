import type { Db } from '../storage/db.js';
import { nowIso } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { NeedsHumanActionError } from '../browser/cdp-driver.js';
import {
  MAITIAN_PLATFORMS,
  PLATFORM_BY_ID,
  type DoctorResult,
  type DoctorResultItem,
  type LoginStatus,
  type MaitianPlatform,
  type MaitianPlatformState,
} from './types.js';

interface StateRow {
  platform: string;
  enabled: number;
  login_status: string;
  account_nickname: string | null;
  last_checked_at: string | null;
  last_error: string | null;
  updated_at: string;
}

interface CheckRaw {
  url: string;
  positive: boolean;
  nickname: string;
  loginWords: boolean;
  snippet: string;
}

const LOGIN_WORDS =
  /扫码登录|手机号登录|密码登录|请先登录|登录后查看|登录\/注册|Sign in|Sign in to continue|Log in/i;

function platformOf(value: string): MaitianPlatform {
  const match = MAITIAN_PLATFORMS.find((definition) => definition.platform === value);
  if (match === undefined) {
    throw new Error(`未知平台：${value}`);
  }
  return match.platform;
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
    return this.db
      .prepare('SELECT * FROM maitian_platform_states')
      .all<StateRow>()
      .map((row) => this.toState(row))
      .sort(
        (left, right) =>
          MAITIAN_PLATFORMS.findIndex((item) => item.platform === left.platform) -
          MAITIAN_PLATFORMS.findIndex((item) => item.platform === right.platform),
      );
  }

  getState(platform: MaitianPlatform): MaitianPlatformState {
    this.ensureStates();
    const row = this.db
      .prepare('SELECT * FROM maitian_platform_states WHERE platform = ?')
      .get<StateRow>(platform);
    if (row === undefined) {
      throw new Error(`平台状态不存在：${platform}`);
    }
    return this.toState(row);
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
        this.updateState(state.platform, 'unknown', null, reason);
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

  private async checkPlatform(platform: MaitianPlatform): Promise<DoctorResultItem> {
    const definition = PLATFORM_BY_ID[platform];
    const cdp = this.getCdp();
    try {
      const result = await cdp.withTab(
        definition.checkUrl,
        async (tab) => {
          const raw = await tab.evaluate<CheckRaw>(`(() => {
            const cfg = ${JSON.stringify({
              positive: definition.positiveSelectors,
              nickname: definition.nicknameSelectors,
            })};
            const textOf = (el) => (el && (el.innerText || el.textContent)) ? (el.innerText || el.textContent).trim() : '';
            const pick = (selectors) => {
              for (const selector of selectors) {
                const el = document.querySelector(selector);
                if (el) { const value = textOf(el); if (value) return value.slice(0, 80); }
              }
              return '';
            };
            const body = document.body ? (document.body.innerText || '') : '';
            return {
              url: location.href,
              positive: cfg.positive.some((selector) => Boolean(document.querySelector(selector))),
              nickname: pick(cfg.nickname),
              loginWords: ${LOGIN_WORDS.toString()}.test(body),
              snippet: body.slice(0, 240),
            };
          })()`);
          return raw;
        },
        { rateLimitKey: `maitian:${platform}`, waitMs: 1200, timeoutMs: 30_000 },
      );
      const gateUrl = /login|passport|signin|sso|accounts\.google\.com/i.test(result.url);
      if (gateUrl || (result.loginWords && !result.positive)) {
        this.updateState(platform, 'logged_out', null, '页面出现登录入口或跳转登录页');
        return {
          platform,
          label: definition.label,
          status: 'logged_out',
          nickname: null,
          reason: '页面出现登录入口或跳转登录页',
        };
      }
      if (result.positive) {
        const nickname = result.nickname.trim().length > 0 ? result.nickname.trim() : null;
        this.updateState(platform, 'logged_in', nickname, null);
        return {
          platform,
          label: definition.label,
          status: 'logged_in',
          nickname,
          reason: nickname === null ? '已登录（未读取到昵称）' : `已登录：${nickname}`,
        };
      }
      this.updateState(platform, 'unknown', null, '未找到登录态标识，请人工确认');
      return {
        platform,
        label: definition.label,
        status: 'unknown',
        nickname: null,
        reason: '未找到登录态标识，请人工确认',
      };
    } catch (error) {
      if (error instanceof NeedsHumanActionError) {
        this.updateState(platform, 'logged_out', null, error.reason);
        return {
          platform,
          label: definition.label,
          status: 'logged_out',
          nickname: null,
          reason: error.reason,
        };
      }
      const reason = error instanceof Error ? error.message : String(error);
      this.updateState(platform, 'unknown', null, reason);
      return {
        platform,
        label: definition.label,
        status: 'unknown',
        nickname: null,
        reason,
      };
    }
  }

  markStatus(
    platform: MaitianPlatform,
    status: LoginStatus,
    nickname: string | null,
    error: string | null,
  ): void {
    this.updateState(platform, status, nickname, error);
  }

  private updateState(
    platform: MaitianPlatform,
    status: LoginStatus,
    nickname: string | null,
    error: string | null,
  ): void {
    this.db
      .prepare(
        `UPDATE maitian_platform_states SET login_status = ?, account_nickname = ?,
          last_checked_at = ?, last_error = ?, updated_at = ? WHERE platform = ?`,
      )
      .run(status, nickname, nowIso(), error?.slice(0, 500) ?? null, nowIso(), platform);
  }

  private toState(row: StateRow): MaitianPlatformState {
    const definition = PLATFORM_BY_ID[row.platform as MaitianPlatform];
    const status = row.login_status;
    const loginStatus: LoginStatus =
      status === 'logged_in' || status === 'logged_out' || status === 'unknown'
        ? status
        : row.enabled === 0
          ? 'unknown'
          : 'unknown';
    return {
      platform: row.platform as MaitianPlatform,
      label: definition?.label ?? row.platform,
      enabled: row.enabled === 1,
      loginStatus,
      accountNickname: row.account_nickname,
      lastCheckedAt: row.last_checked_at,
      lastError: row.last_error,
      updatedAt: row.updated_at,
    };
  }
}
