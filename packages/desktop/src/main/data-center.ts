import {
  summarize,
  importMetrics,
  type DataCenterSummary,
  type ImportMetricsResult,
} from '@mediadesk/metrics';
import type { PlatformAccount } from '@mediadesk/core';
import type { ConnectorData } from './connectors.js';
import type {
  DataCenterSummaryDto,
  MetricsImportInput,
  MetricsImportResultDto,
  PlatformSummaryDto,
  TrendPointDto,
} from '../shared/ipc.js';

function toTrendDto(point: DataCenterSummary['trend'][number]): TrendPointDto {
  return {
    date: point.date,
    followers: point.followers,
    reads: point.reads,
    plays: point.plays,
    dailyNew: point.daily_new,
  };
}

function toPlatformDto(entry: DataCenterSummary['platforms'][number]): PlatformSummaryDto {
  return {
    platform: entry.platform,
    platformAccountId: entry.platform_account_id,
    displayName: entry.display_name,
    followers: entry.followers,
    reads: entry.reads,
    plays: entry.plays,
    dailyNew: entry.daily_new,
    lastObservedAt: entry.last_observed_at,
    followersShare: entry.followers_share,
    syncStatus: entry.sync_status,
  };
}

function toSummaryDto(summary: DataCenterSummary): DataCenterSummaryDto {
  return {
    accountId: summary.account_id,
    windowDays: summary.window_days,
    totals: {
      followers: summary.totals.followers,
      reads: summary.totals.reads,
      plays: summary.totals.plays,
      dailyNew: summary.totals.daily_new,
    },
    trend: summary.trend.map(toTrendDto),
    platforms: summary.platforms.map(toPlatformDto),
    works: summary.works.map((work) => ({
      workId: work.work_id,
      platform: work.platform,
      title: work.title,
      url: work.url,
      reads: work.reads,
      likes: work.likes,
      plays: work.plays,
    })),
    sync: {
      connected: summary.sync.connected,
      missing: summary.sync.missing,
      lastSyncedAt: summary.sync.last_synced_at,
    },
  };
}

/**
 * 桌面数据中心数据层：汇总来自 connectors（7 平台账号）+ metrics 快照。
 * 缺失指标为 null（UI 显示 N/A）；无快照返回空趋势/空渠道，不伪造数据。
 */
export class DataCenterData {
  constructor(
    private readonly root: string,
    private readonly connectors: ConnectorData,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async platformAccounts(accountId: string): Promise<PlatformAccount[]> {
    // connectors 返回 DTO；此处仅需平台/账号/状态字段，直接复用 DTO 形状。
    const dtos = await this.connectors.list(accountId);
    return dtos.map((dto) => ({
      schema_version: 1 as const,
      platform_account_id: dto.platformAccountId,
      platform: dto.platform,
      display_name: dto.displayName,
      auth_kind: dto.authKind,
      credential_ref: dto.credentialRef,
      external_id: dto.externalId,
      capabilities: dto.capabilities,
      status: dto.status,
      account_id: accountId,
      created_at: dto.createdAt,
      updated_at: dto.updatedAt,
    })) as PlatformAccount[];
  }

  async summary(input: {
    accountId: string;
    windowDays: 7 | 14;
  }): Promise<DataCenterSummaryDto> {
    const platforms = await this.platformAccounts(input.accountId);
    const summary = await summarize(this.root, {
      accountId: input.accountId,
      platforms,
      windowDays: input.windowDays,
      now: this.now,
    });
    return toSummaryDto(summary);
  }

  async importMetrics(input: MetricsImportInput): Promise<MetricsImportResultDto> {
    const result: ImportMetricsResult = await importMetrics({
      root: this.root,
      accountId: input.accountId,
      content: input.content,
      source: 'user_import',
      now: this.now,
    });
    return {
      added: result.added,
      updated: result.updated,
      duplicate: result.duplicate,
      keptExisting: result.keptExisting,
      failed: result.failed,
      total: result.total,
    };
  }
}
