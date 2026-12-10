import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import { parseCsv, parseMetric } from '../radar/import.js';
import { parseXlsxTable } from '../integrations/xlsx.js';

export const CHANNEL_PLATFORMS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'wechat', label: '公众号' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'douyin', label: '抖音' },
  { id: 'channels', label: '视频号' },
  { id: 'bilibili', label: 'B站' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'x', label: 'X' },
];

const PLATFORM_IDS = new Set(CHANNEL_PLATFORMS.map((platform) => platform.id));
const METRIC_COLUMNS = {
  followers: 'followers',
  reads: 'reads',
  plays: 'plays',
  new_followers: 'new_followers',
} as const;

export type AnalyticsMetric = keyof typeof METRIC_COLUMNS;

export interface ChannelAccount {
  id: string;
  accountId: string | null;
  platform: string;
  handleName: string;
  platformUid: string | null;
  profileUrl: string | null;
  avatarUrl: string | null;
  authMode: 'oauth' | 'official_api' | 'public_profile' | 'portal_manual' | 'manual';
  oauthExpiresAt: string | null;
  followers: number | null;
  totalReads: number | null;
  totalPlays: number | null;
  totalLikes: number | null;
  diagnosis: unknown | null;
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelSnapshot {
  id: string;
  channelAccountId: string;
  statDate: string;
  followers: number | null;
  newFollowers: number | null;
  reads: number | null;
  plays: number | null;
  createdAt: string;
}

export interface TrendPoint {
  date: string;
  value: number | null;
}

export interface AnalyticsOverview {
  metric: AnalyticsMetric;
  rangeDays: number;
  totalFollowers: number | null;
  series: TrendPoint[];
  channels: Array<ChannelAccount & { latest: ChannelSnapshot | null }>;
  recentProjects: Array<{ id: string; title: string; stage: string; updatedAt: string }>;
  recentPublishes: Array<{
    id: string;
    title: string;
    platform: string;
    status: string;
    updatedAt: string;
  }>;
}

export interface SnapshotImportResult {
  rows: number;
  snapshots: number;
  createdChannels: number;
  failed: Array<{ row: number; message: string }>;
}

const DiagnosisSchema = z.object({
  summary: z.string().min(1),
  strengths: z.array(z.string()).min(1),
  risks: z.array(z.string()).min(1),
  actions: z.array(z.string()).min(2),
});
export type ChannelDiagnosis = z.infer<typeof DiagnosisSchema>;

interface ChannelRow {
  id: string;
  account_id: string | null;
  platform: string;
  handle_name: string;
  platform_uid: string | null;
  profile_url: string | null;
  avatar_url: string | null;
  auth_mode: string;
  oauth_expires_at: string | null;
  followers: number | null;
  total_reads: number | null;
  total_plays: number | null;
  total_likes: number | null;
  diagnosis_json: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SnapshotRow {
  id: string;
  channel_account_id: string;
  stat_date: string;
  followers: number | null;
  new_followers: number | null;
  reads: number | null;
  plays: number | null;
  created_at: string;
}

const HEADER_ALIASES: Record<string, string> = {
  平台: 'platform',
  platform: 'platform',
  账号: 'handleName',
  handle: 'handleName',
  昵称: 'handleName',
  名称: 'handleName',
  日期: 'statDate',
  date: 'statDate',
  statdate: 'statDate',
  粉丝: 'followers',
  粉丝数: 'followers',
  followers: 'followers',
  新增粉丝: 'newFollowers',
  newfollowers: 'newFollowers',
  阅读: 'reads',
  阅读量: 'reads',
  reads: 'reads',
  播放: 'plays',
  播放量: 'plays',
  plays: 'plays',
};

const PLATFORM_ALIASES: Record<string, string> = {
  公众号: 'wechat',
  微信: 'wechat',
  小红书: 'xiaohongshu',
  抖音: 'douyin',
  视频号: 'channels',
  b站: 'bilibili',
  bilibili: 'bilibili',
  youtube: 'youtube',
  x: 'x',
};

function normalizePlatform(value: string): string {
  const trimmed = value.trim();
  const lowered = trimmed.toLowerCase();
  return PLATFORM_ALIASES[lowered] ?? PLATFORM_ALIASES[trimmed] ?? lowered;
}

function canonical(value: string): string {
  return value
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function localDateString(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseJsonOrNull(text: string | null): unknown | null {
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function rowToChannel(row: ChannelRow): ChannelAccount {
  const authMode =
    row.auth_mode === 'oauth' ||
    row.auth_mode === 'official_api' ||
    row.auth_mode === 'public_profile' ||
    row.auth_mode === 'portal_manual'
      ? row.auth_mode
      : 'manual';
  return {
    id: row.id,
    accountId: row.account_id,
    platform: row.platform,
    handleName: row.handle_name,
    platformUid: row.platform_uid,
    profileUrl: row.profile_url,
    avatarUrl: row.avatar_url,
    authMode,
    oauthExpiresAt: row.oauth_expires_at,
    followers: row.followers,
    totalReads: row.total_reads,
    totalPlays: row.total_plays,
    totalLikes: row.total_likes,
    diagnosis: parseJsonOrNull(row.diagnosis_json),
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToSnapshot(row: SnapshotRow): ChannelSnapshot {
  return {
    id: row.id,
    channelAccountId: row.channel_account_id,
    statDate: row.stat_date,
    followers: row.followers,
    newFollowers: row.new_followers,
    reads: row.reads,
    plays: row.plays,
    createdAt: row.created_at,
  };
}

export interface AnalyticsDeps {
  db: Db;
  models: ModelRegistry;
  getWechatAccessToken: () => Promise<string | null>;
  getYoutubeApiKey: () => Promise<string | undefined>;
  fetchImpl?: typeof fetch;
}

export class AnalyticsService {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: AnalyticsDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  listChannelAccounts(): ChannelAccount[] {
    return this.deps.db
      .prepare('SELECT * FROM channel_accounts ORDER BY updated_at DESC')
      .all<ChannelRow>()
      .map(rowToChannel);
  }

  getChannelAccount(id: string): ChannelAccount {
    const row = this.deps.db
      .prepare('SELECT * FROM channel_accounts WHERE id = ?')
      .get<ChannelRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `渠道账号不存在：${id}`);
    }
    return rowToChannel(row);
  }

  upsertChannelAccount(input: {
    id?: string;
    accountId?: string | null;
    platform: string;
    handleName: string;
    platformUid?: string | null;
    profileUrl?: string | null;
    avatarUrl?: string | null;
    authMode?: ChannelAccount['authMode'];
    oauthExpiresAt?: string | null;
    followers?: number | null;
    totalReads?: number | null;
    totalPlays?: number | null;
    totalLikes?: number | null;
  }): ChannelAccount {
    if (!PLATFORM_IDS.has(input.platform)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知渠道平台：${input.platform}`);
    }
    const handleName = input.handleName.trim();
    if (handleName.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '渠道账号名称不能为空。');
    }
    const now = nowIso();
    if (input.id !== undefined) {
      const current = this.getChannelAccount(input.id);
      this.deps.db
        .prepare(
          `UPDATE channel_accounts SET account_id = ?, platform = ?, handle_name = ?,
            platform_uid = ?, profile_url = ?, avatar_url = ?, auth_mode = ?, oauth_expires_at = ?,
            followers = ?, total_reads = ?, total_plays = ?, total_likes = ?,
            updated_at = ? WHERE id = ?`,
        )
        .run(
          input.accountId === undefined ? current.accountId : input.accountId,
          input.platform,
          handleName,
          input.platformUid === undefined ? current.platformUid : input.platformUid,
          input.profileUrl === undefined ? current.profileUrl : input.profileUrl,
          input.avatarUrl === undefined ? current.avatarUrl : input.avatarUrl,
          input.authMode === undefined ? current.authMode : input.authMode,
          input.oauthExpiresAt === undefined ? current.oauthExpiresAt : input.oauthExpiresAt,
          input.followers === undefined ? current.followers : input.followers,
          input.totalReads === undefined ? current.totalReads : input.totalReads,
          input.totalPlays === undefined ? current.totalPlays : input.totalPlays,
          input.totalLikes === undefined ? current.totalLikes : input.totalLikes,
          now,
          input.id,
        );
      return this.getChannelAccount(input.id);
    }
    const id = randomUUID();
    this.deps.db
      .prepare(
        `INSERT INTO channel_accounts (id, account_id, platform, handle_name, platform_uid,
          profile_url, avatar_url, auth_mode, oauth_expires_at, followers, total_reads, total_plays,
          total_likes, diagnosis_json, last_synced_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        input.accountId ?? null,
        input.platform,
        handleName,
        input.platformUid ?? null,
        input.profileUrl ?? null,
        input.avatarUrl ?? null,
        input.authMode ?? 'manual',
        input.oauthExpiresAt ?? null,
        input.followers ?? null,
        input.totalReads ?? null,
        input.totalPlays ?? null,
        input.totalLikes ?? null,
        now,
        now,
      );
    return this.getChannelAccount(id);
  }

  deleteChannelAccount(id: string): void {
    this.getChannelAccount(id);
    this.deps.db.prepare('DELETE FROM channel_accounts WHERE id = ?').run(id);
  }

  async applyChannelProfile(
    profile: {
      platform: string;
      platformUid: string;
      handleName: string;
      avatarUrl: string | null;
      followers: number | null;
      totalReads: number | null;
      totalPlays: number | null;
      totalLikes: number | null;
    },
    authMode: ChannelAccount['authMode'],
    oauthExpiresAt: string | null = null,
  ): Promise<{ account: ChannelAccount; snapshot: ChannelSnapshot }> {
    const existing = this.listChannelAccounts().find(
      (channel) =>
        channel.platform === profile.platform &&
        ((profile.platformUid.length > 0 && channel.platformUid === profile.platformUid) ||
          channel.handleName.toLowerCase() === profile.handleName.toLowerCase()),
    );
    const account = this.upsertChannelAccount({
      ...(existing === undefined ? {} : { id: existing.id }),
      platform: profile.platform,
      handleName: profile.handleName,
      platformUid: profile.platformUid,
      avatarUrl: profile.avatarUrl,
      authMode,
      oauthExpiresAt,
      followers: profile.followers,
      totalReads: profile.totalReads,
      totalPlays: profile.totalPlays,
      totalLikes: profile.totalLikes,
    });
    const now = nowIso();
    this.deps.db
      .prepare('UPDATE channel_accounts SET last_synced_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, account.id);
    const snapshot = this.recordSnapshot({
      channelAccountId: account.id,
      followers: profile.followers,
      reads: profile.totalReads,
      plays: profile.totalPlays,
    });
    return { account: this.getChannelAccount(account.id), snapshot };
  }

  async fetchBilibiliPublicProfile(input: {
    platformUid?: string | null;
    profileUrl?: string | null;
  }): Promise<{
    platform: 'bilibili';
    platformUid: string;
    handleName: string;
    avatarUrl: string | null;
    followers: number | null;
    totalReads: number | null;
    totalPlays: number | null;
    totalLikes: number | null;
  }> {
    const fromUrl = input.profileUrl?.match(/space\.bilibili\.com\/(\d+)/i)?.[1] ?? null;
    const mid = input.platformUid?.trim() || fromUrl;
    if (mid === null || !/^\d+$/.test(mid)) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        'B站公开主页同步需要数字 UID（可在主页链接 space.bilibili.com/<mid> 中获取）。',
      );
    }
    const response = await this.fetchImpl(
      `https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(mid)}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) },
    );
    const text = await response.text();
    if (!response.ok) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', `B站主页读取失败：HTTP ${response.status}`);
    }
    let parsed: {
      code?: number;
      message?: string;
      data?: {
        card?: { mid?: string; name?: string; face?: string; fans?: number };
        like_num?: number;
        follower?: number;
      };
    };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'B站返回非 JSON 响应。');
    }
    if (parsed.code !== 0 || parsed.data === undefined) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `B站主页读取失败：${parsed.message ?? `code ${parsed.code ?? '未知'}`}`,
      );
    }
    const card = parsed.data.card;
    return {
      platform: 'bilibili',
      platformUid: card?.mid ?? mid,
      handleName: card?.name ?? `B站 UP 主 ${mid}`,
      avatarUrl: card?.face ?? null,
      followers: card?.fans ?? parsed.data.follower ?? null,
      totalReads: null,
      totalPlays: null,
      totalLikes: parsed.data.like_num ?? null,
    };
  }

  async inspectChannelProfile(input: {
    platform: string;
    platformUid?: string | null;
    profileUrl?: string | null;
  }): Promise<{
    platform: string;
    platformUid: string;
    handleName: string;
    avatarUrl: string | null;
    followers: number | null;
    totalReads: number | null;
    totalPlays: number | null;
    totalLikes: number | null;
  }> {
    if (input.platform === 'bilibili') {
      return this.fetchBilibiliPublicProfile(input);
    }
    throw new MediaDeskError(
      'ERR_UNSUPPORTED',
      '该平台主页读取需要已配置的合规解析服务；请手动填写昵称与粉丝，或配置解析服务后重试。',
    );
  }

  markOAuthExpiry(id: string, expiresAt: string): ChannelAccount {
    this.getChannelAccount(id);
    this.deps.db
      .prepare(
        "UPDATE channel_accounts SET auth_mode = 'oauth', oauth_expires_at = ?, updated_at = ? WHERE id = ?",
      )
      .run(expiresAt, nowIso(), id);
    return this.getChannelAccount(id);
  }

  setChannelAccountLink(id: string, accountId: string | null): ChannelAccount {
    this.getChannelAccount(id);
    this.deps.db
      .prepare('UPDATE channel_accounts SET account_id = ?, updated_at = ? WHERE id = ?')
      .run(accountId, nowIso(), id);
    return this.getChannelAccount(id);
  }

  recordSnapshot(input: {
    channelAccountId: string;
    statDate?: string;
    followers?: number | null;
    newFollowers?: number | null;
    reads?: number | null;
    plays?: number | null;
  }): ChannelSnapshot {
    this.getChannelAccount(input.channelAccountId);
    const statDate = input.statDate ?? localDateString(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(statDate)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `日期格式应为 YYYY-MM-DD：${statDate}`);
    }
    const now = nowIso();
    const existing = this.deps.db
      .prepare(
        'SELECT * FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = ?',
      )
      .get<SnapshotRow>(input.channelAccountId, statDate);
    const merged = {
      followers: input.followers === undefined ? (existing?.followers ?? null) : input.followers,
      newFollowers:
        input.newFollowers === undefined ? (existing?.new_followers ?? null) : input.newFollowers,
      reads: input.reads === undefined ? (existing?.reads ?? null) : input.reads,
      plays: input.plays === undefined ? (existing?.plays ?? null) : input.plays,
    };
    this.deps.db
      .prepare(
        `INSERT INTO channel_daily_snapshots (id, channel_account_id, stat_date, followers,
          new_followers, reads, plays, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET
           followers = excluded.followers,
           new_followers = excluded.new_followers,
           reads = excluded.reads,
           plays = excluded.plays`,
      )
      .run(
        existing?.id ?? randomUUID(),
        input.channelAccountId,
        statDate,
        merged.followers,
        merged.newFollowers,
        merged.reads,
        merged.plays,
        now,
      );
    if (input.followers !== undefined && input.followers !== null) {
      this.deps.db
        .prepare(
          'UPDATE channel_accounts SET followers = ?, last_synced_at = ?, updated_at = ? WHERE id = ?',
        )
        .run(input.followers, now, now, input.channelAccountId);
    }
    const row = this.deps.db
      .prepare(
        'SELECT * FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = ?',
      )
      .get<SnapshotRow>(input.channelAccountId, statDate);
    if (row === undefined) {
      throw new MediaDeskError('ERR_DB', '快照写入后无法读取。');
    }
    return rowToSnapshot(row);
  }

  listSnapshots(channelAccountId: string, limit = 30): ChannelSnapshot[] {
    this.getChannelAccount(channelAccountId);
    return this.deps.db
      .prepare(
        'SELECT * FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT ?',
      )
      .all<SnapshotRow>(channelAccountId, limit)
      .map(rowToSnapshot);
  }

  async importSnapshotsCsv(csvText: string): Promise<SnapshotImportResult> {
    const table = parseCsv(csvText);
    return this.importTable(table.headers, table.rows);
  }

  async importSnapshotsFile(buffer: Uint8Array, fileName: string): Promise<SnapshotImportResult> {
    if (/\.xlsx$/i.test(fileName)) {
      const rows = parseXlsxTable(buffer);
      const headers = rows[0] ?? [];
      return this.importTable(headers, rows.slice(1));
    }
    return this.importSnapshotsCsv(new TextDecoder().decode(buffer));
  }

  private importTable(headers: string[], rows: string[][]): SnapshotImportResult {
    const mapping = new Map<number, string>();
    headers.forEach((header, index) => {
      const mapped = HEADER_ALIASES[canonical(header)];
      if (mapped !== undefined) {
        mapping.set(index, mapped);
      }
    });
    if (![...mapping.values()].includes('handleName')) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        `导入表缺少账号列（可用表头：平台 / 账号 / 日期 / 粉丝 / 新增粉丝 / 阅读 / 播放）。`,
      );
    }
    const result: SnapshotImportResult = {
      rows: rows.length,
      snapshots: 0,
      createdChannels: 0,
      failed: [],
    };
    const cache = new Map<string, ChannelAccount>();
    rows.forEach((cells, rowIndex) => {
      const values: Record<string, string> = {};
      mapping.forEach((key, index) => {
        const value = cells[index];
        if (value !== undefined) {
          values[key] = value;
        }
      });
      const handleName = (values['handleName'] ?? '').trim();
      const platform = normalizePlatform(values['platform'] ?? 'douyin') || 'douyin';
      if (handleName.length === 0) {
        result.failed.push({ row: rowIndex + 2, message: '账号名称为空' });
        return;
      }
      if (!PLATFORM_IDS.has(platform)) {
        result.failed.push({ row: rowIndex + 2, message: `未知平台：${platform}` });
        return;
      }
      const cacheKey = `${platform}:${handleName.toLowerCase()}`;
      let channel = cache.get(cacheKey);
      if (channel === undefined) {
        channel = this.listChannelAccounts().find(
          (item) =>
            item.platform === platform &&
            item.handleName.toLowerCase() === handleName.toLowerCase(),
        );
        if (channel === undefined) {
          channel = this.upsertChannelAccount({ platform, handleName });
          result.createdChannels += 1;
        }
        cache.set(cacheKey, channel);
      }
      const statDate = (values['statDate'] ?? localDateString(new Date())).trim();
      try {
        this.recordSnapshot({
          channelAccountId: channel.id,
          statDate,
          followers: parseMetric(values['followers']),
          newFollowers: parseMetric(values['newFollowers']),
          reads: parseMetric(values['reads']),
          plays: parseMetric(values['plays']),
        });
        result.snapshots += 1;
      } catch (error) {
        result.failed.push({
          row: rowIndex + 2,
          message: error instanceof Error ? error.message : '写入失败',
        });
      }
    });
    return result;
  }

  async syncOfficialChannel(
    channelAccountId: string,
  ): Promise<{ account: ChannelAccount; snapshot: ChannelSnapshot }> {
    const account = this.getChannelAccount(channelAccountId);
    if (account.platform === 'bilibili') {
      const profile = await this.fetchBilibiliPublicProfile({
        platformUid: account.platformUid,
        profileUrl: account.profileUrl,
      });
      return this.applyChannelProfile(profile, 'public_profile');
    }
    if (account.platform === 'youtube') {
      const apiKey = await this.deps.getYoutubeApiKey();
      if (apiKey === undefined || apiKey.trim().length === 0) {
        throw new MediaDeskError(
          'ERR_PROVIDER_AUTH',
          'YouTube 官方同步需要 YouTube Data API Key，请先在设置页配置。',
        );
      }
      if (account.platformUid === null || account.platformUid.trim().length === 0) {
        throw new MediaDeskError(
          'ERR_INVALID_ARGUMENT',
          '该 YouTube 渠道账号缺少 Channel ID，无法同步官方数据。',
        );
      }
      const url = `https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${encodeURIComponent(account.platformUid)}&key=${encodeURIComponent(apiKey)}`;
      const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
      const text = await response.text();
      if (!response.ok) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `YouTube 同步失败：HTTP ${response.status}`,
        );
      }
      let parsed: {
        items?: Array<{
          statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string };
        }>;
      };
      try {
        parsed = JSON.parse(text) as typeof parsed;
      } catch {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'YouTube 返回非 JSON 响应。');
      }
      const statistics = parsed.items?.[0]?.statistics;
      if (statistics === undefined) {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'YouTube 未返回该频道统计。');
      }
      const followers =
        statistics.subscriberCount === undefined ? null : Number(statistics.subscriberCount);
      const totalPlays = statistics.viewCount === undefined ? null : Number(statistics.viewCount);
      this.deps.db
        .prepare(
          "UPDATE channel_accounts SET followers = ?, total_plays = ?, auth_mode = 'official_api', last_synced_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(
          Number.isFinite(followers) ? followers : null,
          Number.isFinite(totalPlays) ? totalPlays : null,
          nowIso(),
          nowIso(),
          channelAccountId,
        );
      const snapshot = this.recordSnapshot({
        channelAccountId,
        followers: Number.isFinite(followers) ? followers : null,
      });
      return { account: this.getChannelAccount(channelAccountId), snapshot };
    }
    if (account.platform === 'wechat') {
      const token = await this.deps.getWechatAccessToken();
      if (token === null) {
        throw new MediaDeskError(
          'ERR_PROVIDER_AUTH',
          '公众号官方同步需要 AppID / AppSecret，请先在发布页或设置页配置。',
        );
      }
      const url = `https://api.weixin.qq.com/cgi-bin/user/get?access_token=${encodeURIComponent(token)}`;
      const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
      const text = await response.text();
      let parsed: { total?: number; errcode?: number; errmsg?: string };
      try {
        parsed = JSON.parse(text) as typeof parsed;
      } catch {
        throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号返回非 JSON 响应。');
      }
      if (typeof parsed.total !== 'number') {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `公众号同步失败：${parsed.errmsg ?? `errcode ${parsed.errcode ?? '未知'}`}`,
        );
      }
      this.deps.db
        .prepare(
          "UPDATE channel_accounts SET followers = ?, auth_mode = 'official_api', last_synced_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(parsed.total, nowIso(), nowIso(), channelAccountId);
      const snapshot = this.recordSnapshot({ channelAccountId, followers: parsed.total });
      return { account: this.getChannelAccount(channelAccountId), snapshot };
    }
    throw new MediaDeskError(
      'ERR_UNSUPPORTED',
      `平台「${account.platform}」暂无可用的官方数据接口；请导入 CSV/Excel 或手动快录，绝不伪造同步结果。`,
    );
  }

  async diagnoseChannel(
    channelAccountId: string,
  ): Promise<{ diagnosis: ChannelDiagnosis; account: ChannelAccount }> {
    const account = this.getChannelAccount(channelAccountId);
    const snapshots = this.deps.db
      .prepare(
        'SELECT * FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT 30',
      )
      .all<SnapshotRow>(channelAccountId)
      .map(rowToSnapshot);
    if (snapshots.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '该渠道还没有任何数据快照，无法诊断。');
    }
    const diagnosis = await completeStructuredJson({
      models: this.deps.models,
      schema: DiagnosisSchema,
      systemPrompt:
        '你是账号增长分析师。严格基于给定渠道与快照数据输出 JSON：{"summary":"一句话诊断","strengths":["..."],"risks":["..."],"actions":["2-4 条具体行动"]}。缺失字段为 null 时不要当作 0，不得编造数据。',
      userPrompt: [
        `平台：${account.platform}`,
        `账号：${account.handleName}`,
        `当前粉丝：${account.followers ?? '—'}`,
        `近期快照（字段为 null 表示未记录）：`,
        JSON.stringify(
          snapshots.map((snapshot) => ({
            date: snapshot.statDate,
            followers: snapshot.followers,
            newFollowers: snapshot.newFollowers,
            reads: snapshot.reads,
            plays: snapshot.plays,
          })),
        ),
      ].join('\n'),
      kind: 'chat',
      maxTokens: 1500,
    });
    this.deps.db
      .prepare('UPDATE channel_accounts SET diagnosis_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(diagnosis), nowIso(), channelAccountId);
    return { diagnosis, account: this.getChannelAccount(channelAccountId) };
  }

  getOverview(metric: AnalyticsMetric = 'followers', rangeDays = 7): AnalyticsOverview {
    const column = METRIC_COLUMNS[metric];
    if (column === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知指标：${metric}`);
    }
    const days = rangeDays === 14 || rangeDays === 30 ? rangeDays : 7;
    const dates: string[] = [];
    for (let index = days - 1; index >= 0; index -= 1) {
      const date = new Date();
      date.setDate(date.getDate() - index);
      dates.push(localDateString(date));
    }
    const rows = this.deps.db
      .prepare(
        `SELECT stat_date, SUM(${column}) AS value FROM channel_daily_snapshots
         WHERE stat_date >= ? GROUP BY stat_date`,
      )
      .all<{ stat_date: string; value: number | null }>(dates[0] ?? '');
    const valueByDate = new Map(rows.map((row) => [row.stat_date, row.value]));
    const series: TrendPoint[] = dates.map((date) => ({
      date,
      value: valueByDate.get(date) ?? null,
    }));

    const channels = this.listChannelAccounts();
    const withLatest = channels.map((channel) => {
      const latestRow = this.deps.db
        .prepare(
          'SELECT * FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT 1',
        )
        .get<SnapshotRow>(channel.id);
      return {
        ...channel,
        latest: latestRow === undefined ? null : rowToSnapshot(latestRow),
      };
    });
    const followerValues = withLatest
      .map((channel) => channel.latest?.followers ?? channel.followers)
      .filter((value): value is number => value !== null && Number.isFinite(value));
    const totalFollowers =
      followerValues.length === 0 ? null : followerValues.reduce((sum, value) => sum + value, 0);

    const recentProjects = this.deps.db
      .prepare('SELECT id, title, stage, updated_at FROM projects ORDER BY updated_at DESC LIMIT 5')
      .all<{ id: string; title: string; stage: string; updated_at: string }>()
      .map((row) => ({
        id: row.id,
        title: row.title,
        stage: row.stage,
        updatedAt: row.updated_at,
      }));
    const recentPublishes = this.deps.db
      .prepare(
        `SELECT publish_records.id AS id, projects.title AS title, publish_records.platform AS platform,
          publish_records.status AS status, publish_records.updated_at AS updated_at
         FROM publish_records LEFT JOIN projects ON projects.id = publish_records.project_id
         ORDER BY publish_records.updated_at DESC LIMIT 5`,
      )
      .all<{
        id: string;
        title: string | null;
        platform: string;
        status: string;
        updated_at: string;
      }>()
      .map((row) => ({
        id: row.id,
        title: row.title ?? '未命名项目',
        platform: row.platform,
        status: row.status,
        updatedAt: row.updated_at,
      }));

    return {
      metric,
      rangeDays: days,
      totalFollowers,
      series,
      channels: withLatest,
      recentProjects,
      recentPublishes,
    };
  }
}
