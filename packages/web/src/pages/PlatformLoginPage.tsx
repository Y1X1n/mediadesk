import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  FeishuInfoDto,
  MaitianPlatformDto,
  MaitianPlatformStateDto,
  MaitianScheduleDto,
  MaitianWorkDto,
  MediaAssetDto,
  PublishProjectExportDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { api, errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';
import { useApp } from '../state/AppContext';

function statusBadge(status: MaitianPlatformStateDto['loginStatus']): {
  label: string;
  className: string;
} {
  if (status === 'logged_in') return { label: '已登录', className: 'badge is-success' };
  if (status === 'logged_out') return { label: '未登录/掉线', className: 'badge is-danger' };
  return { label: '待体检', className: 'badge is-warning' };
}

export function PlatformLoginPage(): ReactNode {
  const { projects } = useApp();
  const toast = useToast();
  const [platforms, setPlatforms] = useState<MaitianPlatformStateDto[]>([]);
  const [works, setWorks] = useState<MaitianWorkDto[]>([]);
  const [feishu, setFeishu] = useState<FeishuInfoDto | null>(null);
  const [webhookInput, setWebhookInput] = useState('');
  const [schedule, setSchedule] = useState<MaitianScheduleDto>({
    dailyCollect: false,
    time: '10:00',
    autoReview: true,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [loginGuide, setLoginGuide] = useState<Record<string, boolean>>({});
  const [browserStatus, setBrowserStatus] = useState<{
    running: boolean;
    port: number;
    profileDir: string;
  } | null>(null);
  const pollTimers = useRef<Record<string, number>>({});
  const [projectId, setProjectId] = useState('');
  const [assets, setAssets] = useState<MediaAssetDto[]>([]);
  const [videoAssetId, setVideoAssetId] = useState('');
  const [publishSchedule, setPublishSchedule] = useState('');
  const [exportResult, setExportResult] = useState<PublishProjectExportDto | null>(null);
  const [fixResult, setFixResult] = useState<{
    outputRelPath: string;
    isFaststart: boolean;
  } | null>(null);

  const loadPlatforms = useCallback(async () => {
    try {
      setPlatforms(await unwrap(apiV6.maitian.platforms()));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [toast]);

  const loadWorks = useCallback(async () => {
    try {
      setWorks(await unwrap(apiV6.maitian.works()));
    } catch {
      setWorks([]);
    }
  }, []);

  const loadFeishu = useCallback(async () => {
    try {
      setFeishu(await unwrap(apiV6.maitian.feishuInfo()));
    } catch {
      setFeishu(null);
    }
  }, []);

  const loadSchedule = useCallback(async () => {
    try {
      setSchedule(await unwrap(apiV6.maitian.schedule()));
    } catch {
      // 保留默认值。
    }
  }, []);

  useEffect(() => {
    void loadPlatforms();
    void loadWorks();
    void loadFeishu();
    void loadSchedule();
    void (async () => {
      try {
        setBrowserStatus(await unwrap(apiV6.settings.browserStatus()));
      } catch {
        setBrowserStatus(null);
      }
    })();
  }, [loadPlatforms, loadWorks, loadFeishu, loadSchedule]);

  useEffect(
    () => () => {
      for (const timer of Object.values(pollTimers.current)) {
        window.clearInterval(timer);
      }
    },
    [],
  );

  useEffect(() => {
    if (projectId.length === 0) {
      setAssets([]);
      setVideoAssetId('');
      return;
    }
    void (async () => {
      try {
        const list = await unwrap(api.media.list(projectId));
        setAssets(list);
        const firstVideo = list.find((asset) => asset.kind === 'video');
        setVideoAssetId(firstVideo?.id ?? '');
      } catch {
        setAssets([]);
        setVideoAssetId('');
      }
    })();
  }, [projectId]);

  const doctor = async (platform?: MaitianPlatformDto): Promise<void> => {
    setBusy(platform === undefined ? 'doctor-all' : `doctor-${platform}`);
    try {
      const result = await unwrap(
        apiV6.maitian.doctor(platform === undefined ? undefined : [platform]),
      );
      await loadPlatforms();
      toast.notify(
        result.browserAvailable
          ? `体检完成：${result.items.filter((item) => item.status === 'logged_in').length} 个已登录 / ${result.items.length} 个平台。`
          : `专用 Chromium 不可用：${result.items[0]?.reason ?? '请先安装 Chrome/Edge'}`,
        result.browserAvailable ? 'success' : 'error',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const stopPolling = (platform: string): void => {
    const timer = pollTimers.current[platform];
    if (timer !== undefined) {
      window.clearInterval(timer);
      delete pollTimers.current[platform];
    }
  };

  const syncOne = async (platform: MaitianPlatformDto): Promise<void> => {
    setBusy(`sync-${platform}`);
    try {
      const result = await unwrap(apiV6.maitian.syncPlatform(platform));
      await loadPlatforms();
      await loadWorks();
      window.dispatchEvent(new Event('mediadesk:channels-updated'));
      if (result.check.status !== 'logged_in') {
        toast.notify(`${result.label}：${result.check.reason ?? '未登录'}`, 'error');
        return;
      }
      const parts: string[] = [];
      if (result.followers !== null) {
        if (result.followers.error !== null) {
          parts.push(`粉丝失败：${result.followers.error}`);
        } else {
          parts.push(
            `粉丝 ${result.followers.total.toLocaleString('zh-CN')}${result.followers.historyDays > 0 ? `（补齐 ${result.followers.historyDays} 天趋势）` : ''}`,
          );
        }
      }
      if (result.works !== null) {
        if (result.works.error !== null) {
          parts.push(`作品失败：${result.works.error}`);
        } else {
          parts.push(`作品 ${result.works.collected} 条（新增 ${result.works.inserted}）`);
        }
      }
      toast.notify(`${result.label}同步完成：${parts.join('，') || '无新增数据'}`, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const syncAll = async (): Promise<void> => {
    setBusy('sync-all');
    try {
      const results = await unwrap(apiV6.maitian.syncAll());
      await loadPlatforms();
      await loadWorks();
      window.dispatchEvent(new Event('mediadesk:channels-updated'));
      const loggedIn = results.filter((item) => item.check.status === 'logged_in');
      const failed = results.filter((item) => item.check.status !== 'logged_in');
      toast.notify(
        `一键同步完成：${loggedIn.length}/${results.length} 个平台已登录${failed.length > 0 ? `，未登录 ${failed.map((item) => item.label).join('、')}` : ''}。`,
        loggedIn.length > 0 ? 'success' : 'error',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const startLoginPolling = (platform: MaitianPlatformDto): void => {
    stopPolling(platform);
    let elapsedMs = 0;
    const timer = window.setInterval(() => {
      elapsedMs += 4000;
      void (async () => {
        try {
          const poll = await unwrap(apiV6.maitian.loginPoll(platform));
          if (poll.loggedIn) {
            stopPolling(platform);
            setLoginGuide((current) => ({ ...current, [platform]: false }));
            toast.notify(`检测到已登录，正在自动同步 ${platform} …`, 'success');
            await syncOne(platform);
          }
        } catch {
          // 轮询失败继续等待，不打扰用户扫码。
        }
        if (elapsedMs >= 180_000) {
          stopPolling(platform);
        }
      })();
    }, 4000);
    pollTimers.current[platform] = timer;
  };

  const openLogin = async (platform: MaitianPlatformDto): Promise<void> => {
    setBusy(`login-${platform}`);
    try {
      await unwrap(apiV6.maitian.login(platform));
      setLoginGuide((current) => ({ ...current, [platform]: true }));
      toast.notify(
        '请在刚弹出的『MediaDesk 专用浏览器』窗口内完成登录（检测到进入后台后将自动同步）。',
        'success',
      );
      startLoginPolling(platform);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const togglePlatform = async (platform: MaitianPlatformDto, enabled: boolean): Promise<void> => {
    try {
      await unwrap(apiV6.maitian.setEnabled(platform, enabled));
      await loadPlatforms();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const collectFollowers = async (): Promise<void> => {
    setBusy('followers');
    try {
      const results = await unwrap(apiV6.maitian.collectFollowers());
      const ok = results.filter((result) => result.followers !== null);
      await loadPlatforms();
      toast.notify(
        `粉丝采集：${ok.length} 个平台成功${ok.length > 0 ? `，合计 ${ok.reduce((sum, item) => sum + (item.followers ?? 0), 0)}` : ''}。`,
        ok.length > 0 ? 'success' : 'error',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const collectWorks = async (): Promise<void> => {
    setBusy('works');
    try {
      const results = await unwrap(apiV6.maitian.collectWorks());
      await loadWorks();
      const ok = results.filter((result) => result.error === null);
      const failed = results.filter((result) => result.error !== null);
      toast.notify(
        `作品采集：${ok.length} 个平台成功，${failed.length} 个失败${failed.length > 0 ? `（${failed[0]?.error ?? ''}）` : ''}。`,
        failed.length === 0 ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveSchedule = async (): Promise<void> => {
    setBusy('schedule');
    try {
      const next = await unwrap(apiV6.maitian.saveSchedule(schedule));
      setSchedule(next);
      toast.notify(
        next.dailyCollect ? `已开启每日 ${next.time} 自动采集。` : '已关闭每日自动采集。',
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveFeishu = async (): Promise<void> => {
    setBusy('feishu');
    try {
      const next = await unwrap(apiV6.maitian.saveFeishu(webhookInput));
      setFeishu(next);
      setWebhookInput('');
      toast.notify('飞书 Webhook 已加密保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const testFeishu = async (): Promise<void> => {
    setBusy('feishu-test');
    try {
      const result = await unwrap(apiV6.maitian.testFeishu());
      toast.notify(result.message, 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const exportProject = async (): Promise<void> => {
    if (projectId.length === 0) {
      toast.notify('请先选择项目。', 'info');
      return;
    }
    setBusy('export');
    setFixResult(null);
    try {
      const result = await unwrap(
        apiV6.maitian.exportPublishProject(projectId, {
          ...(videoAssetId.length === 0 ? {} : { videoAssetId }),
          ...(publishSchedule.trim().length === 0 ? {} : { schedule: publishSchedule.trim() }),
        }),
      );
      setExportResult(result);
      toast.notify(
        result.warnings.length === 0
          ? '麦田兼容发布工程已导出。'
          : `已导出，但有 ${result.warnings.length} 条警告。`,
        result.warnings.length === 0 ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
      setExportResult(null);
    } finally {
      setBusy(null);
    }
  };

  const fixFaststart = async (): Promise<void> => {
    if (exportResult === null || exportResult.videoPath === null) return;
    setBusy('fix');
    try {
      const result = await unwrap(apiV6.maitian.fixFaststart(projectId, exportResult.videoPath));
      setFixResult({
        outputRelPath: result.outputRelPath,
        isFaststart: result.faststart.isFaststart,
      });
      toast.notify('faststart 修复完成。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      data-testid="page-platforms"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="平台登录与发布"
        subtitle="7 平台免 OAuth 登录体检、本人粉丝/作品采集、麦田 publish.json 导出与 faststart"
        actions={
          <>
            <Button
              variant="primary"
              data-testid="maitian-sync-all"
              disabled={busy !== null}
              onClick={() => void syncAll()}
            >
              {busy === 'sync-all' ? '同步中…' : '一键体检并同步全部'}
            </Button>
            <Button
              variant="secondary"
              data-testid="maitian-doctor"
              disabled={busy !== null}
              onClick={() => void doctor()}
            >
              {busy === 'doctor-all' ? '体检中…' : '全部体检'}
            </Button>
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() => void collectFollowers()}
            >
              {busy === 'followers' ? '采集粉丝中…' : '采集本人粉丝'}
            </Button>
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() => void collectWorks()}
            >
              {busy === 'works' ? '采集作品中…' : '采集本人作品'}
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflow: 'auto' }}>
        <section className="maitian-panel" style={{ marginBottom: 12 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>专用 Chromium</strong>
            <span
              className={`badge ${browserStatus?.running === true ? 'is-success' : 'is-warning'}`}
            >
              {browserStatus?.running === true
                ? `运行中 · 127.0.0.1:${browserStatus.port}`
                : '未启动'}
            </span>
          </div>
          <div className="field-hint is-warning">
            请在弹出的『MediaDesk 专用浏览器』窗口内登录，不要在系统默认浏览器登录；本应用只操作
            ~/.mediadesk/chrome-profile 隔离目录，绝不读取日常浏览器 Cookie。
          </div>
        </section>
        <div className="maitian-grid" data-testid="maitian-platform-grid">
          {platforms.map((platform) => {
            const badge = statusBadge(platform.loginStatus);
            return (
              <article key={platform.platform} className="maitian-card">
                <div className="maitian-card-head">
                  <strong>{platform.label}</strong>
                  <span className={badge.className}>{badge.label}</span>
                </div>
                <div className="maitian-nickname">
                  {platform.accountNickname ?? '未读取到账号昵称'}
                </div>
                <div className="text-xs muted">
                  粉丝 {platform.followers === null ? '—' : platform.followers.toLocaleString('zh-CN')}{' '}
                  · 已采集作品 {platform.workCount} 条
                </div>
                <div className="text-xs muted">
                  最近体检：
                  {platform.lastCheckedAt === null
                    ? '从未'
                    : formatDateTime(platform.lastCheckedAt)}
                  {' · '}
                  最近同步：
                  {platform.lastSyncedAt === null ? '从未' : formatDateTime(platform.lastSyncedAt)}
                </div>
                {platform.lastError === null ? null : (
                  <div className="field-hint is-warning">{platform.lastError}</div>
                )}
                <div className="maitian-card-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void openLogin(platform.platform)}
                  >
                    去登录
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy !== null || loginGuide[platform.platform] !== true}
                    onClick={() => void syncOne(platform.platform)}
                  >
                    {busy === `sync-${platform.platform}` ? '同步中…' : '我已登录，立即同步'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void syncOne(platform.platform)}
                  >
                    {busy === `sync-${platform.platform}` ? '同步中…' : '同步数据'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void doctor(platform.platform)}
                  >
                    体检
                  </Button>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={platform.enabled}
                      onChange={(e) => void togglePlatform(platform.platform, e.target.checked)}
                    />
                    启用
                  </label>
                </div>
                {loginGuide[platform.platform] === true ? (
                  <div className="field-hint is-warning">
                    请在刚弹出的专用 Chromium
                    窗口中完成登录（检测到进入后台后将自动同步），或完成后点击右侧按钮。
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void syncOne(platform.platform)}
                    >
                      我已登录，立即同步
                    </Button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>

        <div className="maitian-side-grid">
          <section className="maitian-panel">
            <div className="section-title" style={{ marginTop: 0 }}>
              每日自动采集
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={schedule.dailyCollect}
                onChange={(e) => setSchedule({ ...schedule, dailyCollect: e.target.checked })}
              />
              每天定时采集本人粉丝与作品
            </label>
            <div className="form-grid" style={{ marginTop: 8 }}>
              <div className="field">
                <label className="field-label">采集时间</label>
                <input
                  className="input"
                  type="time"
                  value={schedule.time}
                  onChange={(e) => setSchedule({ ...schedule, time: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="field-label">自动生成 1/3/7 天复盘</label>
                <select
                  className="select"
                  value={schedule.autoReview ? 'yes' : 'no'}
                  onChange={(e) =>
                    setSchedule({ ...schedule, autoReview: e.target.value === 'yes' })
                  }
                >
                  <option value="yes">开启</option>
                  <option value="no">关闭</option>
                </select>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => void saveSchedule()}
            >
              {busy === 'schedule' ? '保存中…' : '保存采集计划'}
            </Button>
          </section>

          <section className="maitian-panel">
            <div className="section-title" style={{ marginTop: 0 }}>
              飞书复盘通知
            </div>
            <div className="text-xs muted">
              {feishu?.configured
                ? `已配置：${feishu.maskedWebhook}`
                : '未配置 Webhook；复盘生成后不会推送。'}
            </div>
            <div className="field">
              <label className="field-label">飞书群机器人 Webhook</label>
              <input
                className="input"
                placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                value={webhookInput}
                onChange={(e) => setWebhookInput(e.target.value)}
              />
            </div>
            <div className="row">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy !== null || webhookInput.trim().length === 0}
                onClick={() => void saveFeishu()}
              >
                {busy === 'feishu' ? '保存中…' : '加密保存'}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy !== null || feishu?.configured !== true}
                onClick={() => void testFeishu()}
              >
                {busy === 'feishu-test' ? '发送中…' : '测试发送'}
              </Button>
            </div>
          </section>
        </div>

        <section className="maitian-panel" style={{ marginTop: 14 }}>
          <div className="section-title" style={{ marginTop: 0 }}>
            本人作品流量
          </div>
          {works.length === 0 ? (
            <div className="text-xs muted">
              还没有本人作品数据；登录后点「采集本人作品」。掉线/失败会保留上次成功数据，不会清零。
            </div>
          ) : (
            <div className="table-scroll">
              <table className="cue-table" data-testid="maitian-works">
                <thead>
                  <tr>
                    <th>平台</th>
                    <th>标题</th>
                    <th>发布</th>
                    <th>播放</th>
                    <th>点赞</th>
                    <th>收藏</th>
                    <th>评论</th>
                    <th>转发</th>
                  </tr>
                </thead>
                <tbody>
                  {works.slice(0, 40).map((work) => (
                    <tr key={work.id}>
                      <td>{CHANNEL_PLATFORM_LABELS[work.platform] ?? work.platform}</td>
                      <td>{work.title}</td>
                      <td>{work.publishedAt === null ? '—' : formatDateTime(work.publishedAt)}</td>
                      <td>{work.views ?? '—'}</td>
                      <td>{work.likes ?? '—'}</td>
                      <td>{work.collects ?? '—'}</td>
                      <td>{work.comments ?? '—'}</td>
                      <td>{work.shares ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section
          className="maitian-panel"
          style={{ marginTop: 14 }}
          data-testid="maitian-publish-export"
        >
          <div className="section-title" style={{ marginTop: 0 }}>
            导出麦田兼容发布工程
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">项目</label>
              <select
                className="select"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">选择项目…</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">成片素材</label>
              <select
                className="select"
                value={videoAssetId}
                onChange={(e) => setVideoAssetId(e.target.value)}
              >
                <option value="">自动选择首个视频</option>
                {assets
                  .filter((asset) => asset.kind === 'video')
                  .map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {asset.filename}
                    </option>
                  ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">定时发布（可选）</label>
              <input
                className="input"
                placeholder="2026-12-10 18:00"
                value={publishSchedule}
                onChange={(e) => setPublishSchedule(e.target.value)}
              />
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={busy !== null || projectId.length === 0}
            onClick={() => void exportProject()}
          >
            {busy === 'export' ? '导出中…' : '导出 publish.json 工程'}
          </Button>
          {exportResult === null ? (
            <EmptyState
              icon="share"
              title="导出兼容麦田 v1 的发布工程"
              description="会生成 发布素材.md、publish.json、成片、字幕与 3:4/4:3/16:9 封面，并检查 moov 是否在 mdat 之前。"
            />
          ) : (
            <div className="maitian-export-result">
              <div className="text-sm">目录：{exportResult.dirRelPath}</div>
              <div className="text-xs muted">文件：{exportResult.files.join('、')}</div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {exportResult.faststart === null ? (
                  <span className="badge is-warning">未提供成片，未做 faststart 检查</span>
                ) : exportResult.faststart.isFaststart ? (
                  <span className="badge is-success">
                    faststart 通过：{exportResult.faststart.atomOrder.join(' → ')}
                  </span>
                ) : (
                  <>
                    <span className="badge is-danger">
                      faststart 未通过：{exportResult.faststart.atomOrder.join(' → ')}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void fixFaststart()}
                    >
                      {busy === 'fix' ? '修复中…' : '一键无损修复 faststart'}
                    </Button>
                  </>
                )}
              </div>
              {fixResult === null ? null : (
                <div className="text-xs muted">
                  修复输出：{fixResult.outputRelPath} ·{' '}
                  {fixResult.isFaststart ? '已通过' : '仍未通过'}
                </div>
              )}
              {exportResult.warnings.map((warning) => (
                <div key={warning} className="field-hint is-warning">
                  - {warning}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
