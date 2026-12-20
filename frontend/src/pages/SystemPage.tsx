import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { FeishuCard } from '../components/settings/FeishuCard';
import { McpCard } from '../components/settings/McpCard';
import { Icon } from '../components/Icons';
import { errorMessage, unwrap } from '../lib/api';
import type {
  ModelCatalogDto,
  SystemOverviewDto,
  SystemPlatformDto,
  SystemScheduleCollectDto,
} from '../shared/types';
import { DouyinToolsPanel } from '../features/system/DouyinToolsPanel';
import { formatDateTime } from '../shared/types';
import '../styles/dashboard-kit.css';
import '../styles/system.css';

type ActionRow = { ts: string; label: string; ok: boolean; detail?: string };

function scheduleText(collect: SystemScheduleCollectDto): string {
  if (collect.mode === 'off') return '已关闭';
  if (collect.mode === 'daily') return '每天 ' + (collect.times ?? []).join('、');
  return `每 ${collect.minutes ?? 5} 分钟`;
}

function platformView(p: SystemPlatformDto): {
  cls: string;
  icon: string;
  text: string;
  note: string;
} {
  if (p.disabled) {
    return { cls: 'is-off', icon: '–', text: '已停用', note: '停用期间暂停体检和账号数据采集' };
  }
  if (p.doctor) {
    const at = p.doctor.at ? `上次检查 ${formatDateTime(p.doctor.at)}` : '';
    if (p.doctor.loggedIn) {
      return { cls: 'is-ok', icon: '✓', text: '已登录', note: p.doctor.reason || at || '登录态正常' };
    }
    return { cls: 'is-out', icon: '✕', text: '未登录', note: p.doctor.reason || at || '未检测到登录态' };
  }
  const name = p.channels.length ? `已建档 ${p.channels.length} 个账号` : '还没有建档账号';
  return { cls: 'is-idle', icon: '?', text: '未检查', note: name };
}

export function SystemPage(): ReactNode {
  const toast = useToast();
  const [overview, setOverview] = useState<SystemOverviewDto | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalogDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actions, setActions] = useState<ActionRow[]>([]);
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [draftMode, setDraftMode] = useState<'interval' | 'daily' | 'off'>('off');
  const [draftMinutes, setDraftMinutes] = useState('5');
  const [draftTimes, setDraftTimes] = useState('09:00');
  const seq = useRef(0);

  const pushAction = useCallback((label: string, ok: boolean, detail?: string) => {
    setActions((prev) => [{ ts: new Date().toISOString(), label, ok, detail }, ...prev].slice(0, 8));
  }, []);

  const load = useCallback(async (silent = false) => {
    const token = ++seq.current;
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const [overviewResult, catalogResult] = await Promise.allSettled([
        unwrap(window.mediadesk.system.overview()),
        unwrap(window.mediadesk.settings.catalog()),
      ]);
      if (token !== seq.current) return;
      if (overviewResult.status === 'rejected') {
        throw overviewResult.reason;
      }
      setOverview(overviewResult.value);
      if (catalogResult.status === 'fulfilled') setCatalog(catalogResult.value);
    } catch (e) {
      if (token === seq.current && !silent) setError(errorMessage(e));
    } finally {
      if (token === seq.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const beginEditSchedule = (): void => {
    const collect = overview?.schedules.collect;
    if (collect) {
      setDraftMode(collect.mode);
      setDraftMinutes(String(collect.minutes ?? 5));
      setDraftTimes((collect.times ?? ['09:00']).join(', '));
    }
    setEditingSchedule(true);
  };

  const saveSchedule = async (): Promise<void> => {
    if (!overview) return;
    let collect: SystemScheduleCollectDto;
    if (draftMode === 'off') {
      collect = { mode: 'off' };
    } else if (draftMode === 'daily') {
      collect = {
        mode: 'daily',
        times: draftTimes
          .split(/[,，、\s]+/)
          .map((v) => v.trim())
          .filter(Boolean),
      };
    } else {
      collect = { mode: 'interval', minutes: Number(draftMinutes) || 0 };
    }
    setBusy('schedule');
    try {
      const saved = await unwrap(window.mediadesk.system.saveSchedules({ collect }));
      setOverview({ ...overview, schedules: saved });
      setEditingSchedule(false);
      pushAction('保存自动调度', true, scheduleText(saved.collect));
      toast.notify('自动调度已保存：' + scheduleText(saved.collect), 'success');
    } catch (e) {
      pushAction('保存自动调度', false, errorMessage(e));
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const doctorOne = async (p: SystemPlatformDto): Promise<void> => {
    if (busy) return;
    setBusy('doctor-' + p.id);
    try {
      const result = await unwrap(window.mediadesk.system.doctor({ platform: p.id }));
      const doctor = Array.isArray(result) ? result[0] : result;
      await load(true);
      pushAction(`检查 ${p.name}`, !!doctor?.loggedIn, doctor?.reason || (doctor?.loggedIn ? '已登录' : '未登录'));
    } catch (e) {
      pushAction(`检查 ${p.name}`, false, errorMessage(e));
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const doctorAll = async (): Promise<void> => {
    if (busy) return;
    setBusy('doctor-all');
    try {
      const result = await unwrap(window.mediadesk.system.doctor({}));
      const list = Array.isArray(result) ? result : [result];
      const okCount = list.filter((item) => item?.loggedIn).length;
      await load(true);
      pushAction('全部检查', true, `${okCount}/${list.length} 个平台已登录`);
    } catch (e) {
      pushAction('全部检查', false, errorMessage(e));
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const openPortal = async (p: SystemPlatformDto): Promise<void> => {
    if (busy) return;
    setBusy('open-' + p.id);
    try {
      await unwrap(window.mediadesk.portal.open(p.id));
      pushAction((p.doctor?.loggedIn ? '打开后台 · ' : '去登录 · ') + p.name, true);
    } catch (e) {
      pushAction('打开登录页 · ' + p.name, false, errorMessage(e));
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const openAllPortals = async (): Promise<void> => {
    if (busy || !overview) return;
    setBusy('open-all');
    let opened = 0;
    let failed = 0;
    for (const p of overview.platforms) {
      if (p.disabled) continue;
      try {
        await unwrap(window.mediadesk.portal.open(p.id));
        opened += 1;
      } catch {
        failed += 1;
      }
    }
    pushAction('打开全部登录页', failed === 0, `${opened} 个已打开${failed ? `，${failed} 个失败` : ''}`);
    setBusy(null);
  };

  const togglePlatform = async (p: SystemPlatformDto): Promise<void> => {
    if (busy) return;
    setBusy('toggle-' + p.id);
    try {
      await unwrap(window.mediadesk.system.setPlatform({ platform: p.id, disabled: !p.disabled }));
      await load(true);
      pushAction((p.disabled ? '启用 ' : '停用 ') + p.name, true);
    } catch (e) {
      pushAction((p.disabled ? '启用 ' : '停用 ') + p.name, false, errorMessage(e));
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const service = overview?.service;
  const platforms = overview?.platforms ?? [];
  const active = platforms.filter((p) => !p.disabled);
  const checked = active.filter((p) => p.doctor);
  const loggedIn = checked.filter((p) => p.doctor?.loggedIn);
  const channelsCount = platforms.reduce((sum, p) => sum + p.channels.length, 0);
  const selectedModel = catalog?.defaults?.chat;
  const modelConfigured =
    catalog?.providers.some(
      (provider) =>
        !provider.hidden &&
        provider.configured &&
        (selectedModel ? provider.id === selectedModel.provider : provider.authType === 'api_key' || provider.authType === 'oauth'),
    ) ?? false;
  const modelProvider = selectedModel
    ? catalog?.providers.find((provider) => provider.id === selectedModel.provider)?.name ?? selectedModel.provider
    : '';
  const modelDetail = selectedModel
    ? `${modelProvider} / ${selectedModel.id}`
    : modelConfigured
      ? '已配置供应商，尚未指定默认模型'
      : '尚未配置模型供应商';
  let loginValue = '未检查';
  let loginTone = ' is-warn';
  let loginDetail = `已建档 ${channelsCount} 个渠道`;
  if (checked.length > 0) {
    if (loggedIn.length === checked.length) {
      loginValue = '正常';
      loginTone = ' is-ok';
      loginDetail = `${loggedIn.length}/${checked.length} 个平台已登录`;
    } else {
      loginValue = `${checked.length - loggedIn.length} 家待登录`;
      loginTone = ' is-warn';
      loginDetail = `${loggedIn.length}/${checked.length} 个平台已登录`;
    }
  }

  return (
    <div data-testid="page-system" className="system-page">
      <PageHeader
        title="系统"
        subtitle="MediaDesk 的运行情况与账号设置。"
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            刷新
          </Button>
        }
      />
      <div className="page-canvas system-canvas">
        {error ? (
          <div className="workflow-note is-warning" role="alert">
            {error}
            <Button size="sm" onClick={() => void load()}>
              重试
            </Button>
          </div>
        ) : loading && !overview ? (
          <div className="workflow-note" role="status">
            正在读取运行情况…
          </div>
        ) : overview && service ? (
          <div className="system-content">
            <div className="sys-tiles">
              <section className="sys-tile">
                <div className="sys-tile-title">本地服务</div>
                <strong className="sys-tile-value">运行中</strong>
                <span className="sys-tile-detail">v{service.version} · 本机回环</span>
              </section>
              <section className="sys-tile">
                <div className="sys-tile-title">工作区</div>
                <strong className={'sys-tile-value' + (service.sqliteReadable ? '' : ' is-warn')}>
                  {service.sqliteReadable ? '可读' : '读不到'}
                </strong>
                <span className="sys-tile-detail" title={service.workspaceRoot}>
                  {service.workspaceRoot}
                </span>
              </section>
              <section className="sys-tile">
                <div className="sys-tile-title">模型服务</div>
                <strong className={'sys-tile-value' + (modelConfigured ? '' : ' is-warn')}>
                  {modelConfigured ? '已配置' : '未配置'}
                </strong>
                <span className="sys-tile-detail" title={modelDetail}>
                  {modelDetail}
                </span>
              </section>
              <section className="sys-tile">
                <div className="sys-tile-title">平台登录</div>
                <strong className={'sys-tile-value' + loginTone}>{loginValue}</strong>
                <span className="sys-tile-detail">{loginDetail}</span>
              </section>
            </div>

            <div className="sys-sec-head">
              <h2>平台</h2>
              <span>登录、体检和常用操作；扫码要人在这台电脑前</span>
            </div>
            <section className="sys-panel">
              <div className="sys-toolbar">
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="system-doctor-all"
                  disabled={busy !== null}
                  onClick={() => void doctorAll()}
                >
                  {busy === 'doctor-all' ? '检查中…' : '全部检查'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void openAllPortals()}
                >
                  打开全部登录页
                </Button>
              </div>
              <div className="pl-list">
                {platforms.map((p) => {
                  const view = platformView(p);
                  const stateBusy = busy === 'doctor-' + p.id || busy === 'open-' + p.id || busy === 'toggle-' + p.id;
                  return (
                    <div
                      key={p.id}
                      className={'pl-row' + (p.disabled ? ' is-off' : '')}
                      data-platform={p.id}
                      data-testid={'sys-platform-' + p.id}
                    >
                      <span className="platform-mark" aria-hidden="true">
                        {p.name.slice(0, 1)}
                      </span>
                      <span className="pl-name">
                        {p.name}
                        <small className="pl-sub" title={view.note}>
                          {view.note}
                        </small>
                      </span>
                      <span className={'st-chip ' + view.cls}>
                        <i aria-hidden="true">{view.icon}</i>
                        {view.text}
                      </span>
                      <div className="pl-actions">
                        {!p.disabled && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              data-testid={'sys-check-' + p.id}
                              disabled={busy !== null}
                              onClick={() => void doctorOne(p)}
                            >
                              {busy === 'doctor-' + p.id ? '检查中…' : '检查'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy !== null}
                              onClick={() => void openPortal(p)}
                            >
                              {p.doctor?.loggedIn ? '打开后台' : '去登录'}
                            </Button>
                          </>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          data-testid={'sys-toggle-' + p.id}
                          disabled={busy !== null}
                          onClick={() => void togglePlatform(p)}
                        >
                          {stateBusy ? '…' : p.disabled ? '启用' : '停用'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <DouyinToolsPanel onAction={pushAction} />


            <div className="sys-sec-head">
              <h2>自动调度</h2>
              <span>上海时间 · 到期自动采集检查（作品 / 粉丝 / 近 3 天指标）</span>
            </div>
            <section className="sys-panel">
              {editingSchedule ? (
                <div className="sys-sched-form">
                  <label className="sys-field">
                    <span>模式</span>
                    <select
                      className="select"
                      data-testid="system-sched-mode"
                      value={draftMode}
                      onChange={(e) => setDraftMode(e.target.value as 'interval' | 'daily' | 'off')}
                    >
                      <option value="interval">间隔（分钟）</option>
                      <option value="daily">每日时间</option>
                      <option value="off">关闭</option>
                    </select>
                  </label>
                  {draftMode === 'interval' && (
                    <label className="sys-field">
                      <span>间隔分钟（1–1440）</span>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={1440}
                        data-testid="system-sched-minutes"
                        value={draftMinutes}
                        onChange={(e) => setDraftMinutes(e.target.value)}
                      />
                    </label>
                  )}
                  {draftMode === 'daily' && (
                    <label className="sys-field sys-field-wide">
                      <span>每日时间（HH:MM，逗号分隔，最多 4 个）</span>
                      <input
                        className="input"
                        data-testid="system-sched-times"
                        value={draftTimes}
                        onChange={(e) => setDraftTimes(e.target.value)}
                        placeholder="09:00, 18:30"
                      />
                    </label>
                  )}
                  <div className="sys-toolbar">
                    <Button variant="primary" size="sm" disabled={busy === 'schedule'} onClick={() => void saveSchedule()}>
                      {busy === 'schedule' ? '保存中…' : '保存时间'}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy === 'schedule'} onClick={() => setEditingSchedule(false)}>
                      取消
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="sys-sched-summary">
                  <dl className="sys-kv">
                    <div>
                      <dt>到期采集检查</dt>
                      <dd data-testid="system-sched-text">{scheduleText(overview.schedules.collect)}</dd>
                    </div>
                  </dl>
                  <Button size="sm" variant="secondary" onClick={beginEditSchedule}>
                    修改时间
                  </Button>
                </div>
              )}
            </section>

            <div className="sys-sec-head">
              <h2>集成</h2>
            </div>
            <div className="sys-2col">
              <FeishuCard />
              <McpCard />
            </div>

            <div className="sys-2col sys-bottom">
              <section className="sys-panel">
                <h3>自动任务</h3>
                <dl className="sys-kv">
                  <div>
                    <dt>到期采集检查</dt>
                    <dd>{scheduleText(overview.schedules.collect)}；到期的渠道自动采集作品、粉丝与近 3 天指标</dd>
                  </div>
                  <div>
                    <dt>任务队列</dt>
                    <dd>采集 / 同步任务按检查点执行，失败按错误分类退避重试</dd>
                  </div>
                  <div>
                    <dt>平台体检</dt>
                    <dd>手动触发：点「全部检查」或平台行的「检查」</dd>
                  </div>
                </dl>
              </section>
              <section className="sys-panel">
                <h3>操作记录</h3>
                {actions.length === 0 ? (
                  <div className="sys-empty">本次进入后还没有操作记录。</div>
                ) : (
                  <div className="sys-feed">
                    {actions.map((action, index) => (
                      <div className="sys-feed-row" key={action.ts + index}>
                        <span className="sys-feed-time">{formatDateTime(action.ts).split(' ').slice(-1)[0]}</span>
                        <span className="sys-feed-text">
                          {action.label}
                          {action.detail ? <small> · {action.detail}</small> : null}
                        </span>
                        <span className={'badge' + (action.ok ? ' is-success' : ' is-danger')}>
                          {action.ok ? '完成' : '出错'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <div className="sys-sec-head">
              <h2>最近动态</h2>
            </div>
            <section className="sys-panel">
              {overview.activity.length === 0 ? (
                <div className="sys-empty">暂无动态；采集 / 同步任务结束后会出现在这里。</div>
              ) : (
                <div className="sys-feed">
                  {overview.activity.map((item, index) => (
                    <div className="sys-feed-row" key={item.ts + index}>
                      <span className="sys-feed-time">{formatDateTime(item.ts)}</span>
                      <span className="sys-feed-text">
                        <Icon name="clock" size={12} /> {item.text}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
