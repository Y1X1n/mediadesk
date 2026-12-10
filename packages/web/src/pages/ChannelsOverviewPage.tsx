import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  AnalyticsOverviewDto,
  EpisodeReviewDto,
  MaitianPlatformStateDto,
  TrendPointDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { TrendChart } from '../components/TrendChart';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { api, errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';

type Metric = 'followers' | 'reads' | 'plays' | 'new_followers';

const METRIC_LABELS: Record<Metric, string> = {
  followers: '粉丝',
  reads: '阅读',
  plays: '播放',
  new_followers: '新增粉丝',
};

const REVIEW_TITLES: Record<number, string> = {
  1: '第 1 天同龄复盘',
  3: '第 3 天同龄复盘',
  7: '第 7 天同龄复盘',
  0: '近 7 天周报',
};

function num(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

function analyticsPlatform(platform: string): string {
  return platform === 'xhs' ? 'xiaohongshu' : platform;
}

export function ChannelsOverviewPage(): ReactNode {
  const toast = useToast();
  const [metric, setMetric] = useState<Metric>('followers');
  const [rangeDays, setRangeDays] = useState(30);
  const [overview, setOverview] = useState<AnalyticsOverviewDto | null>(null);
  const [platforms, setPlatforms] = useState<MaitianPlatformStateDto[]>([]);
  const [reviews, setReviews] = useState<EpisodeReviewDto[]>([]);
  const [busy, setBusy] = useState<string | number | null>(null);

  const load = useCallback(async () => {
    setBusy('load');
    try {
      const [nextOverview, nextPlatforms, nextReviews] = await Promise.all([
        unwrap(api.analytics.overview(metric, rangeDays)),
        unwrap(apiV6.maitian.platforms()),
        unwrap(apiV6.maitian.reviews()),
      ]);
      setOverview(nextOverview);
      setPlatforms(nextPlatforms);
      setReviews(nextReviews);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  }, [metric, rangeDays, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = (): void => {
      void load();
    };
    window.addEventListener('mediadesk:channels-updated', refresh);
    return () => {
      window.removeEventListener('mediadesk:channels-updated', refresh);
    };
  }, [load]);

  const syncAll = async (): Promise<void> => {
    setBusy('sync-all');
    try {
      const results = await unwrap(apiV6.maitian.syncAll());
      await load();
      const loggedIn = results.filter((item) => item.check.status === 'logged_in');
      toast.notify(
        `一键同步完成：${loggedIn.length}/${results.length} 个平台已登录并刷新总览。`,
        loggedIn.length > 0 ? 'success' : 'error',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const syncPlatform = async (platform: MaitianPlatformStateDto['platform']): Promise<void> => {
    setBusy(`sync-${platform}`);
    try {
      const result = await unwrap(apiV6.maitian.syncPlatform(platform));
      await load();
      toast.notify(
        result.check.status === 'logged_in'
          ? `${result.label}已同步：粉丝 ${result.followers?.total ?? '—'}，作品 ${result.works?.collected ?? 0} 条。`
          : `${result.label}：${result.check.reason ?? '未登录'}`,
        result.check.status === 'logged_in' ? 'success' : 'error',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const goLogin = async (platform: MaitianPlatformStateDto['platform']): Promise<void> => {
    try {
      await unwrap(apiV6.maitian.login(platform));
      toast.notify('已打开专用 Chromium 登录页，请本人完成登录。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const generate = async (milestoneDay: number): Promise<void> => {
    setBusy(milestoneDay);
    try {
      await unwrap(apiV6.maitian.generateReview(milestoneDay, { notify: true }));
      await load();
      toast.notify(`${REVIEW_TITLES[milestoneDay] ?? '复盘'}已生成，并尝试推送飞书。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const latestReviews = new Map<number, EpisodeReviewDto>();
  for (const review of reviews) {
    if (!latestReviews.has(review.milestoneDay)) {
      latestReviews.set(review.milestoneDay, review);
    }
  }
  const totalFollowers =
    overview?.totalFollowers ??
    (overview === null
      ? null
      : overview.channels.reduce((sum, channel) => sum + (channel.followers ?? 0), 0) || null);
  const series: TrendPointDto[] = overview?.series ?? [];

  return (
    <div
      data-testid="page-channels"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="渠道总览与复盘"
        subtitle="全渠道粉丝与 7/14/30 天趋势、7 平台登录矩阵、第 1/3/7 天同龄复盘与周报"
        actions={
          <div className="row">
            <select
              className="select"
              style={{ width: 130 }}
              value={metric}
              onChange={(e) => setMetric(e.target.value as Metric)}
            >
              {(Object.keys(METRIC_LABELS) as Metric[]).map((item) => (
                <option key={item} value={item}>
                  {METRIC_LABELS[item]}
                </option>
              ))}
            </select>
            <div className="view-toggle">
              {[7, 14, 30].map((days) => (
                <button
                  key={days}
                  type="button"
                  className={rangeDays === days ? 'is-active' : ''}
                  onClick={() => setRangeDays(days)}
                >
                  {days} 天
                </button>
              ))}
            </div>
          </div>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflow: 'auto' }}>
        <div className="channel-bento">
          <section className="channel-hero">
            <div className="channel-hero-label">全渠道粉丝</div>
            <div className="channel-hero-value">{num(totalFollowers)}</div>
            <div className="text-xs muted">
              {overview === null
                ? '正在读取渠道数据…'
                : `覆盖 ${overview.channels.length} 个渠道账号 · 区间 ${rangeDays} 天`}
            </div>
            <div className="channel-hero-actions">
              <Button
                variant="primary"
                size="sm"
                disabled={busy !== null}
                onClick={() => void syncAll()}
              >
                {busy === 'sync-all' ? '同步中…' : '一键同步已登录渠道'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy !== null}
                onClick={() => void load()}
              >
                {busy === 'load' ? '刷新中…' : '刷新数据'}
              </Button>
            </div>
          </section>
          <section className="channel-trend">
            <div className="channel-section-head">
              <div className="section-title" style={{ marginTop: 0 }}>
                {METRIC_LABELS[metric]}趋势 · 近 {rangeDays} 天
              </div>
            </div>
            <TrendChart points={series} height={190} />
          </section>
          <section className="channel-platforms">
            <div className="channel-section-head">
              <div className="section-title" style={{ marginTop: 0 }}>
                7 平台登录矩阵
              </div>
            </div>
            <div className="channel-platform-grid">
              {platforms.map((platform) => {
                const channel = overview?.channels.find(
                  (item) => item.platform === analyticsPlatform(platform.platform),
                );
                const status = !platform.enabled
                  ? '已停用'
                  : platform.loginStatus === 'logged_in'
                    ? '已登录'
                    : platform.loginStatus === 'logged_out'
                      ? '掉线'
                      : '待体检';
                const tone = !platform.enabled
                  ? 'is-neutral'
                  : platform.loginStatus === 'logged_in'
                    ? 'is-success'
                    : platform.loginStatus === 'logged_out'
                      ? 'is-danger'
                      : 'is-warning';
                return (
                  <div key={platform.platform} className="channel-platform-cell">
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <strong>{platform.label}</strong>
                      <span className={`badge ${tone}`}>{status}</span>
                    </div>
                    <div className="channel-platform-followers">
                      {num(channel?.followers ?? null)}
                    </div>
                    <div className="text-xs muted">
                      粉丝 · 作品 {platform.workCount} 条
                    </div>
                    <div className="text-xs muted">
                      {channel?.handleName ?? platform.accountNickname ?? '未读取到昵称'}
                    </div>
                    <div className="text-xs muted">
                      {channel?.lastSyncedAt === null || channel?.lastSyncedAt === undefined
                        ? '无快照'
                        : formatDateTime(channel.lastSyncedAt)}
                    </div>
                    <Button
                      variant={platform.loginStatus === 'logged_in' ? 'secondary' : 'primary'}
                      size="sm"
                      disabled={busy !== null}
                      onClick={() =>
                        void (platform.loginStatus === 'logged_in'
                          ? syncPlatform(platform.platform)
                          : goLogin(platform.platform))
                      }
                    >
                      {busy === `sync-${platform.platform}`
                        ? '同步中…'
                        : platform.loginStatus === 'logged_in'
                          ? '立即同步'
                          : '去登录'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>
          <section className="channel-reviews">
            <div className="channel-section-head">
              <div className="section-title" style={{ marginTop: 0 }}>
                同龄复盘与周报
              </div>
              <div className="row">
                {[1, 3, 7, 0].map((day) => (
                  <Button
                    key={day}
                    variant="secondary"
                    size="sm"
                    data-testid={`review-generate-${day}`}
                    disabled={busy !== null}
                    onClick={() => void generate(day)}
                  >
                    {busy === day ? '生成中…' : day === 0 ? '生成周报' : `生成第 ${day} 天`}
                  </Button>
                ))}
              </div>
            </div>
            {latestReviews.size === 0 ? (
              <EmptyState
                icon="chart"
                title="还没有复盘"
                description="保持每日采集后，系统会按发布后第 1/3/7 天生成同龄复盘，并可与上一期同天数据对比。"
              />
            ) : (
              <div className="channel-review-grid">
                {[...latestReviews.entries()]
                  .sort((left, right) => left[0] - right[0])
                  .map(([day, review]) => (
                    <article key={review.id} className="channel-review-card">
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <strong>{REVIEW_TITLES[day] ?? `第 ${day} 天`}</strong>
                        <span className="text-xs muted">{formatDateTime(review.createdAt)}</span>
                      </div>
                      <div className="channel-review-kpis">
                        <span>总播放 {review.summary.totalViews}</span>
                        <span>
                          同龄对比{' '}
                          {review.summary.deltaPct === null
                            ? '—'
                            : `${review.summary.deltaPct > 0 ? '+' : ''}${review.summary.deltaPct}%`}
                        </span>
                        <span>作品 {review.summary.workCount}</span>
                      </div>
                      <div className="channel-review-platforms">
                        {review.summary.platforms.map((platform) => (
                          <span key={platform.platform} className="badge is-neutral">
                            {platform.label} {platform.sharePct}% ·{' '}
                            {platform.engagementRate === null
                              ? '互动率 —'
                              : `互动率 ${platform.engagementRate}%`}
                          </span>
                        ))}
                      </div>
                      {review.aiInsight === null ? (
                        <div className="text-xs muted">
                          AI 结论未生成{review.aiError ? `：${review.aiError}` : ''}
                        </div>
                      ) : (
                        <div className="channel-review-insight">
                          <div className="text-sm">{review.aiInsight.conclusion}</div>
                          <ul>
                            {review.aiInsight.insights.map((insight) => (
                              <li key={insight}>{insight}</li>
                            ))}
                          </ul>
                          <div className="framework-constraints">
                            {review.aiInsight.actions.map((action) => (
                              <span key={action} className="badge is-warning">
                                {action}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="text-xs muted">
                        {review.notifiedFeishu ? '已推送飞书' : '未推送飞书'}
                      </div>
                    </article>
                  ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
