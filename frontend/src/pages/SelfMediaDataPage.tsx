import { useDesk } from '../features/editorial/shared';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChannelConnectModal } from '../components/ChannelConnectModal';
import { CollectionDialog } from '../components/CollectionDialog';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import type {
  AnalyticsOverviewDto,
  ChannelAccountDto,
  ChannelDiagnosisDto,
  ChannelPlatformDto,
  ChannelSnapshotDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS } from '../shared/types';
import { useApp } from '../state/AppContext';
import '../styles/workflows.css';
import { AccountMetricsDashboard } from '../features/review/AccountMetricsDashboard';

export interface ChannelDraft {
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

export interface SnapshotDraft {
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
  const [channelQuery, searchChannels] = useState('');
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

  const {reload:refreshResearch} = useDesk();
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
      void refreshResearch();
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
  }, [refreshResearch]);

  useEffect(() => {
    if (returnView) setWorksChannel(null);
    void load();
    return () => { ++loadSequence.current; };
  }, [load, returnView, setWorksChannel]);

  const filtered = channels.filter(c => (filterPlatform === 'all' || c.platform === filterPlatform)
    && c.handleName.toLowerCase().includes(channelQuery.trim().toLowerCase()));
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
      <details className="radar-import-menu" data-testid="selfmedia-collect-menu">
        <summary className="btn btn-secondary btn-sm">采集作品 ▾</summary>
        <div className="radar-import-actions">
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
                const manual = matching.filter((c) => c.authMode !== 'douyin_open');
                if (!manual.length) {
                  setFilterPlatform(platform);
                  toast.notify('已绑定的开放平台账号请在情报中心同步研究。', 'info');
                  return;
                }
                if (matching.length === 1 && manual[0])
                  setCollect({ id: manual[0].id, name: manual[0].handleName });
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
        </div>
      </details>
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
        />
      )}
      <PageHeader
        title="我的账号" subtitle="账号面板 · 渠道数据、粉丝趋势与作品明细"
        actions={headerActions}
      />
      <AccountMetricsDashboard model={{ channelQuery, searchChannels, saved, setSaved, loadError, channels, loading, load, formatNumber, overview, newFollowerValues, filterPlatform, setFilterPlatform, platforms, filtered, setDraft, EMPTY_DRAFT, visibleId, setSelectedId, busy, setEditingChannel, syncOfficial, activeChannel, setCollect, rangeDays, setWorksChannel, setPage, syncAll, diagnose, platformDoctor, openPortal, setDeleteTarget, selected, visibleCount, setRangeDays, setSnapshotDraft, todayString, snapshotsBusy, snapshotsError, setSnapshotRevision, trendPoints }} />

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
