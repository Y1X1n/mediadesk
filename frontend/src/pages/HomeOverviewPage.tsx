import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type { AnalyticsOverviewDto, ChannelAccountDto, TodayPicksDto } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, STAGE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { ChannelConnectModal } from '../components/ChannelConnectModal';
import { PageHeader } from '../components/PageHeader';
import { TrendChart } from '../components/TrendChart';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap, outlierTier } from '../lib/api';

type MetricKey = 'followers' | 'reads' | 'plays' | 'new_followers';

const METRIC_OPTIONS: Array<{ value: MetricKey; label: string }> = [
  { value: 'new_followers', label: '每日新增' },
  { value: 'followers', label: '总粉丝' },
  { value: 'reads', label: '阅读' },
  { value: 'plays', label: '播放' },
];

function formatNumber(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

export function HomeOverviewPage(): ReactNode {
  const { setPage, openShortCopy, visibleProjects, catalog, navigateToBreakdown } = useApp();
  const toast = useToast();
  const [overview, setOverview] = useState<AnalyticsOverviewDto | null>(null);
  const [metric, setMetric] = useState<MetricKey>('new_followers');
  const [rangeDays, setRangeDays] = useState(7);
  const [loading, setLoading] = useState(true);
  const [connectPlatform, setConnectPlatform] = useState<string | null>(null);
  const [editingChannel, setEditingChannel] = useState<ChannelAccountDto | null>(null);
  const [portalStatus, setPortalStatus] = useState<Record<string, boolean>>({});
  const [picks, setPicks] = useState<TodayPicksDto | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await unwrap(window.mediadesk.analytics.overview(metric, rangeDays));
      setOverview(result);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [metric, rangeDays, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadPicks = useCallback(async (): Promise<void> => {
    try {
      setPicks(await unwrap(window.mediadesk.topics.todayPicks()));
    } catch {
      setPicks(null);
    }
  }, []);

  useEffect(() => {
    void loadPicks();
  }, [loadPicks]);

  const importAndBreakdown = async (title: string, text: string, url?: string): Promise<void> => {
    try {
      const ref = await unwrap(
        window.mediadesk.radar.importText({ title, text, ...(url ? { url } : {}) }),
      );
      navigateToBreakdown(ref.id);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const importToLibrary = async (title: string, text: string, url?: string): Promise<void> => {
    try {
      await unwrap(window.mediadesk.radar.importText({ title, text, ...(url ? { url } : {}) }));
      toast.notify('已加入选题素材库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const assignToTodayPool = async (referenceId: string): Promise<void> => {
    try {
      const collections = await unwrap(window.mediadesk.topics.collections());
      const existing = collections.find((c) => c.name === '今日选题池');
      const collectionId = existing
        ? existing.id
        : (await unwrap(window.mediadesk.topics.createCollection({ name: '今日选题池' }))).id;
      await unwrap(window.mediadesk.topics.assign(referenceId, collectionId));
      toast.notify('已加入「今日选题池」。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  useEffect(() => {
    const refreshPortal = async (): Promise<void> => {
      try {
        setPortalStatus(await unwrap(window.mediadesk.portal.sessionStatus()));
      } catch {
        setPortalStatus({});
      }
    };
    void refreshPortal();
    return window.mediadesk.portal.onSessionChanged(() => {
      void refreshPortal();
    });
  }, []);

  const platforms = Object.entries(CHANNEL_PLATFORM_LABELS).map(([id, label]) => ({
    id,
    label,
  }));

  const openPortal = async (platform: string): Promise<void> => {
    try {
      await unwrap(window.mediadesk.portal.open(platform));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const channels = overview?.channels ?? [];
  const connectedPlatforms = new Set(channels.map((channel) => channel.platform));
  const anyConfigured = catalog?.providers.some((provider) => provider.configured) ?? false;

  return (
    <div
      data-testid="page-home"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="数据总览"
        subtitle="真实渠道数据、趋势与近期创作动态"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setPage('selfmedia')}>
              <Icon name="chart" size={13} />
              导入数据
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setPage('shortcopy')}>
              <Icon name="plus" size={13} />
              新建项目
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="kpi-strip">
          <div className="kpi-cell">
            <div className="k">总粉丝</div>
            <div className="v tabular-nums">
              {loading ? '…' : formatNumber(overview?.totalFollowers ?? null)}
            </div>
            <div className="d">{anyConfigured ? '模型已连接' : '模型未配置'}</div>
          </div>
          <div className="kpi-cell">
            <div className="k">渠道账号</div>
            <div className="v tabular-nums">{channels.length}</div>
            <div className="d">覆盖 {connectedPlatforms.size} 个平台</div>
          </div>
          <div className="kpi-cell">
            <div className="k">累计播放</div>
            <div className="v tabular-nums">
              {formatNumber(channels.reduce((sum, c) => sum + (c.totalPlays ?? 0), 0))}
            </div>
            <div className="d">各渠道作品播放总和</div>
          </div>
          <div className="kpi-cell">
            <div className="k">近期项目</div>
            <div className="v tabular-nums">{visibleProjects.length}</div>
            <div className="d">
              <Button variant="ghost" size="sm" onClick={() => setPage('selfmedia')}>
                管理账号数据
              </Button>
            </div>
          </div>
          <div className="kpi-cell">
            <div className="k">今日候选</div>
            <div className="v tabular-nums">
              {picks === null
                ? '…'
                : picks.hotspots.length + picks.lowFanRefs.length + picks.outlierWorks.length}
            </div>
            <div className="d">热点 + 低粉爆款 + 离群新作</div>
          </div>
        </div>
        <div>
          <section className="bento-card trend-card">
            <div className="card-head-row">
              <span className="card-title">趋势</span>
              <div className="row">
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
                <select
                  className="select"
                  style={{ width: 120, height: 28 }}
                  value={metric}
                  onChange={(event) => setMetric(event.target.value as MetricKey)}
                >
                  {METRIC_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {overview === null ? (
              <div className="trend-empty" style={{ minHeight: 110 }}>
                正在载入…
              </div>
            ) : (
              <TrendChart points={overview.series} />
            )}
          </section>
        </div>

        <section className="card" style={{ marginTop: 12 }} data-testid="today-picks">
          <div className="card-header">
            <span className="card-title">今日值得跟</span>
            <Button variant="ghost" size="sm" onClick={() => void loadPicks()}>
              刷新
            </Button>
          </div>
          <div className="card-body">
            {picks === null ? (
              <div className="text-xs muted">正在汇总今日候选…</div>
            ) : picks.hotspots.length === 0 && picks.lowFanRefs.length === 0 && picks.outlierWorks.length === 0 ? (
              <div className="text-xs muted">
                今天还没有值得跟的条目——同步热点或博主新作后，这里会出现持续热点、低粉爆款与离群作品。
              </div>
            ) : (
              <>
                {picks.hotspots.length > 0 ? (
                  <>
                    <div className="section-title">持续热点（近48小时新出现）</div>
                    {picks.hotspots.map((item) => (
                      <div key={item.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                        <span className="text-sm">
                          {item.title}
                          <span className="text-xs muted">
                            {' '}
                            · {item.sourceName} · 出现 {item.appearCount} 次
                          </span>
                        </span>
                        <span className="row">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void importToLibrary(item.title, item.summary || item.title, item.url)}
                          >
                            加入选题库
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void importAndBreakdown(item.title, item.summary || item.title, item.url)}
                          >
                            去拆解
                          </Button>
                        </span>
                      </div>
                    ))}
                  </>
                ) : null}
                {picks.lowFanRefs.length > 0 ? (
                  <>
                    <div className="section-title" style={{ marginTop: 10 }}>低粉爆款素材</div>
                    {picks.lowFanRefs.map((ref) => (
                      <div key={ref.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                        <span className="text-sm">
                          {ref.title}
                          {ref.lowFanScore !== null ? (
                            <span className="badge is-accent" style={{ marginLeft: 6 }}>
                              低粉分 {Math.round(ref.lowFanScore)}
                            </span>
                          ) : null}
                          <span className="text-xs muted"> · 播放 {formatNumber(ref.views)} · 粉 {formatNumber(ref.fans)}</span>
                        </span>
                        <span className="row">
                          <Button variant="ghost" size="sm" onClick={() => void assignToTodayPool(ref.id)}>
                            加入今日池
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => navigateToBreakdown(ref.id)}>
                            去拆解
                          </Button>
                        </span>
                      </div>
                    ))}
                  </>
                ) : null}
                {picks.outlierWorks.length > 0 ? (
                  <>
                    <div className="section-title" style={{ marginTop: 10 }}>博主新爆款（≥1.5× 基线）</div>
                    {picks.outlierWorks.map((work) => {
                      const tier = outlierTier(work.outlierScore);
                      return (
                        <div key={work.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                          <span className="text-sm">
                            {work.title}
                            {tier !== null ? (
                              <span className={`badge${tier.accent ? ' is-accent' : ''}`} style={{ marginLeft: 6 }}>
                                {tier.label}
                              </span>
                            ) : null}
                            <span className="text-xs muted">
                              {' '}
                              · {work.creatorName} · 播放 {formatNumber(work.views)}
                            </span>
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              void importAndBreakdown(work.title, work.title, work.url ?? undefined)
                            }
                          >
                            导入拆解
                          </Button>
                        </div>
                      );
                    })}
                  </>
                ) : null}
              </>
            )}
          </div>
        </section>

        <div className="section-title-row">
          <span className="section-title">7 渠道矩阵</span>
          <span className="text-xs muted">
            打开官方创作者后台仅在本机独立窗口进行，登录与发布由你手动完成
          </span>
        </div>
        <div className="platform-matrix">
          {platforms.map((platform) => {
            const platformChannels = channels.filter((channel) => channel.platform === platform.id);
            const firstChannel = platformChannels[0];
            const followers = platformChannels
              .map((channel) => channel.latest?.followers ?? channel.followers)
              .filter((value): value is number => value !== null);
            const hasPortalSession = portalStatus[platform.id] === true;
            const statusLabel =
              firstChannel === undefined
                ? hasPortalSession
                  ? '后台已登录 · 待建档'
                  : '未添加'
                : firstChannel.authMode === 'oauth'
                  ? 'OAuth 已授权'
                  : firstChannel.authMode === 'official_api'
                    ? '官方已连接'
                    : firstChannel.authMode === 'public_profile'
                      ? '主页已同步'
                      : `${hasPortalSession ? '已绑定 · 后台在线' : '已绑定'}`;
            const badgeClass =
              firstChannel !== undefined ? ' is-success' : hasPortalSession ? ' is-warning' : '';
            return (
              <div
                key={platform.id}
                className="platform-card"
                data-testid={`platform-card-${platform.id}`}
              >
                <div className="platform-card-head">
                  <span className="platform-name">{platform.label}</span>
                  <span className={`badge${badgeClass}`}>{statusLabel}</span>
                </div>
                {firstChannel?.avatarUrl === null ||
                firstChannel?.avatarUrl === undefined ? null : (
                  <img
                    src={firstChannel.avatarUrl}
                    alt=""
                    style={{ width: 28, height: 28, borderRadius: 14, objectFit: 'cover' }}
                  />
                )}
                {firstChannel === undefined ? null : (
                  <div className="text-xs muted">{firstChannel.handleName}</div>
                )}
                <div className="platform-stat tabular-nums">
                  {followers.length === 0
                    ? '—'
                    : followers.reduce((sum, value) => sum + value, 0).toLocaleString('zh-CN')}
                  <span className="platform-stat-unit"> 粉丝</span>
                </div>
                <div className="platform-card-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid={`platform-connect-${platform.id}`}
                    onClick={() => {
                      setEditingChannel(firstChannel ?? null);
                      setConnectPlatform(platform.id);
                    }}
                  >
                    {firstChannel !== undefined ? '管理' : hasPortalSession ? '完成绑定' : '去添加'}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void openPortal(platform.id)}>
                    官方后台 ↗
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="bento-bottom">
          <section className="bento-card">
            <div className="card-head-row">
              <span className="card-title">近期创作</span>
              <Button variant="ghost" size="sm" onClick={() => setPage('shortcopy')}>
                全部项目
              </Button>
            </div>
            {visibleProjects.length === 0 ? (
              <EmptyState
                icon="pen"
                title="还没有创作项目"
                description="新建项目即可开始写稿，数据与模型配置均为可选。"
                action={
                  <Button variant="primary" size="sm" onClick={() => setPage('shortcopy')}>
                    新建项目
                  </Button>
                }
              />
            ) : (
              <div className="activity-list">
                {visibleProjects.slice(0, 5).map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    className="activity-row"
                    onClick={() => openShortCopy(project.id)}
                  >
                    <span className="activity-main">
                      <span className="activity-title">{project.title}</span>
                      <span className="activity-meta">
                        {STAGE_LABELS[project.stage]} · {project.charCount} 字 · 更新{' '}
                        {formatDateTime(project.updatedAt)}
                      </span>
                    </span>
                    <Icon name="chevron-right" size={14} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="bento-card">
            <div className="card-head-row">
              <span className="card-title">发布动态</span>
              <Button variant="ghost" size="sm" onClick={() => setPage('publish')}>
                发布与复盘
              </Button>
            </div>
            {(overview?.recentPublishes.length ?? 0) === 0 ? (
              <EmptyState
                icon="share"
                title="还没有发布记录"
                description="生成多平台导出包并标记发布后，这里会显示真实动态。"
              />
            ) : (
              <div className="activity-list">
                {overview?.recentPublishes.map((publish) => (
                  <div key={publish.id} className="activity-row is-static">
                    <span className="activity-main">
                      <span className="activity-title">{publish.title}</span>
                      <span className="activity-meta">
                        {publish.platform} · {publish.status} · 更新{' '}
                        {formatDateTime(publish.updatedAt)}
                      </span>
                    </span>
                    <span className={`badge${publish.status === 'published' ? ' is-success' : ''}`}>
                      {publish.status === 'published' ? '已发布' : '已导出'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {connectPlatform === null ? null : (
        <ChannelConnectModal
          key={`${connectPlatform}-${editingChannel?.id ?? 'new'}`}
          platform={connectPlatform}
          existing={editingChannel}
          onClose={() => {
            setConnectPlatform(null);
            setEditingChannel(null);
          }}
          onSaved={() => {
            void load();
          }}
        />
      )}
    </div>
  );
}
