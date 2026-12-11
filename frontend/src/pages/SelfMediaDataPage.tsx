import { CollectionDialog } from '../components/CollectionDialog';
import { WorksDetailModal } from '../components/WorksDetailModal';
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

function todayString(): string {
  const date = new Date();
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
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

export function SelfMediaDataPage(): ReactNode {
  const { accounts } = useApp();
  const toast = useToast();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [collect, setCollect] = useState<{ id: string; name: string } | null>(null);
  const [worksTarget, setWorksTarget] = useState<{ id: string; name: string } | null>(null);
  const [channels, setChannels] = useState<
    Array<ChannelAccountDto & { latest?: ChannelSnapshotDto | null }>
  >([]);
  const [platforms, setPlatforms] = useState<ChannelPlatformDto[]>([]);
  const [overview, setOverview] = useState<AnalyticsOverviewDto | null>(null);
  const [filterPlatform, setFilterPlatform] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<ChannelSnapshotDto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const [draft, setDraft] = useState<ChannelDraft | null>(null);
  const [snapshotDraft, setSnapshotDraft] = useState<SnapshotDraft | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChannelAccountDto | null>(null);
  const [diagnosis, setDiagnosis] = useState<ChannelDiagnosisDto | null>(null);
  const [scanPlatform,setScanPlatform]=useState<string|null>(null);
  const [editingChannel, setEditingChannel] = useState<ChannelAccountDto | null>(null);

  const load = useCallback(async () => {
    try {
      const [channelList, platformList, overviewResult] = await Promise.all([
        unwrap(window.mediadesk.analytics.listChannels()),
        unwrap(window.mediadesk.analytics.platforms()),
        unwrap(window.mediadesk.analytics.overview('new_followers', 7)),
      ]);
      setChannels(
        channelList.map((channel) => ({
          ...channel,
          latest: overviewResult.channels.find((item) => item.id === channel.id)?.latest ?? null,
        })),
      );
      setPlatforms(platformList);
      setOverview(overviewResult);
      setSelectedId((current) => {
        if (current !== null && channelList.some((channel) => channel.id === current)) {
          return current;
        }
        return channelList[0]?.id ?? null;
      });
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (selectedId === null) {
      setSnapshots([]);
      return;
    }
    void (async () => {
      try {
        const list = await unwrap(window.mediadesk.analytics.listSnapshots(selectedId));
        setSnapshots(list);
      } catch {
        setSnapshots([]);
      }
    })();
  }, [selectedId]);

  const filtered =
    filterPlatform === 'all'
      ? channels
      : channels.filter((channel) => channel.platform === filterPlatform);
  const selected = channels.find((channel) => channel.id === selectedId) ?? null;
  const selectedSnapshots = [...snapshots].reverse();
  const trendPoints = selectedSnapshots.map((snapshot) => ({
    date: snapshot.statDate,
    value: snapshot.followers,
  }));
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

  const saveSnapshot = async (): Promise<void> => {
    if (snapshotDraft === null) {
      return;
    }
    setBusy('snapshot');
    try {
      await unwrap(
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
      await load();
      if (selectedId !== null) {
        setSnapshots(await unwrap(window.mediadesk.analytics.listSnapshots(selectedId)));
      }
      toast.notify('今日数据已记录。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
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
      await unwrap(window.mediadesk.analytics.syncOfficial(channel.id));
      setSelectedId(channel.id);
      await load();
      setSnapshots(await unwrap(window.mediadesk.analytics.listSnapshots(channel.id)));
      toast.notify('官方数据已同步。', 'success');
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
        disabled={channels.length === 0}
        onClick={() => {
          const first = channels[0];
          setSnapshotDraft({
            channelAccountId: first?.id ?? selected?.id ?? '',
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
      {worksTarget && (
        <WorksDetailModal
          channelId={worksTarget.id}
          channelName={worksTarget.name}
          onClose={() => setWorksTarget(null)}
        />
      )}
      <PageHeader
        title="账号数据"
        subtitle="7 渠道 KPI、CSV/Excel 导入、官方同步与 AI 诊断"
        actions={headerActions}
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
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
              onClick={() => setFilterPlatform('all')}
            >
              全部
            </button>
            {platforms.map((platform) => (
              <button
                key={platform.id}
                type="button"
                className={`chip${filterPlatform === platform.id ? ' is-on' : ''}`}
                onClick={() => setFilterPlatform(platform.id)}
              >
                {platform.label}
                {channels.filter((channel) => channel.platform === platform.id).length > 0
                  ? ` · ${channels.filter((channel) => channel.platform === platform.id).length}`
                  : ''}
              </button>
            ))}
          </div>
        </div>

        {channels.length === 0 ? (
          <EmptyState
            icon="chart"
            title="还没有渠道账号数据"
            description="添加渠道账号后，可导入 CSV/Excel、快录数据，或在公众号/YouTube 上同步官方数据。所有缺失指标显示 —，不会伪造 0。"
            action={
              <Button variant="primary" onClick={() => setDraft({ ...EMPTY_DRAFT })}>
                添加第一个渠道
              </Button>
            }
          />
        ) : (
          <div className="channel-grid">
            {filtered.map((channel) => (
              <div
                key={channel.id}
                className={`channel-card${channel.id === selectedId ? ' is-selected' : ''}`}
                onClick={() => setSelectedId(channel.id)}
              >
                <div className="channel-head">
                  <span className="platform-name">
                    {CHANNEL_PLATFORM_LABELS[channel.platform] ?? channel.platform}
                  </span>
                  {channel.platform === 'wechat' ||
                  channel.platform === 'youtube' ||
                  channel.platform === 'bilibili' ||
                  channel.platform === 'x' ||
                  channel.platform === 'douyin' ? (
                    <button
                      type="button"
                      className="chip"
                      disabled={busy === `sync-${channel.id}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void syncOfficial(channel);
                      }}
                    >
                      {busy === `sync-${channel.id}` ? '同步中…' : '同步官方'}
                    </button>
                  ) : null}
                </div>
                <div className="channel-name">{channel.handleName}</div>
                {(channel.platform === 'channels' ||
                  channel.platform === 'douyin' ||
                  channel.platform === 'xiaohongshu' ||
                  channel.platform === 'bilibili' ||
                  channel.platform === 'youtube' ||
                  channel.platform === 'x') && (
                  <>
                    <button
                      className="chip"
                      onClick={() => setCollect({ id: channel.id, name: channel.handleName })}
                    >
                      采集作品
                    </button>
                    <button
                      className="chip"
                      onClick={() => setWorksTarget({ id: channel.id, name: channel.handleName })}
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
                  </>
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
                  {channel.lastSyncedAt === null
                    ? '尚未同步官方数据'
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
          <section className="bento-card" style={{ marginTop: 18 }}>
            <div className="card-head-row">
              <span className="card-title">
                {selected.handleName} · 粉丝趋势（{selectedSnapshots.length} 条快照）
              </span>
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
                快录这一天
              </Button>
            </div>
            <TrendChart points={trendPoints} />
            {selected.diagnosis === null ? null : (
              <div className="diagnosis-inline">
                <div className="text-sm">{(selected.diagnosis as ChannelDiagnosisDto).summary}</div>
              </div>
            )}
          </section>
        )}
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
                value={draft.platform}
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
                value={draft.handleName}
                onChange={(event) => setDraft({ ...draft, handleName: event.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label className="field-label">关联写作人设（可选）</label>
            <select
              className="select"
              data-testid="channel-account-link"
              value={draft.accountId}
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
              value={draft.platformUid}
              onChange={(event) => setDraft({ ...draft, platformUid: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label">主页链接（可选）</label>
            <input
              className="input"
              value={draft.profileUrl}
              onChange={(event) => setDraft({ ...draft, profileUrl: event.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label">当前粉丝（可选，未知请留空）</label>
            <input
              className="input"
              inputMode="numeric"
              value={draft.followers}
              onChange={(event) => setDraft({ ...draft, followers: event.target.value })}
            />
          </div>
        </Modal>
      ) : null}

      {snapshotDraft !== null ? (
        <Modal
          title="快录今日数据"
          onClose={() => setSnapshotDraft(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setSnapshotDraft(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                data-testid="snap-save"
                disabled={busy === 'snapshot'}
                onClick={() => void saveSnapshot()}
              >
                保存快照
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">渠道账号</label>
            <select
              className="select"
              value={snapshotDraft.channelAccountId}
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
              value={snapshotDraft.statDate}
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
                <label className="field-label">{label}（未知留空 → —）</label>
                <input
                  className="input"
                  data-testid={`snap-${field}`}
                  inputMode="numeric"
                  value={snapshotDraft[field]}
                  onChange={(event) =>
                    setSnapshotDraft({ ...snapshotDraft, [field]: event.target.value })
                  }
                />
              </div>
            ))}
          </div>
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
