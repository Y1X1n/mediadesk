import '../styles/workflows.css';
import { CollectionDialog } from '../components/CollectionDialog';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AnalyticsOverviewDto,
  ChannelAccountDto,
  ChannelDiagnosisDto,
  ChannelPlatformDto,
  ChannelSnapshotDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { TrendChart } from '../components/TrendChart';
import { useToast } from '../components/ui/Toast';
import { ChannelConnectModal } from '../components/ChannelConnectModal';
import { errorMessage, unwrap } from '../lib/api';

interface ChannelDraft {
  platform: string;
  handleName: string;
  platformUid: string;
  profileUrl: string;
  followers: string;
  accountId: string;
}

const EMPTY_DRAFT: ChannelDraft = {
  platform: 'douyin',
  handleName: '',
  platformUid: '',
  profileUrl: '',
  followers: '',
  accountId: '',
};

interface SnapshotDraft {
  channelAccountId: string;
  statDate: string;
  followers: string;
  newFollowers: string;
  reads: string;
  plays: string;
}

interface AccountView {
  id: string;
  platformFilter?: string;
  rangeDays?: number;
}

function todayString(offset = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatNumber(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

function parseOptional(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  return /^\d+$/.test(trimmed) && Number.isSafeInteger(parsed) ? parsed : null;
}

export function SelfMediaDataPage(): ReactNode {
  const { accounts, setPage, worksChannel, setWorksChannel } = useApp();
  const [returnView] = useState<AccountView | null>(worksChannel);
  const restoreFocus = useRef(returnView?.id);
  const activeChannel = useRef<HTMLButtonElement>(null);
  const loadSequence = useRef(0);
  const savePending = useRef(false);
  const [snapshotSaving, setSnapshotSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState('');
  const toast = useToast();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [collect, setCollect] = useState<{ id: string; name: string } | null>(null);
  const [channels, setChannels] = useState<
    Array<ChannelAccountDto & { latest?: ChannelSnapshotDto | null }>
  >([]);
  const [platforms, setPlatforms] = useState<ChannelPlatformDto[]>([]);
  const [overview, setOverview] = useState<AnalyticsOverviewDto | null>(null);
  const [filterPlatform, setFilterPlatform] = useState(returnView?.platformFilter ?? 'all');
  const [rangeDays, setRangeDays] = useState(returnView?.rangeDays ?? 30);
  const [selectedId, setSelectedId] = useState<string | null>(returnView?.id ?? null);
  const [snapshotsBusy, setSnapshotsBusy] = useState(false);
  const [snapshotsError, setSnapshotsError] = useState('');
  const [snapshotRevision, setSnapshotRevision] = useState(0);
  const [snapshots, setSnapshots] = useState<ChannelSnapshotDto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const [draft, setDraft] = useState<ChannelDraft | null>(null);
  const [snapshotDraft, setSnapshotDraft] = useState<SnapshotDraft | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChannelAccountDto | null>(null);
  const [diagnosis, setDiagnosis] = useState<ChannelDiagnosisDto | null>(null);
  const [scanPlatform,setScanPlatform]=useState<string|null>(null);
  const [editingChannel, setEditingChannel] = useState<ChannelAccountDto | null>(null);

  const load = useCallback(async () => {
    const seq = ++loadSequence.current;
    setLoading(true);
    try {
      const [channelList, platformList, overviewResult] = await Promise.all([
        unwrap(window.mediadesk.analytics.listChannels()),
        unwrap(window.mediadesk.analytics.platforms()),
        unwrap(window.mediadesk.analytics.overview('new_followers', 7)),
      ]);
      if (seq !== loadSequence.current) return;
      // The overview carries the last known value of each metric, not a
      // fabricated single-day snapshot built out of several dates.
      const byId = new Map(overviewResult.channels.map((c) => [c.id, c]));
      setChannels(channelList.map((channel) => byId.get(channel.id) ?? channel));
      setLoadError('');
      setPlatforms(platformList);
      setOverview(overviewResult);
      setSelectedId((current) => {
        if (current !== null && channelList.some((channel) => channel.id === current)) {
          return current;
        }
        return channelList[0]?.id ?? null;
      });
    } catch (error) {
      if (seq === loadSequence.current) setLoadError(errorMessage(error));
    } finally {
      if (seq === loadSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (returnView) setWorksChannel(null);
    void load();
    return () => { ++loadSequence.current; };
  }, [load, returnView, setWorksChannel]);

  const filtered = filterPlatform === 'all' ? channels : channels.filter((c) => c.platform === filterPlatform);
  const selected = filtered.find((c) => c.id === selectedId) ?? filtered[0] ?? null;
  const visibleId = selected?.id;
  useEffect(() => {
    if (!restoreFocus.current || loading || !visibleId) return;
    restoreFocus.current = undefined;
    activeChannel.current?.focus({ preventScroll: true });
    activeChannel.current?.scrollIntoView({ block: 'nearest' });
  }, [visibleId, loading]);
  useEffect(() => {
    let current = true;
    setSnapshots([]);
    setSnapshotsError('');
    setSnapshotsBusy(Boolean(visibleId));
    if (visibleId) {
      void unwrap(window.mediadesk.analytics.listSnapshots(visibleId))
        .then((next) => { if (current) setSnapshots(next); })
        .catch((error) => { if (current) setSnapshotsError(errorMessage(error)); })
        .finally(() => { if (current) setSnapshotsBusy(false); });
    }
    return () => { current = false; };
  }, [visibleId, snapshotRevision]);

  const selectedSnapshots = snapshots.filter((sn) => sn.channelAccountId === visibleId).reverse();
  const dates = Array.from({ length: rangeDays }, (_, i) => todayString(i - rangeDays + 1));
  const daily = new Map(selectedSnapshots.map((sn) => [sn.statDate, sn]));
  const trendPoints = rangeDays
    ? dates.map((date) => ({ date, value: daily.get(date)?.followers ?? null }))
    : selectedSnapshots.map((sn) => ({ date: sn.statDate, value: sn.followers }));
  const visibleCount = rangeDays ? dates.filter((date) => daily.has(date)).length : selectedSnapshots.length;
  const newFollowersSeries = overview?.series ?? [];
  const newFollowerValues = newFollowersSeries
    .map((point) => point.value)
    .filter((value): value is number => value !== null);

  const saveChannel = async (): Promise<void> => {
    if (draft === null) {
      return;
    }
    if (draft.handleName.trim().length === 0) {
      toast.notify('请填写账号名称。', 'error');
      return;
    }
    if (draft.followers.trim() && parseOptional(draft.followers) === null) {
      toast.notify('当前粉丝请输入非负整数，未知可留空。', 'error');
      return;
    }
    setBusy('channel');
    try {
      const account = await unwrap(
        window.mediadesk.analytics.upsertChannel({
          platform: draft.platform,
          handleName: draft.handleName,
          ...(draft.platformUid.trim().length === 0 ? {} : { platformUid: draft.platformUid }),
          ...(draft.profileUrl.trim().length === 0 ? {} : { profileUrl: draft.profileUrl }),
          ...(draft.followers.trim().length === 0
            ? {}
            : { followers: parseOptional(draft.followers) }),
          ...(draft.accountId.length === 0 ? {} : { accountId: draft.accountId }),
        }),
      );
      setDraft(null);
      setSelectedId(account.id);
      await load();
      toast.notify('渠道账号已保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const closeSnapshot = (): void => {
    if (!savePending.current) setSnapshotDraft(null);
  };

  const saveSnapshot = async (): Promise<void> => {
    if (!snapshotDraft || savePending.current) return;
    const values = [snapshotDraft.followers, snapshotDraft.newFollowers, snapshotDraft.reads, snapshotDraft.plays];
    if (!snapshotDraft.channelAccountId || !snapshotDraft.statDate || !values.some((n) => n.trim())) {
      toast.notify('请选择渠道和日期，并填写至少一个指标。', 'error');
      return;
    }
    const date = snapshotDraft.statDate;
    const day = new Date(date + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.getTime()) ||
        day.toISOString().slice(0, 10) !== date || date < '0001-01-01' || date > todayString()) {
      toast.notify('请输入有效日期（YYYY-MM-DD），不能晚于今天。', 'error');
      return;
    }
    if (values.some((n) => n.trim() && parseOptional(n) === null)) {
      toast.notify('指标请输入非负整数，不清楚的项目请留空。', 'error');
      return;
    }
    savePending.current = true;
    setSnapshotSaving(true);
    try {
      const receipt = await unwrap(
        window.mediadesk.analytics.recordSnapshot({
          channelAccountId: snapshotDraft.channelAccountId,
          statDate: snapshotDraft.statDate,
          ...(snapshotDraft.followers.trim().length === 0
            ? {}
            : { followers: parseOptional(snapshotDraft.followers) }),
          ...(snapshotDraft.newFollowers.trim().length === 0
            ? {}
            : { newFollowers: parseOptional(snapshotDraft.newFollowers) }),
          ...(snapshotDraft.reads.trim().length === 0
            ? {}
            : { reads: parseOptional(snapshotDraft.reads) }),
          ...(snapshotDraft.plays.trim().length === 0
            ? {}
            : { plays: parseOptional(snapshotDraft.plays) }),
        }),
      );
      setSnapshotDraft(null);
      if (!filtered.some((item) => item.id === receipt.channelAccountId)) setFilterPlatform('all');
      setSelectedId(receipt.channelAccountId);
      setSnapshotRevision((v) => v + 1);
      const name = channels.find((c) => c.id === receipt.channelAccountId)?.handleName;
      setSaved(`${name ?? '渠道'} · ${receipt.statDate} 快照已保存。`);
      // Commit and readback are distinct. A slow refresh must never steal
      // another selection or send a second write when the user retries.
      void load();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      savePending.current = false;
      setSnapshotSaving(false);
    }
  };

  const onImportFileChosen = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    if (/\.xlsx$/i.test(file.name)) {
      toast.notify('当前仅支持 CSV 导入，请将 Excel 另存为 .csv 后再导入。', 'error');
      return;
    }
    setBusy('import');
    try {
      const text = await file.text();
      const result = await unwrap(
        window.mediadesk.analytics.importFileContent({ name: file.name, text }),
      );
      await load();
      toast.notify(
        `导入完成：${result.snapshots} 条快照，新建 ${result.createdChannels} 个渠道，失败 ${result.failed.length} 行。`,
        result.failed.length > 0 ? 'info' : 'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const platformDoctor = async (channel: ChannelAccountDto): Promise<void> => {
    setBusy(`doctor-${channel.id}`);
    try {
      const result = await unwrap(
        window.mediadesk.analytics.platformDoctor({
          platform: channel.platform,
          channelId: channel.id,
        }),
      );
      toast.notify(
        `平台体检 · ${result.platform}：${result.state}${result.reason ? ` — ${result.reason}` : ''}`,
        result.state === 'ok' ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const syncAll = async (channel: ChannelAccountDto): Promise<void> => {
    setBusy(`syncall-${channel.id}`);
    try {
      const result = await unwrap(window.mediadesk.analytics.syncAll({ channelId: channel.id }));
      await load();
      toast.notify(
        `全量同步完成：${result.handleName} 共 ${result.worksCount} 条作品${result.followers === null ? '' : `，粉丝 ${result.followers}` }。`,
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const syncOfficial = async (channel: ChannelAccountDto): Promise<void> => {
    setBusy(`sync-${channel.id}`);
    try {
      const result = await unwrap(window.mediadesk.analytics.syncOfficial(channel.id));
      setSelectedId(channel.id);
      await load();
      setSnapshotRevision((v) => v + 1);
      toast.notify(`${channel.handleName} · ${result.snapshot?.statDate ?? ''} 数据已同步。`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const diagnose = async (channel: ChannelAccountDto): Promise<void> => {
    setBusy(`diagnose-${channel.id}`);
    try {
      const result = await unwrap(window.mediadesk.analytics.diagnose(channel.id));
      setDiagnosis(result.diagnosis);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    try {
      await unwrap(window.mediadesk.analytics.deleteChannel(deleteTarget.id));
      setDeleteTarget(null);
      await load();
      toast.notify('渠道账号已删除。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const openPortal = async (platform: string): Promise<void> => {
    try {
      await unwrap(window.mediadesk.portal.open(platform));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const headerActions = (
    <>
      {(['douyin', 'channels', 'xiaohongshu', 'bilibili', 'youtube', 'x'] as const).map((platform) => (
        <Button
          key={platform}
          size="sm"
          variant="secondary"
          onClick={() => {
            const matching = channels.filter((c) => c.platform === platform);
            if (!matching.length) {
              setScanPlatform(platform);
              return;
            }
            if (matching.length === 1 && matching[0])
              setCollect({ id: matching[0].id, name: matching[0].handleName });
            else {
              setFilterPlatform(platform);
              toast.notify('请选择目标账号卡片上的「采集作品」。', 'info');
            }
          }}
        >
          {platform === 'douyin'
            ? '抖音采集'
            : platform === 'channels'
              ? '视频号采集'
              : platform === 'xiaohongshu'
                ? '小红书采集'
                : platform === 'bilibili'
                  ? 'B站采集'
                  : platform === 'youtube'
                    ? 'YouTube采集'
                    : 'X采集'}
        </Button>
      ))}
      <Button
        variant="secondary"
        size="sm"
        data-testid="selfmedia-import"
        disabled={busy === 'import'}
        onClick={() => importInputRef.current?.click()}
      >
        <Icon name="file" size={13} />
        导入 CSV
      </Button>
      <input
        ref={importInputRef}
        type="file"
        accept=".csv,.tsv,.txt,text/csv"
        hidden
        data-testid="selfmedia-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void onImportFileChosen(file);
        }}
      />
      <Button
        variant="secondary"
        size="sm"
        data-testid="selfmedia-quick-record"
        disabled={!selected || snapshotSaving}
        onClick={() => {
          setSnapshotDraft({
            channelAccountId: selected?.id ?? '',
            statDate: todayString(),
            followers: '',
            newFollowers: '',
            reads: '',
            plays: '',
          });
        }}
      >
        <Icon name="plus" size={13} />
        快录今日数据
      </Button>
      <Button
        variant="primary"
        size="sm"
        data-testid="selfmedia-add-channel"
        onClick={() => setDraft({ ...EMPTY_DRAFT })}
      >
        添加渠道
      </Button>
    </>
  );

  return (
    <div
      data-testid="page-selfmedia"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      {collect && (
        <CollectionDialog
          {...collect}
          benchmark={false}
          onClose={() => setCollect(null)}
          onSaved={() => {
            void load();
          }}
        />
      )}
      <PageHeader
        title="账号数据"
        subtitle="7 渠道 KPI、CSV 导入、官方同步与 AI 诊断"
        actions={headerActions}
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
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
        <div className="kpi-grid">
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
            <span className="kpi-hint">无记录时为 —，不补 0</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">已发布记录</span>
            <span className="kpi-value tabular-nums">{overview?.recentPublishes.length ?? 0}</span>
            <span className="kpi-hint">最近动态</span>
          </div>
        </div>

        <div className="section-title-row">
          <span className="section-title">渠道账号</span>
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
        {channels.length === 0 ? (
          <EmptyState
            icon="chart"
            title="还没有渠道账号数据"
            description="添加渠道账号后，可导入 CSV、快录数据，或在公众号/YouTube 上同步官方数据。所有缺失指标显示 —，不会伪造 0。"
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
                    <button
                      className="chip"
                      onClick={() => setCollect({ id: channel.id, name: channel.handleName })}
                    >
                      采集作品
                    </button>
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
                    <button
                      className="chip"
                      disabled={busy === `syncall-${channel.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void syncAll(channel);
                      }}
                    >
                      {busy === `syncall-${channel.id}` ? '同步中…' : '全量同步'}
                    </button>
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
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEditingChannel(channel);
                    }}
                  >
                    编辑
                  </Button>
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
          <section className="bento-card">
            <div className="card-head-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="card-title">
                {selected.handleName} · 粉丝趋势（{visibleCount} 条快照）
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
          </section>
        )}
        </div>
        </>}
      </div>

      {draft !== null ? (
        <Modal
          title="添加渠道账号"
          onClose={() => setDraft(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDraft(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                data-testid="channel-save"
                disabled={busy === 'channel'}
                onClick={() => void saveChannel()}
              >
                保存
              </Button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field">
              <label className="field-label">平台</label>
              <select
                className="select"
                aria-label="渠道平台" value={draft.platform}
                onChange={(event) => setDraft({ ...draft, platform: event.target.value })}
              >
                {platforms.map((platform) => (
                  <option key={platform.id} value={platform.id}>
                    {platform.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">账号名称</label>
              <input
                className="input"
                data-testid="channel-handle"
                aria-label="渠道账号名称" value={draft.handleName}
                onChange={(event) => setDraft({ ...draft, handleName: event.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label className="field-label">关联写作人设（可选）</label>
            <select
              className="select"
              data-testid="channel-account-link"
              aria-label="关联人设账号" value={draft.accountId}
              onChange={(event) => setDraft({ ...draft, accountId: event.target.value })}
            >
              <option value="">不关联</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
            <div className="field-hint">可关联到「账号与人设」中的账号，也可不关联。</div>
          </div>
          <div className="field">
            <label className="field-label">平台 UID / Channel ID（YouTube 同步必填）</label>
            <input
              className="input"
              aria-label="平台用户 ID" value={draft.platformUid}
              onChange={(event) => setDraft({ ...draft, platformUid: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label">主页链接（可选）</label>
            <input
              className="input"
              aria-label="账号主页地址" value={draft.profileUrl}
              onChange={(event) => setDraft({ ...draft, profileUrl: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label">当前粉丝（可选，未知请留空）</label>
            <input
              className="input"
              inputMode="numeric"
              aria-label="当前粉丝数" value={draft.followers}
              onChange={(event) => setDraft({ ...draft, followers: event.target.value })}
            />
          </div>
        </Modal>
      ) : null}

      {snapshotDraft !== null ? (
        <Modal
          title="快录今日数据"
          onClose={closeSnapshot}
          footer={
            <>
              <Button variant="ghost" disabled={snapshotSaving} onClick={closeSnapshot}>
                取消
              </Button>
              <Button
                variant="primary"
                data-testid="snap-save"
                disabled={snapshotSaving}
                onClick={() => void saveSnapshot()}
              >
                {snapshotSaving ? '正在保存…' : '保存快照'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">渠道账号</label>
            <select
              className="select"
              disabled={snapshotSaving}
              aria-label="快录目标账号" value={snapshotDraft.channelAccountId}
              onChange={(event) =>
                setSnapshotDraft({ ...snapshotDraft, channelAccountId: event.target.value })
              }
            >
              {channels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {CHANNEL_PLATFORM_LABELS[channel.platform] ?? channel.platform} ·{' '}
                  {channel.handleName}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label">日期</label>
            <input
              className="input"
              disabled={snapshotSaving} placeholder="YYYY-MM-DD"
              aria-label="数据日期" value={snapshotDraft.statDate}
              onChange={(event) =>
                setSnapshotDraft({ ...snapshotDraft, statDate: event.target.value })
              }
            />
          </div>
          <div className="metrics-grid">
            {(
              [
                ['followers', '粉丝'],
                ['newFollowers', '新增粉丝'],
                ['reads', '阅读'],
                ['plays', '播放'],
              ] as const
            ).map(([field, label]) => (
              <div key={field} className="field">
                <label className="field-label">{label}（留空不改）</label>
                <input
                  className="input"
                  data-testid={`snap-${field}`}
                  disabled={snapshotSaving} inputMode="numeric"
                  aria-label={label} value={snapshotDraft[field]}
                  onChange={(event) =>
                    setSnapshotDraft({ ...snapshotDraft, [field]: event.target.value })
                  }
                />
              </div>
            ))}
          </div>
          <div className="field-hint">同一天再次录入只更新已填指标。未记录的值显示为 —，0 表示实际为零。</div>
        </Modal>
      ) : null}

      {deleteTarget === null ? null : (
        <Modal
          title="删除渠道账号"
          onClose={() => setDeleteTarget(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void confirmDelete()}>
                确认删除
              </Button>
            </>
          }
        >
          <div className="text-sm">
            将删除「{deleteTarget.handleName}」及其全部历史快照，不影响账号人设与项目。
          </div>
        </Modal>
      )}

      {diagnosis === null ? null : (
        <Modal
          title="AI 账号诊断"
          onClose={() => setDiagnosis(null)}
          footer={
            <Button variant="secondary" onClick={() => setDiagnosis(null)}>
              关闭
            </Button>
          }
        >
          <div className="text-sm">{diagnosis.summary}</div>
          <div>
            <div className="card-title">优势</div>
            {diagnosis.strengths.map((item) => (
              <div key={item} className="text-xs">
                - {item}
              </div>
            ))}
          </div>
          <div>
            <div className="card-title">风险</div>
            {diagnosis.risks.map((item) => (
              <div key={item} className="text-xs">
                - {item}
              </div>
            ))}
          </div>
          <div>
            <div className="card-title">行动建议</div>
            {diagnosis.actions.map((item) => (
              <div key={item} className="text-xs">
                - {item}
              </div>
            ))}
          </div>
        </Modal>
      )}

      {scanPlatform && <ChannelConnectModal key={scanPlatform} platform={scanPlatform} onClose={()=>setScanPlatform(null)} onSaved={()=>void load()} />}
      {editingChannel === null ? null : (
        <ChannelConnectModal
          key={`${editingChannel.id}-${editingChannel.platform}`}
          platform={editingChannel.platform}
          existing={editingChannel}
          onClose={() => setEditingChannel(null)}
          onSaved={() => {
            void load();
          }}
        />
      )}
    </div>
  );
}
