import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalyticsOverviewDto,
  ChannelAccountDto,
  ResearchOverviewDto,
  TodayPicksDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, STAGE_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { ChannelConnectModal } from '../components/ChannelConnectModal';
import { PageHeader } from '../components/PageHeader';
import { TrendChart } from '../components/TrendChart';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import { TodayPicksPanel } from '../components/TodayPicksPanel';
import { WorkflowRail } from '../components/WorkflowRail';
import { StatTile } from '../components/ui/StatTile';
import { ResearchPanels } from '../features/overview/ResearchPanels';
import { DuplicatePanel } from '../features/overview/DuplicatePanel';
import '../styles/dashboard.css';
import '../styles/dashboard-kit.css';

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
  const {
    setPage,
    openShortCopy,
    visibleProjects,
    setNewProjectOpen,
    setActiveProjectId,
    projects,
  } = useApp();
  const toast = useToast();
  const [overview, setOverview] = useState<AnalyticsOverviewDto | null>(null);
  const [metric, setMetric] = useState<MetricKey>('new_followers');
  const [rangeDays, setRangeDays] = useState(7);
  const [loading, setLoading] = useState(true);
  const [connectPlatform, setConnectPlatform] = useState<string | null>(null);
  const [editingChannel, setEditingChannel] = useState<ChannelAccountDto | null>(null);
  const [portalStatus, setPortalStatus] = useState<Record<string, boolean> | null>({});
  const portalSeq = useRef(0);
  const [overviewError, setOverviewError] = useState(false);
  const [picksError, setPicksError] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const overviewSeq = useRef(0);
  const picksSeq = useRef(0);
  const [picks, setPicks] = useState<TodayPicksDto | null>(null);

  const load = useCallback(async () => {
    const request = ++overviewSeq.current;
    setLoading(true);
    setOverviewError(false);
    try {
      const result = await unwrap(window.mediadesk.analytics.overview(metric, rangeDays));
      if (request === overviewSeq.current) setOverview(result);
    } catch (error) {
      if (request !== overviewSeq.current) return;
      setOverviewError(true);
      setOverview(null);
      toast.notify(errorMessage(error), 'error');
    } finally {
      if (request === overviewSeq.current) setLoading(false);
    }
  }, [metric, rangeDays, toast]);

  useEffect(() => {
    void load();
    return () => {
      overviewSeq.current++;
    };
  }, [load]);

  const loadPicks = useCallback(async (): Promise<void> => {
    const request = ++picksSeq.current;
    setRefreshing(true);
    setPicksError(false);
    try {
      const result = await unwrap(window.mediadesk.topics.todayPicks());
      if (request === picksSeq.current) setPicks(result);
    } catch {
      if (request === picksSeq.current) {
        setPicks(null);
        setPicksError(true);
      }
    } finally {
      if (request === picksSeq.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadPicks();
    return () => {
      picksSeq.current++;
    };
  }, [loadPicks]);

  const [research, setResearch] = useState<ResearchOverviewDto | null>(null);
  const [researchError, setResearchError] = useState(false);
  const [researchLoading, setResearchLoading] = useState(true);
  const researchSeq = useRef(0);

  const loadResearch = useCallback(async () => {
    const request = ++researchSeq.current;
    setResearchLoading(true);
    setResearchError(false);
    try {
      const result = await unwrap(window.mediadesk.analytics.researchOverview());
      if (request === researchSeq.current) setResearch(result);
    } catch {
      if (request === researchSeq.current) {
        setResearchError(true);
        setResearch(null);
      }
    } finally {
      if (request === researchSeq.current) setResearchLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadResearch();
    return () => {
      researchSeq.current++;
    };
  }, [loadResearch]);

  const refreshPortal = useCallback(async () => {
    const request = ++portalSeq.current;
    try {
      const status = await unwrap(window.mediadesk.portal.sessionStatus());
      if (request === portalSeq.current) setPortalStatus(status);
    } catch {
      if (request === portalSeq.current) setPortalStatus(null);
    }
  }, []);
  useEffect(() => {
    void refreshPortal();
    const off = window.mediadesk.portal.onSessionChanged(() => {
      void refreshPortal();
    });
    return () => {
      portalSeq.current++;
      off();
    };
  }, [refreshPortal]);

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
  const plays = channels
    .map((c) => c.totalPlays)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const candidateCount =
    picks === null
      ? null
      : picks.hotspots.length + picks.lowFanRefs.length + picks.outlierWorks.length;
  const createProject = (): void => {
    setNewProjectOpen(true);
    setPage('workspace');
  };
  const validDays =
    overview?.series.filter((point) => point.value !== null && Number.isFinite(point.value)) ?? [];
  const last = validDays.at(-1);
  const date = new Date().toLocaleDateString('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });
  const rc = research?.counts;
  const tileValue = (value: number | undefined): string =>
    value === undefined ? (researchLoading ? '…' : '—') : formatNumber(value);
  const focusCandidates = (): void => {
    const target = document.getElementById('overview-candidates');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  };

  return (
    <div data-testid="page-home" className="overview-page">
      <PageHeader
        title="数据总览"
        subtitle={date}
        actions={
          <>
            <Button variant="secondary" onClick={() => setPage('discover')}>
              <Icon name="chart" size={16} />
              导入数据
            </Button>
            <Button variant="primary" data-testid="home-new-project" onClick={createProject}>
              <Icon name="plus" size={17} />
              新建项目
            </Button>
          </>
        }
      />
      <div className="page-canvas overview-canvas">
        <div className="overview-content">
          <div className="overview-jump">
            <button onClick={() => setPage('sources')}><Icon name="pulse"/>数据抓取</button>
            <button onClick={() => setPage('tasks')}><Icon name="tasks"/>采集任务</button>
            <button onClick={() => setPage('selfmedia')}><Icon name="chart"/>账号面板</button>
            <button onClick={() => setPage('creators')}><Icon name="users"/>对标管理</button>
            <button onClick={() => setPage('news')}><Icon name="radar"/>榜单趋势</button>
          </div>
          <details className="data-steps"><summary>查看研究步骤</summary><WorkflowRail /></details>
          <div className="stat-grid" aria-label="研究关键指标">
            <StatTile
              label="对标账号"
              icon="users"
              tone="accent"
              value={tileValue(rc?.creators)}
              hint="对标账号与分类"
              onClick={() => setPage('creators')}
            />
            <StatTile
              label="采集作品"
              icon="film"
              value={tileValue(rc?.creatorWorks)}
              hint={rc ? `自有渠道 ${formatNumber(rc.channelWorks)} 条` : '作品发现'}
              onClick={() => setPage('discover')}
            />
            <StatTile
              label="参考素材"
              icon="folder"
              value={tileValue(rc?.references)}
              hint={rc ? `已拆解 ${formatNumber(rc.analyzed)} 条` : '素材池'}
              onClick={() => setPage('discover')}
            />
            <StatTile
              label="已拆解"
              icon="spark"
              tone="ok"
              value={tileValue(rc?.analyzed)}
              hint="轻拆与深拆"
              onClick={() => setPage('breakdown')}
            />
            <StatTile
              label="待拆解"
              icon="clock"
              tone={rc && rc.pending > 0 ? 'warn' : 'default'}
              value={tileValue(rc?.pending)}
              hint="等待 AI 拆解"
              onClick={() => setPage('discover')}
            />
            <StatTile
              label="今日候选"
              icon="radar"
              tone="accent"
              value={picks === null && !picksError ? '…' : formatNumber(candidateCount)}
              hint="查看候选内容"
              onClick={focusCandidates}
            />
          </div>
          <div className="overview-analysis">
            <section className="bento-card trend-card">
              <div className="card-head-row">
                <h2 className="card-title">增长趋势</h2>
                <div className="row">
                  <div className="view-toggle" role="group" aria-label="统计区间">
                    {[7, 14, 30].map((days) => (
                      <button
                        type="button"
                        key={days}
                        aria-pressed={rangeDays === days}
                        className={rangeDays === days ? 'is-active' : ''}
                        onClick={() => setRangeDays(days)}
                      >
                        {days} 天
                      </button>
                    ))}
                  </div>
                  <select
                    className="select"
                    aria-label="趋势指标"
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
              {overviewError ? (
                <div className="overview-placeholder" role="alert">
                  未能读取趋势数据
                  <Button size="sm" onClick={() => void load()}>
                    重新载入
                  </Button>
                </div>
              ) : loading || overview === null ? (
                <div className="overview-placeholder" role="status">
                  正在载入…
                </div>
              ) : last ? (
                <>
                  <div className="trend-summary" role="status">
                    {last.date} · {METRIC_OPTIONS.find((opt) => opt.value === metric)?.label}{' '}
                    <strong>{formatNumber(last.value)}</strong> · {validDays.length}/{rangeDays}{' '}
                    天有记录
                  </div>
                  <TrendChart points={overview.series} height={168} />
                </>
              ) : (
                <div className="overview-placeholder">
                  <svg viewBox="0 0 110 60" width="108" height="59" aria-hidden="true" fill="none">
                    <path d="M4 45H105" stroke="var(--il-43)" strokeDasharray="3 4" />
                    <g transform="translate(32,2) rotate(-10,22,26)">
                      <rect x="-8" y="4" width="43" height="46" rx="7" fill="var(--il-44)" />
                      <rect
                        x="2"
                        width="44"
                        height="52"
                        rx="7"
                        fill="white"
                        stroke="var(--il-45)"
                        strokeWidth="1.5"
                      />
                      <path
                        d="M12 12h17M12 20h24M12 28h20M12 36h12"
                        stroke="var(--il-46)"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </g>
                    <circle cx="76" cy="39" r="13" fill="var(--il-47)" stroke="var(--il-48)" />
                    <path
                      d="M76 45V33m-5 5 5-5 5 5"
                      stroke="var(--il-49)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <strong>这个时段还没有数据</strong>
                  <span>导入 CSV、Excel 或手动记录后，即可查看趋势。</span>
                </div>
              )}
            </section>

            <TodayPicksPanel
              picks={picks}
              error={picksError}
              refreshing={refreshing}
              refresh={() => void loadPicks()}
              onLink={(key, link) =>
                setPicks((old) => (old ? { ...old, links: { ...old.links, [key]: link } } : old))
              }
            />
          </div>
          <ResearchPanels
            data={research}
            loading={researchLoading}
            error={researchError}
            onRetry={() => void loadResearch()}
          />
          <DuplicatePanel />
          <div className="overview-channels-head">
            <h2 className="card-title">渠道矩阵</h2>
            <span>
              {platforms.length} 个平台 · 总粉丝{' '}
              {overviewError ? '读取失败' : formatNumber(overview?.totalFollowers ?? null)} · 累计播放{' '}
              {plays.length ? formatNumber(plays.reduce((a, b) => a + b, 0)) : '—'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => setPage('selfmedia')}>
              管理账号数据 <Icon name="arrow-right" />
            </Button>
          </div>
          {portalStatus === null ? (
            <div role="status" className="overview-unavailable">
              暂时无法确认官方后台登录状态。
              <Button variant="ghost" size="sm" onClick={() => void refreshPortal()}>
                重查登录状态
              </Button>
            </div>
          ) : null}
          {overview === null ? (
            <p className="overview-unavailable">
              {overviewError ? '账号状态读取失败，请在上方重新载入后再管理账号。' : '正在读取账号…'}
            </p>
          ) : (
            <div className="platform-matrix">
              {platforms.map((platform) => {
                const platformChannels = channels.filter(
                  (channel) => channel.platform === platform.id,
                );
                const firstChannel = platformChannels[0];
                const followers = platformChannels
                  .map((channel) => channel.latest?.followers ?? channel.followers)
                  .filter((value): value is number => value !== null);
                const hasPortalSession = portalStatus?.[platform.id] === true;
                const expired =
                  firstChannel?.authMode === 'oauth' &&
                  firstChannel.oauthExpiresAt != null &&
                  Date.parse(firstChannel.oauthExpiresAt) < Date.now();
                const statusLabel =
                  firstChannel === undefined
                    ? hasPortalSession ? '本机有记录 · 待建档' : '未添加'
                    : platformChannels.length > 1
                      ? `${platformChannels.length} 个档案`
                      : expired
                        ? '授权已过期'
                        : firstChannel.platform === 'wechat' && firstChannel.authMode !== 'official_api'
                          ? '未连接 · 已建档'
                          : firstChannel.lastSyncedAt
                            ? '有同步记录'
                            : '已建档 · 未验证';
                const badgeClass = expired || (hasPortalSession && !firstChannel) ? ' is-warning' : '';
                return (
                  <div
                    key={platform.id}
                    className="platform-card"
                    data-platform={platform.id}
                    data-testid={`platform-card-${platform.id}`}
                  >
                    <div className="platform-card-head">
                      <span className="platform-name">
                        <span className="platform-mark" aria-hidden="true">
                          {platform.label === 'YouTube' ? '▶' : platform.label.slice(0, 1)}
                        </span>
                        {platform.label}
                      </span>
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
                        aria-label={platform.label + (firstChannel ? '管理账号' : '去添加账号')}
                        data-testid={`platform-connect-${platform.id}`}
                        onClick={() => {
                          setEditingChannel(firstChannel ?? null);
                          setConnectPlatform(platform.id);
                        }}
                      >
                        {firstChannel ? '管理' : '去添加'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={'打开' + platform.label + '官方后台'}
                        onClick={() => void openPortal(platform.id)}
                      >
                        官方后台 ↗
                      </Button>
                    </div>
                  </div>
                );
              })}
              <button type="button" className="platform-more" onClick={() => setPage('selfmedia')}>
                <Icon name="chart" size={23} />
                <span>查看账号表现</span>
                <Icon name="arrow-right" size={17} />
              </button>
            </div>
          )}
          <div className="overview-note">档案与历史同步不代表当前在线。请在平台官方窗口核对登录账号。</div>

          <div className="bento-bottom">
            <section className="bento-card">
              <div className="card-head-row">
                <span className="card-title">近期创作</span>
                <Button variant="ghost" size="sm" onClick={() => setPage('workspace')}>
                  全部项目
                </Button>
              </div>
              {visibleProjects.length === 0 ? (
                <EmptyState
                  icon="pen"
                  title="还没有创作项目"
                  description="新建项目即可开始写稿，数据与模型配置均为可选。"
                  action={
                    <Button variant="primary" size="sm" onClick={createProject}>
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
              {overview === null ? (
                <p className="overview-unavailable">
                  {overviewError ? '发布动态读取失败，请在上方重新载入。' : '正在读取发布动态…'}
                </p>
              ) : overview.recentPublishes.length === 0 ? (
                <EmptyState
                  icon="share"
                  title="还没有发布记录"
                  description="生成多平台导出包并标记发布后，这里会显示真实动态。"
                />
              ) : (
                <div className="activity-list">
                  {overview?.recentPublishes.map((publish) => (
                    <button
                      type="button"
                      key={publish.id}
                      className="activity-row"
                      data-testid={'recent-publish-' + publish.id}
                      onClick={() => {
                        if (!projects.some((p) => p.id === publish.projectId)) {
                          toast.notify('项目已移除或列表尚未加载，请刷新后再试。', 'error');
                          return;
                        }
                        setActiveProjectId(publish.projectId);
                        setPage('publish');
                      }}
                    >
                      <span className="activity-main">
                        <span className="activity-title">{publish.title}</span>
                        <span className="activity-meta">
                          {CHANNEL_PLATFORM_LABELS[
                            publish.platform as keyof typeof CHANNEL_PLATFORM_LABELS
                          ] ?? publish.platform}{' '}
                          · 更新 {formatDateTime(publish.updatedAt)}
                        </span>
                      </span>
                      <span
                        className={`badge${publish.status === 'published' ? ' is-success' : ''}`}
                      >
                        {publish.status === 'published'
                          ? '已发布'
                          : publish.status === 'exported'
                            ? '已导出'
                            : publish.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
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
