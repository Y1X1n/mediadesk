import { AccountScope } from '../editorial/CreatorScope';
import { PickEvidence } from '../../features/editorial/ResearchBar';
import { useEffect, useState } from 'react';
import { useDesk } from '../editorial/shared';
import { TrendChart } from '../../components/TrendChart';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { errorMessage, unwrap } from '../../lib/api';
import type {
  AnalyticsOverviewDto,
  ChannelAccountDto,
  ChannelDiagnosisDto,
  ChannelPlatformDto,
  ChannelSnapshotDto,
  ChannelWorkDto,
} from '../../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../../shared/types';
import type { PageKey } from '../../state/AppContext';
import type { ChannelDraft, SnapshotDraft } from '../../pages/SelfMediaDataPage';

interface AccountMetricsDashboardModel {
  channelQuery: string;
  searchChannels: (query:string) => void;
  saved: string;
  setSaved: React.Dispatch<React.SetStateAction<string>>;
  loadError: string;
  channels: (ChannelAccountDto & { latest?: ChannelSnapshotDto | null | undefined; })[];
  loading: boolean;
  load: () => Promise<void>;
  formatNumber: (value: number | null) => string;
  overview: AnalyticsOverviewDto | null;
  newFollowerValues: number[];
  filterPlatform: string;
  setFilterPlatform: React.Dispatch<React.SetStateAction<string>>;
  platforms: ChannelPlatformDto[];
  filtered: (ChannelAccountDto & { latest?: ChannelSnapshotDto | null | undefined; })[];
  setDraft: React.Dispatch<React.SetStateAction<ChannelDraft | null>>;
  EMPTY_DRAFT: ChannelDraft;
  visibleId: string;
  setSelectedId: React.Dispatch<React.SetStateAction<string | null>>;
  busy: string | null;
  setEditingChannel: React.Dispatch<React.SetStateAction<ChannelAccountDto | null>>;
  syncOfficial: (channel: ChannelAccountDto) => Promise<void>;
  activeChannel: React.RefObject<HTMLButtonElement | null>;
  setCollect: React.Dispatch<React.SetStateAction<{ id: string; name: string; } | null>>;
  rangeDays: number;
  setWorksChannel: (channel: { id: string; name: string; } | null) => void;
  setPage: (page: PageKey) => void;
  syncAll: (channel: ChannelAccountDto) => Promise<void>;
  diagnose: (channel: ChannelAccountDto) => Promise<void>;
  platformDoctor: (channel: ChannelAccountDto) => Promise<void>;
  openPortal: (platform: string) => Promise<void>;
  setDeleteTarget: React.Dispatch<React.SetStateAction<ChannelAccountDto | null>>;
  selected: ChannelAccountDto & { latest?: ChannelSnapshotDto | null | undefined; };
  visibleCount: number;
  setRangeDays: React.Dispatch<React.SetStateAction<number>>;
  setSnapshotDraft: React.Dispatch<React.SetStateAction<SnapshotDraft | null>>;
  todayString: (offset?: number) => string;
  snapshotsBusy: boolean;
  snapshotsError: string;
  setSnapshotRevision: React.Dispatch<React.SetStateAction<number>>;
  trendPoints: { date: string; value: number | null; }[];
}

export function AccountMetricsDashboard({ model }: { model: AccountMetricsDashboardModel }) {
  const { saved, setSaved, loadError, channels, loading, load, formatNumber, overview, newFollowerValues, filterPlatform, setFilterPlatform, platforms, filtered, setDraft, EMPTY_DRAFT, visibleId, setSelectedId, busy, setEditingChannel, syncOfficial, activeChannel, setCollect, rangeDays, setWorksChannel, setPage, syncAll, diagnose, platformDoctor, openPortal, setDeleteTarget, selected, visibleCount, setRangeDays, setSnapshotDraft, todayString, snapshotsBusy, snapshotsError, setSnapshotRevision, trendPoints } = model;
  const { t } = useDesk();
  const { channelQuery, searchChannels } = model;
  const selectedChannelId = selected?.id ?? '';
  const [works, setWorks] = useState<ChannelWorkDto[]>([]);
  const [worksLoading, setWorksLoading] = useState(false);
  const [worksError, setWorksError] = useState('');
  useEffect(() => {
    if (!selectedChannelId) {
      setWorks([]);
      return;
    }
    let alive = true;
    setWorks([]);
    setWorksLoading(true);
    setWorksError('');
    unwrap(window.mediadesk.analytics.listWorks({ channelId: selectedChannelId, limit: 12 }))
      .then((rows) => {
        if (alive) setWorks(rows ?? []);
      })
      .catch((e) => {
        if (alive) {
          setWorks([]);
          setWorksError(errorMessage(e));
        }
      })
      .finally(() => {
        if (alive) setWorksLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedChannelId,selected?.worksCount,selected?.lastSyncedAt]);
  return (
    <div className="page-canvas channel-dashboard">
        {saved && <div className="workflow-note" role="status" data-testid="snapshot-receipt">
          {saved}
          <Button variant="ghost" size="sm" onClick={() => setSaved('')}>知道了</Button>
        </div>}
        {loadError && <div className="workflow-note is-warning" role="alert" data-testid="metrics-refresh-error">
          {channels.length ? '汇总刷新失败，卡片仍为上次读取的数据。' : '账号数据暂未载入。'}{loadError}
          <Button size="sm" disabled={loading} onClick={() => void load()}>{loading ? '刷新中…' : '重试刷新'}</Button>
        </div>}
        {channels.length === 0 && (loading || loadError) ? (
          loading ? <p role="status">正在读取账号数据…</p> : null
        ) : <>
        <div className="kpi-grid data-ribbon">
          <div className="kpi-card">
            <span className="kpi-label">总粉丝</span>
            <span className="kpi-value tabular-nums">
              {formatNumber(overview?.totalFollowers ?? null)}
            </span>
            <span className="kpi-hint">各渠道最新非空粉丝之和</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">渠道账号</span>
            <span className="kpi-value tabular-nums">{channels.length}</span>
            <span className="kpi-hint">
              覆盖 {new Set(channels.map((c) => c.platform)).size} 个平台
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">近 7 日新增粉丝</span>
            <span className="kpi-value tabular-nums">
              {newFollowerValues.length === 0
                ? '—'
                : newFollowerValues.reduce((sum, value) => sum + value, 0).toLocaleString('zh-CN')}
            </span>
            <span className="kpi-hint">近一周记录合计</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">已发布记录</span>
            <span className="kpi-value tabular-nums">{overview?.recentPublishes.length ?? '—'}</span>
            <span className="kpi-hint">最近动态</span>
          </div>
        </div>

        <div className="section-title-row channel-controls">
          <input type="search" className="input" aria-label="搜索渠道账号" placeholder="搜索渠道账号" value={channelQuery}
            onChange={event => searchChannels(event.target.value)}/>
          <span className="channel-count">{filtered.length} 个账号</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`chip${filterPlatform === 'all' ? ' is-on' : ''}`}
              aria-pressed={filterPlatform === 'all'} onClick={() => setFilterPlatform('all')}
            >
              全部
            </button>
            {platforms.map((platform) => (
              <button
                key={platform.id}
                type="button"
                className={`chip${filterPlatform === platform.id ? ' is-on' : ''}`}
                aria-pressed={filterPlatform === platform.id} onClick={() => setFilterPlatform(platform.id)}
              >
                {platform.label}
                {channels.filter((channel) => channel.platform === platform.id).length > 0
                  ? ` · ${channels.filter((channel) => channel.platform === platform.id).length}`
                  : ''}
              </button>
            ))}
          </div>
        </div>

        <div className="account-trend-layout" data-single={filtered.length === 1}>
        {channelQuery.trim() && !filtered.length ? (
          <EmptyState icon="search" title="没有匹配的渠道账号" description="请调整平台或搜索内容。"
            action={<Button onClick={() => searchChannels('')}>清空搜索</Button>}/>
        ) : channels.length === 0 ? (
          <EmptyState
            icon="chart"
            title="还没有渠道账号数据"
            description="添加渠道后，可以导入作品、补录数据，查看粉丝趋势和作品表现。"
            action={
              <Button variant="primary" onClick={() => setDraft({ ...EMPTY_DRAFT })}>
                添加第一个渠道
              </Button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState icon="chart" title="当前平台还没添加渠道" description="返回全部账号，或添加该平台的第一个渠道。"
            action={<div className="row">
              <Button variant="secondary" onClick={() => setFilterPlatform('all')}>查看全部渠道</Button>
              <Button variant="primary" onClick={() => setDraft({...EMPTY_DRAFT, platform: filterPlatform})}>添加渠道</Button>
            </div>} />
        ) : (
          <div className="channel-grid">
            {filtered.map((channel) => (
              <div
                key={channel.id}
                className={`channel-card${channel.id === visibleId ? ' is-selected' : ''}`}
                onClick={() => setSelectedId(channel.id)}
              >
                <div className="channel-head">
                  <span className="platform-name">
                    {CHANNEL_PLATFORM_LABELS[channel.platform] ?? channel.platform}
                  </span>
                  {channel.platform === 'wechat' ||
                  channel.platform === 'youtube' ||
                  channel.platform === 'bilibili' ? (
                    <button
                      type="button"
                      className="chip"
                      disabled={busy === `sync-${channel.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (channel.platform === 'wechat' && (channel.authMode !== 'official_api' || !channel.platformUid?.startsWith('wxapp:'))) {
                          setEditingChannel(channel);
                        } else {
                          void syncOfficial(channel);
                        }
                      }}
                    >
                      {busy === `sync-${channel.id}` ? '同步中…'
                        : channel.platform === 'wechat' && (channel.authMode !== 'official_api' || !channel.platformUid?.startsWith('wxapp:'))
                          ? '验证连接' : channel.platform === 'bilibili' ? '同步公开资料' : '同步官方'}
                    </button>
                  ) : null}
                </div>
                <button type="button" className="channel-name"
                  ref={channel.id === visibleId ? activeChannel : undefined}
                  aria-pressed={channel.id === visibleId}
                  title="查看粉丝趋势"
                  onClick={() => setSelectedId(channel.id)}>{channel.handleName}</button>
                {(channel.platform === 'channels' ||
                  channel.platform === 'douyin' ||
                  channel.platform === 'xiaohongshu' ||
                  channel.platform === 'bilibili' ||
                  channel.platform === 'youtube' ||
                  channel.platform === 'x') && (
                  <div className="work-tools">
                    {channel.authMode === 'douyin_open' ? (
                      <span className="text-sm">抖音开放平台</span>
                    ) : (
                      <button
                        className="chip"
                        onClick={() => setCollect({ id: channel.id, name: channel.handleName })}
                      >
                        采集作品
                      </button>
                    )}
                    <button
                      className="chip"
                      onClick={() => {
                        const target = { id: channel.id, name: channel.handleName, platformFilter: filterPlatform, rangeDays };
                        setWorksChannel(target);
                        setPage('works');
                      }}
                    >
                      作品明细
                    </button>
                    {channel.authMode !== 'douyin_open' && <button
                      className="chip"
                      disabled={busy === `syncall-${channel.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void syncAll(channel);
                      }}
                    >
                      {busy === `syncall-${channel.id}` ? '同步中…' : '全量同步'}
                    </button>}
                  </div>
                )}
                <div className="channel-stats">
                  <div>
                    <span className="channel-stat-label">粉丝</span>
                    <span className="channel-stat-value tabular-nums">
                      {formatNumber(channel.latest?.followers ?? channel.followers)}
                    </span>
                  </div>
                  <div>
                    <span className="channel-stat-label">阅读</span>
                    <span className="channel-stat-value tabular-nums">
                      {formatNumber(channel.latest?.reads ?? channel.totalReads)}
                    </span>
                  </div>
                  <div>
                    <span className="channel-stat-label">播放</span>
                    <span className="channel-stat-value tabular-nums">
                      {formatNumber(channel.latest?.plays ?? channel.totalPlays)}
                    </span>
                  </div>
                </div>
                <div className="channel-meta">
                  {channel.platform === 'wechat' && channel.authMode !== 'official_api'
                    ? '本机档案 · 未连接官方同步'
                    : channel.lastSyncedAt === null
                    ? '本机档案 · 尚未同步'
                    : `上次同步 ${formatDateTime(channel.lastSyncedAt)}`}
                  {' · 已采集 '}{channel.worksCount ?? 0}{' 条作品'}
                  {channel.authMode === 'douyin_open' && (
                    <p>在业务资料中选中此账号，通过情报中心的同步研究读取最近 30 条作品。</p>
                  )}
                </div>
                <div className="channel-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy === `diagnose-${channel.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void diagnose(channel);
                    }}
                  >
                    {busy === `diagnose-${channel.id}` ? '诊断中…' : 'AI 诊断'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy === `doctor-${channel.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void platformDoctor(channel);
                    }}
                  >
                    {busy === `doctor-${channel.id}` ? '体检中…' : '平台体检'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      void openPortal(channel.platform);
                    }}
                  >
                    官方后台 ↗
                  </Button>
                  {channel.authMode !== 'douyin_open' && <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEditingChannel(channel);
                    }}
                  >
                    编辑
                  </Button>}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      setDeleteTarget(channel);
                    }}
                  >
                    删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {selected === null ? null : (
          <section className="bento-card channel-inspector">
            <div className="channel-identity">
              <span className="channel-monogram">{selected.handleName.slice(0,1)}</span>
              <div><h2>{selected.handleName}</h2>
                <span>{CHANNEL_PLATFORM_LABELS[selected.platform] || selected.platform} · {
                  t?.profile.accounts.includes('channel:'+selected.id) && t.profile.platforms.includes(selected.platform)
                  ? '参与当前赛道研究' : '未加入当前研究范围'}</span>
              </div>
              <Button size="sm" onClick={() => setPage('sources')}>数据抓取</Button>
            </div>
            <AccountScope identity={'channel:'+selected.id} creator={{name:selected.handleName,platform:selected.platform}} disabled={!!busy}/>
            <div className="card-head-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title">
                粉丝趋势（{visibleCount} 条快照）
              </span>
              <select className="select" style={{ width: 'auto' }} aria-label="粉丝趋势时间范围"
                value={rangeDays} onChange={(event) => setRangeDays(Number(event.target.value))}>
                {[7, 14, 30].map((days) => <option key={days} value={days}>近 {days} 天</option>)}
                <option value={0}>最近 30 条记录</option>
              </select>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSnapshotDraft({
                    channelAccountId: selected.id,
                    statDate: todayString(),
                    followers: '',
                    newFollowers: '',
                    reads: '',
                    plays: '',
                  });
                }}
              >
                补录数据
              </Button>
            </div>
            {snapshotsBusy ? <p role="status">正在读取趋势…</p>
              : snapshotsError ? <div className="workflow-note is-warning">{snapshotsError}
                <Button size="sm" onClick={() => setSnapshotRevision((v) => v + 1)}>重试</Button></div>
              : <TrendChart points={trendPoints} height={208} />}
            {selected.diagnosis === null ? null : (
              <div className="diagnosis-inline">
                <div className="text-sm">{(selected.diagnosis as ChannelDiagnosisDto).summary}</div>
              </div>
            )}
            <div className="works-preview" data-testid="channel-works-preview">
              <div className="card-head-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                <span className="card-title">已采集作品（{selected.worksCount ?? works.length} 条）</span>
                <Button
                  size="sm"
                  variant="secondary"
                  data-testid="channel-works-open"
                  onClick={() => {
                    const target = { id: selected.id, name: selected.handleName, platformFilter: filterPlatform, rangeDays };
                    setWorksChannel(target);
                    setPage('works');
                  }}
                >
                  查看全部作品 →
                </Button>
              </div>
              {worksLoading ? <p role="status">正在读取作品…</p>
                : worksError ? <div className="workflow-note is-warning">{worksError}</div>
                : works.length === 0
                ? <p className="text-sm">{selected.authMode === 'douyin_open'
                  ? '暂无作品，请在情报中心同步已授权的抖音账号。'
                  : '还没有采集到作品。登录后点账号卡上的「全量同步」或「采集作品」。'}</p>
                : (
                  <ul className="works-preview-list">
                    {works.map((work) => {
                      const cover = typeof work.extra?.coverUrl === 'string' ? work.extra.coverUrl : '';
                      return (
                        <li key={work.id}>
                          <span className="works-preview-cover">
                            {cover ? (
                              <img
                                src={cover}
                                alt=""
                                loading="lazy"
                                onError={(event) => {
                                  event.currentTarget.style.display = 'none';
                                }}
                              />
                            ) : null}
                          </span>
                          <span className="works-preview-main"><PickEvidence id={"channel:"+work.id} />
                            <span className="works-preview-title" title={work.title}>{work.title}</span>
                            <span className="works-preview-meta">
                              {(work.publishedAt ?? '').slice(0, 10) || '—'}
                              {' · 播放 '}{formatNumber(work.views)}
                              {' · 赞 '}{formatNumber(work.likes)}
                              {' · 评 '}{formatNumber(work.comments)}
                              {' · 藏 '}{formatNumber(work.collects)}
                              {' · 采集于 '}{formatDateTime(work.collectedAt)}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
            </div>
          </section>
        )}
        </div>
        </>}
      </div>
  );
}
