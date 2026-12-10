import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { logger } from '../infra/logger.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import type { FeishuNotifier } from './feishu.js';
import {
  PLATFORM_BY_ID,
  type EpisodeReview,
  type EpisodeReviewSummary,
  type MaitianPlatform,
  type PlatformReviewSlice,
} from './types.js';

const InsightSchema = z.object({
  conclusion: z.string().min(10),
  insights: z.array(z.string().min(6)).min(3).max(5),
  actions: z.array(z.string().min(6)).min(2).max(5),
});

export interface ReviewSnapshotRow {
  platform: string;
  platformItemId: string;
  title: string;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
}

interface SnapshotDbRow {
  platform: string;
  platform_item_id: string;
  title: string;
  published_at: string | null;
  days_since_publish: number;
  views: number | null;
  likes: number | null;
  collects: number | null;
  comments: number | null;
  shares: number | null;
  created_at: string;
}

interface ReviewRow {
  id: string;
  project_id: string | null;
  milestone_day: number;
  summary_json: string;
  ai_insight_json: string | null;
  notified_feishu: number;
  created_at: string;
}

export function platformLabel(platform: string): string {
  return PLATFORM_BY_ID[platform as MaitianPlatform]?.label ?? platform;
}

function sum(value: number | null | undefined): number {
  return value !== null && value !== undefined && Number.isFinite(value) ? value : 0;
}

/**
 * 同龄复盘纯算法：按平台汇总播放占比、互动率，并与上一期同天数据比较涨跌幅。
 */
export function buildReviewSummary(input: {
  current: ReviewSnapshotRow[];
  previous: ReviewSnapshotRow[];
  milestoneDay: number;
  generatedAt?: string;
}): EpisodeReviewSummary {
  const totalViews = input.current.reduce((total, row) => total + sum(row.views), 0);
  const platforms = new Set(input.current.map((row) => row.platform));
  const slices: PlatformReviewSlice[] = [...platforms].map((platform) => {
    const rows = input.current.filter((row) => row.platform === platform);
    const views = rows.reduce((total, row) => total + sum(row.views), 0);
    const likes = rows.reduce((total, row) => total + sum(row.likes), 0);
    const comments = rows.reduce((total, row) => total + sum(row.comments), 0);
    const shares = rows.reduce((total, row) => total + sum(row.shares), 0);
    const previousViews = input.previous
      .filter((row) => row.platform === platform)
      .reduce((total, row) => total + sum(row.views), 0);
    return {
      platform,
      label: platformLabel(platform),
      views,
      sharePct: totalViews > 0 ? Number(((views / totalViews) * 100).toFixed(1)) : 0,
      engagementRate:
        views > 0 ? Number((((likes + comments + shares) / views) * 100).toFixed(2)) : null,
      deltaPct:
        previousViews > 0
          ? Number((((views - previousViews) / previousViews) * 100).toFixed(1))
          : null,
    };
  });
  const previousTotalViews = input.previous.reduce((total, row) => total + sum(row.views), 0);
  const topWorks = [...input.current]
    .filter((row) => row.views !== null)
    .sort((left, right) => sum(right.views) - sum(left.views))
    .slice(0, 5)
    .map((row) => ({ platform: row.platform, title: row.title, views: row.views }));
  return {
    milestoneDay: input.milestoneDay,
    generatedAt: input.generatedAt ?? nowIso(),
    workCount: new Set(input.current.map((row) => `${row.platform}:${row.platformItemId}`)).size,
    totalViews,
    platforms: slices.sort((left, right) => right.views - left.views),
    topWorks,
    previousTotalViews,
    deltaPct:
      previousTotalViews > 0
        ? Number((((totalViews - previousTotalViews) / previousTotalViews) * 100).toFixed(1))
        : null,
  };
}

export class MaitianReviewService {
  constructor(
    private readonly db: Db,
    private readonly models: ModelRegistry,
    private readonly feishu: FeishuNotifier,
  ) {}

  async generate(input: {
    milestoneDay: number;
    projectId?: string | null;
    notify?: boolean;
  }): Promise<EpisodeReview> {
    if (![0, 1, 3, 7].includes(input.milestoneDay)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '复盘节点仅支持 1 / 3 / 7 天或 0（周报）。');
    }
    const all = this.loadSnapshots();
    const current = this.currentRows(all, input.milestoneDay);
    if (current.length === 0) {
      throw new MediaDeskError(
        'ERR_NOT_FOUND',
        input.milestoneDay === 0
          ? '近 7 天没有已发布作品的快照，无法生成周报。'
          : `还没有发布后第 ${input.milestoneDay} 天的作品快照；请保持每日采集。`,
      );
    }
    const previous = this.previousRows(all, current, input.milestoneDay);
    const summary = buildReviewSummary({
      current,
      previous,
      milestoneDay: input.milestoneDay,
      generatedAt: nowIso(),
    });
    let aiInsight: EpisodeReview['aiInsight'] = null;
    let aiError: string | null = null;
    try {
      aiInsight = await completeStructuredJson({
        models: this.models,
        schema: InsightSchema,
        systemPrompt: [
          '你是 MediaDesk 的编导复盘教练。根据真实同龄复盘数据给出结论、洞察与下一步动作。',
          '只使用给定数据，不编造播放量、粉丝或平台规则。',
          '输出严格 JSON：{"conclusion":"","insights":[""],"actions":[""]}；insights 3-5 条，actions 2-5 条。',
        ].join('\n'),
        userPrompt: `复盘数据：\n${JSON.stringify(summary, null, 2)}`,
        kind: 'chat',
        maxTokens: 2500,
      });
    } catch (error) {
      aiError = error instanceof Error ? error.message : String(error);
      logger.warn('复盘 AI 结论生成失败（保留确定性复盘）', { message: aiError });
    }
    const id = randomUUID();
    const createdAt = nowIso();
    let notified = false;
    if (input.notify === true) {
      try {
        notified = await this.feishu.sendCard({
          title: `第 ${input.milestoneDay === 0 ? '7' : input.milestoneDay} 天复盘 · 总播放 ${summary.totalViews}`,
          lines: [
            `**作品数**：${summary.workCount}`,
            `**总播放**：${summary.totalViews}`,
            summary.deltaPct === null
              ? '**同龄对比**：暂无上一期数据'
              : `**同龄对比**：${summary.deltaPct > 0 ? '+' : ''}${summary.deltaPct}%`,
            ...summary.platforms.map(
              (platform) => `- ${platform.label}：${platform.views} 播放（${platform.sharePct}%）`,
            ),
          ],
          template: summary.deltaPct !== null && summary.deltaPct < 0 ? 'orange' : 'green',
        });
      } catch (error) {
        logger.warn('复盘飞书通知失败', {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    this.db
      .prepare(
        `INSERT INTO episode_reviews
          (id, project_id, milestone_day, summary_json, ai_insight_json, notified_feishu, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId ?? null,
        input.milestoneDay,
        JSON.stringify(summary),
        aiInsight === null ? null : JSON.stringify(aiInsight),
        notified ? 1 : 0,
        createdAt,
      );
    return {
      id,
      projectId: input.projectId ?? null,
      milestoneDay: input.milestoneDay,
      summary,
      aiInsight,
      aiError,
      notifiedFeishu: notified,
      createdAt,
    };
  }

  listReviews(projectId?: string | null): EpisodeReview[] {
    const rows =
      projectId === undefined || projectId === null
        ? this.db.prepare('SELECT * FROM episode_reviews ORDER BY created_at DESC').all<ReviewRow>()
        : this.db
            .prepare('SELECT * FROM episode_reviews WHERE project_id = ? ORDER BY created_at DESC')
            .all<ReviewRow>(projectId);
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      milestoneDay: row.milestone_day,
      summary: JSON.parse(row.summary_json) as EpisodeReviewSummary,
      aiInsight:
        row.ai_insight_json === null
          ? null
          : (JSON.parse(row.ai_insight_json) as EpisodeReview['aiInsight']),
      notifiedFeishu: row.notified_feishu === 1,
      createdAt: row.created_at,
    }));
  }

  private loadSnapshots(): Array<ReviewSnapshotRow & { days: number; createdAt: string }> {
    return this.db
      .prepare(
        `SELECT s.platform, s.platform_item_id, w.title, w.published_at, s.days_since_publish,
          s.views, s.likes, s.collects, s.comments, s.shares, s.created_at
         FROM maitian_work_snapshots s
         JOIN maitian_account_works w
           ON w.platform = s.platform AND w.platform_item_id = s.platform_item_id
         ORDER BY s.created_at ASC`,
      )
      .all<SnapshotDbRow>()
      .map((row) => ({
        platform: row.platform,
        platformItemId: row.platform_item_id,
        title: row.title,
        publishedAt: row.published_at,
        views: row.views,
        likes: row.likes,
        collects: row.collects,
        comments: row.comments,
        shares: row.shares,
        days: row.days_since_publish,
        createdAt: row.created_at,
      }));
  }

  private currentRows(
    all: Array<ReviewSnapshotRow & { days: number; createdAt: string }>,
    milestoneDay: number,
  ): ReviewSnapshotRow[] {
    if (milestoneDay !== 0) {
      const recentCutoff = Date.now() - 7 * 86_400_000;
      return all.filter(
        (row) => row.days === milestoneDay && Date.parse(row.createdAt) >= recentCutoff,
      );
    }
    if (milestoneDay === 0) {
      const cutoff = Date.now() - 7 * 86_400_000;
      const latest = new Map<string, (typeof all)[number]>();
      for (const row of all) {
        if (row.publishedAt === null) {
          continue;
        }
        const published = Date.parse(row.publishedAt);
        if (!Number.isFinite(published) || published < cutoff) {
          continue;
        }
        const key = `${row.platform}:${row.platformItemId}`;
        const existing = latest.get(key);
        if (existing === undefined || row.days > existing.days) {
          latest.set(key, row);
        }
      }
      return [...latest.values()];
    }
    return [];
  }

  private previousRows(
    all: Array<ReviewSnapshotRow & { days: number; createdAt: string }>,
    current: ReviewSnapshotRow[],
    milestoneDay: number,
  ): ReviewSnapshotRow[] {
    const platforms = new Set(current.map((row) => row.platform));
    const previous: ReviewSnapshotRow[] = [];
    for (const platform of platforms) {
      const platformCurrent = current.filter((row) => row.platform === platform);
      const earliest = platformCurrent
        .map((row) =>
          row.publishedAt === null ? Number.POSITIVE_INFINITY : Date.parse(row.publishedAt),
        )
        .filter((value) => Number.isFinite(value))
        .sort((left, right) => left - right)[0];
      if (earliest === undefined) {
        continue;
      }
      const currentIds = new Set(platformCurrent.map((row) => row.platformItemId));
      const candidates = all
        .filter((row) => {
          if (row.platform !== platform || currentIds.has(row.platformItemId)) {
            return false;
          }
          if (milestoneDay !== 0 && row.days !== milestoneDay) {
            return false;
          }
          if (row.publishedAt === null) {
            return false;
          }
          const published = Date.parse(row.publishedAt);
          return Number.isFinite(published) && published < earliest;
        })
        .sort((left, right) => {
          const leftTime = left.publishedAt === null ? 0 : Date.parse(left.publishedAt);
          const rightTime = right.publishedAt === null ? 0 : Date.parse(right.publishedAt);
          return rightTime - leftTime;
        });
      const chosen = candidates[0];
      if (chosen !== undefined) {
        previous.push(chosen);
      }
    }
    return previous;
  }
}
