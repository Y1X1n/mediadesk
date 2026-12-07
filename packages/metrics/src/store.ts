import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { atomicWriteJson, resolveAccountPath, type PlatformAccount } from '@mediadesk/core';
import {
  parseMetricSnapshot,
  parseWorkMetric,
  type DataCenterSummary,
  type MetricQuality,
  type MetricSnapshot,
  type MetricSource,
  type PlatformSummary,
  type TrendPoint,
  type WorkMetric,
} from './schema.js';

/** 快照落在账号目录内：workspaces/<account>/metrics/snapshots/<id>.json。 */
export const SNAPSHOTS_DIR = 'metrics/snapshots';
export const WORKS_DIR = 'metrics/works';

/** 来源优先级：official_api > user_import > manual。 */
const SOURCE_PRIORITY: Record<MetricSource, number> = {
  official_api: 3,
  user_import: 2,
  manual: 1,
};

export function sourcePriority(source: MetricSource): number {
  return SOURCE_PRIORITY[source];
}

function sha8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function snapshotIdFor(accountId: string, platformAccountId: string, date: string): string {
  return `ms_${sha8(`${accountId}\n${platformAccountId}\n${date}`)}`;
}

export interface SaveSnapshotInput {
  accountId: string;
  platform: MetricSnapshot['platform'];
  platformAccountId: string;
  date: string;
  followers?: number | null;
  reads?: number | null;
  plays?: number | null;
  dailyNew?: number | null;
  source: MetricSource;
  quality?: MetricQuality;
  /** 用于去重/冲突诊断；缺省按内容计算。 */
  rawHash?: string;
  now?: () => Date;
}

function snapshotPath(root: string, accountId: string, snapshotId: string): string {
  return resolveAccountPath(root, accountId, `${SNAPSHOTS_DIR}/${snapshotId}.json`, 'metric_snapshot');
}

async function readSnapshots(root: string, accountId: string): Promise<MetricSnapshot[]> {
  const dir = resolveAccountPath(root, accountId, SNAPSHOTS_DIR, 'metric_snapshots');
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }
  const snapshots: MetricSnapshot[] = [];
  for (const entry of entries.sort()) {
    if (!/^ms_[a-f0-9]{8}\.json$/.test(entry)) {
      continue;
    }
    try {
      snapshots.push(
        parseMetricSnapshot(
          JSON.parse(await readFile(join(dir, entry), 'utf8')) as unknown,
        ),
      );
    } catch {
      // 损坏跳过，不阻断读取。
    }
  }
  return snapshots;
}

function assertDate(date: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`日期非法: ${date}（需 YYYY-MM-DD）`);
  }
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`日期非法: ${date}`);
  }
}

/**
 * 保存快照：同日同账号同平台唯一。冲突按来源优先级保留高优先级；
 * 同源更新指标；低优先级不覆盖高优先级（保留 raw_hash/来源）。
 * 返回 { snapshot, duplicate }：内容相同且同源为 duplicate。
 */
export async function saveSnapshot(
  root: string,
  input: SaveSnapshotInput,
): Promise<{ snapshot: MetricSnapshot; duplicate: boolean; keptExisting: boolean; isNew: boolean }> {
  assertDate(input.date);
  const now = input.now?.() ?? new Date();
  const stamp = now.toISOString();
  const id = snapshotIdFor(input.accountId, input.platformAccountId, input.date);
  const contentKey = JSON.stringify({
    followers: input.followers ?? null,
    reads: input.reads ?? null,
    plays: input.plays ?? null,
    daily_new: input.dailyNew ?? null,
    source: input.source,
  });
  const rawHash = input.rawHash ?? sha256(contentKey);
  const quality =
    input.quality ??
    ([input.followers, input.reads, input.plays, input.dailyNew].some((value) => value == null)
      ? 'partial'
      : 'complete');

  let existing: MetricSnapshot | undefined;
  try {
    existing = parseMetricSnapshot(
      JSON.parse(await readFile(snapshotPath(root, input.accountId, id), 'utf8')) as unknown,
    );
  } catch {
    existing = undefined;
  }

  const candidate: MetricSnapshot = parseMetricSnapshot({
    schema_version: 1,
    snapshot_id: id,
    account_id: input.accountId,
    platform: input.platform,
    platform_account_id: input.platformAccountId,
    date: input.date,
    followers: input.followers ?? null,
    reads: input.reads ?? null,
    plays: input.plays ?? null,
    daily_new: input.dailyNew ?? null,
    source: input.source,
    quality,
    raw_hash: rawHash,
    observed_at: stamp,
    created_at: existing?.created_at ?? stamp,
    updated_at: stamp,
  });

  if (existing !== undefined) {
    // 低优先级不覆盖高优先级。
    if (sourcePriority(existing.source) > sourcePriority(input.source)) {
      return { snapshot: existing, duplicate: false, keptExisting: true, isNew: false };
    }
    if (
      existing.source === input.source &&
      existing.raw_hash === rawHash &&
      existing.followers === candidate.followers &&
      existing.reads === candidate.reads &&
      existing.plays === candidate.plays &&
      existing.daily_new === candidate.daily_new
    ) {
      return { snapshot: existing, duplicate: true, keptExisting: true, isNew: false };
    }
  }

  const target = snapshotPath(root, input.accountId, id);
  await mkdir(dirname(target), { recursive: true });
  await atomicWriteJson(target, candidate);
  return { snapshot: candidate, duplicate: false, keptExisting: false, isNew: existing === undefined };
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** 生成最近 windowDays 天的日期序列（含今天，升序）。 */
export function dateWindow(today: Date, windowDays: number): string[] {
  const dates: string[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const day = new Date(today.getTime() - offset * 24 * 60 * 60 * 1000);
    dates.push(day.toISOString().slice(0, 10));
  }
  return dates;
}

/**
 * 趋势聚合：按日汇总某账号全部平台。缺失为 null（不插值）。
 * 某日无任何快照 → 全 null 点（保持窗口长度，UI 显示 N/A）。
 */
export function aggregateTrend(
  snapshots: readonly MetricSnapshot[],
  dates: readonly string[],
): TrendPoint[] {
  return dates.map((date) => {
    const sameDay = snapshots.filter((snapshot) => snapshot.date === date);
    if (sameDay.length === 0) {
      return { date, followers: null, reads: null, plays: null, daily_new: null };
    }
    const sumOrNull = (pick: (snapshot: MetricSnapshot) => number | null): number | null => {
      const values = sameDay.map(pick).filter((value): value is number => value !== null);
      return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0);
    };
    return {
      date,
      followers: sumOrNull((snapshot) => snapshot.followers),
      reads: sumOrNull((snapshot) => snapshot.reads),
      plays: sumOrNull((snapshot) => snapshot.plays),
      daily_new: sumOrNull((snapshot) => snapshot.daily_new),
    };
  });
}

function latestByPlatform(
  snapshots: readonly MetricSnapshot[],
  platformAccountId: string,
): MetricSnapshot | undefined {
  return snapshots
    .filter((snapshot) => snapshot.platform_account_id === platformAccountId)
    .sort((left, right) => right.date.localeCompare(left.date))[0];
}

/** 作品表现排序：阅读降序 → 播放降序 → 点赞降序；缺失值最后，同值按 work_id 稳定排序。 */
export function sortWorksByPerformance(works: readonly WorkMetric[]): WorkMetric[] {
  const desc = (left: number | null, right: number | null): number => {
    if (left === right) {
      return 0;
    }
    if (left === null) {
      return 1;
    }
    if (right === null) {
      return -1;
    }
    return right - left;
  };
  return [...works].sort(
    (left, right) =>
      desc(left.reads, right.reads) ||
      desc(left.plays, right.plays) ||
      desc(left.likes, right.likes) ||
      left.work_id.localeCompare(right.work_id),
  );
}

function syncStatusFor(
  account: PlatformAccount,
  latest: MetricSnapshot | undefined,
): PlatformSummary['sync_status'] {
  if (account.status === 'expired' || account.status === 'disabled') {
    return 'expired';
  }
  return latest === undefined ? 'not_connected' : 'synced';
}

async function readWorks(root: string, accountId: string): Promise<WorkMetric[]> {
  const dir = resolveAccountPath(root, accountId, WORKS_DIR, 'work_metrics');
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }
  const works: WorkMetric[] = [];
  for (const entry of entries.sort()) {
    if (!/^[a-z0-9_-]{1,80}\.json$/i.test(entry)) {
      continue;
    }
    try {
      works.push(
        parseWorkMetric(JSON.parse(await readFile(join(dir, entry), 'utf8')) as unknown),
      );
    } catch {
      // 损坏跳过
    }
  }
  return works;
}

/**
 * 数据中心汇总：总粉丝/阅读/播放/每日新增、7/14 天趋势、渠道汇总、作品表现、同步状态。
 * 平台账号来自 connectors（跨账号隔离）；缺失指标保持 null。
 */
export async function summarize(
  root: string,
  input: {
    accountId: string;
    platforms: readonly PlatformAccount[];
    windowDays: 7 | 14;
    now?: () => Date;
  },
): Promise<DataCenterSummary> {
  const now = input.now?.() ?? new Date();
  const snapshots = await readSnapshots(root, input.accountId);
  const works = await readWorks(root, input.accountId);
  const dates = dateWindow(now, input.windowDays);
  const trend = aggregateTrend(snapshots, dates);

  const platforms: PlatformSummary[] = input.platforms.map((account) => {
    const latest = latestByPlatform(snapshots, account.platform_account_id);
    return {
      platform: account.platform,
      platform_account_id: account.platform_account_id,
      display_name: account.display_name,
      followers: latest?.followers ?? null,
      reads: latest?.reads ?? null,
      plays: latest?.plays ?? null,
      daily_new: latest?.daily_new ?? null,
      last_observed_at: latest?.observed_at ?? account.last_sync_at ?? null,
      followers_share: null,
      sync_status: syncStatusFor(account, latest),
    };
  });
  const totalFollowers = platforms
    .map((entry) => entry.followers)
    .filter((value): value is number => value !== null);
  const followersSum = totalFollowers.length === 0 ? null : totalFollowers.reduce((sum, value) => sum + value, 0);
  if (followersSum !== null && followersSum > 0) {
    for (const entry of platforms) {
      entry.followers_share = entry.followers === null ? null : round(entry.followers / followersSum);
    }
  }

  const lastPoint = trend.at(-1);
  const rankedWorks = sortWorksByPerformance(works);
  const connected = input.platforms.filter(
    (account) => account.status === 'connected' || account.status === 'manual',
  ).length;
  const lastSynced = snapshots
    .map((snapshot) => snapshot.observed_at)
    .sort((left, right) => right.localeCompare(left))[0] ?? null;

  return {
    account_id: input.accountId,
    window_days: input.windowDays,
    totals: {
      followers: followersSum,
      reads: lastPoint?.reads ?? null,
      plays: lastPoint?.plays ?? null,
      daily_new: lastPoint?.daily_new ?? null,
    },
    trend,
    platforms,
    works: rankedWorks.map((work) => ({
      work_id: work.work_id,
      platform: work.platform,
      title: work.title,
      url: work.url,
      reads: work.reads,
      likes: work.likes,
      plays: work.plays,
    })),
    sync: {
      connected,
      missing: input.platforms.length - connected,
      last_synced_at: lastSynced,
    },
  };
}
