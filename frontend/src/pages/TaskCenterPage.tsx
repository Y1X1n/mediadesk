import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import type { ChannelAccountDto, JobDto, JobState } from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import '../styles/tasks.css';
import '../styles/workflows.css';

const STATE_TEXT: Record<JobState, string> = {
  queued: '排队中',
  running: '运行中',
  done: '已完成',
  partial: '部分完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
};

const STATE_BADGE: Record<JobState, string> = {
  queued: '',
  running: ' is-accent',
  done: ' is-success',
  partial: ' is-warning',
  failed: ' is-danger',
  cancelled: '',
  interrupted: ' is-warning',
};

export function TaskCenterPage(): ReactNode {
  const toast = useToast();
  const { setPage } = useApp();
  const [filter, choose] = useState('all');
  const [jobs, setJobs] = useState<JobDto[]>([]);
  const [jobsError, setJobsError] = useState('');
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [busyJob, setBusyJob] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [channels, setChannels] = useState<ChannelAccountDto[]>([]);
  const [channelsError, setChannelsError] = useState('');
  const [channelId, setChannelId] = useState('');
  const [statDate, setStatDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [followers, setFollowers] = useState('');
  const [plays, setPlays] = useState('');
  const [creating, setCreating] = useState(false);
  const jobSequence = useRef(0);

  const loadJobs = useCallback(async (silent = false) => {
    const token = ++jobSequence.current;
    if (!silent) {
      setLoadingJobs(true);
      setJobsError('');
    }
    try {
      const list = await unwrap(window.mediadesk.jobs.list({ limit: 100 }));
      if (jobSequence.current === token) setJobs(list);
    } catch (e) {
      if (jobSequence.current === token && !silent) setJobsError(errorMessage(e));
    } finally {
      if (jobSequence.current === token && !silent) setLoadingJobs(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
    const timer = window.setInterval(() => void loadJobs(true), 5000);
    return () => {
      window.clearInterval(timer);
      jobSequence.current++;
    };
  }, [loadJobs]);

  const act = async (id: string, action: 'cancel' | 'retry' | 'resume'): Promise<void> => {
    if (busyJob) return;
    setBusyJob(id);
    try {
      if (action === 'cancel') {
        await unwrap(window.mediadesk.jobs.cancel({ id }));
        toast.notify('任务已取消，进度已保存。', 'success');
      } else if (action === 'retry') {
        const result = await unwrap(window.mediadesk.jobs.retry({ id }));
        toast.notify(`已重新排队 ${result.requeued} 个失败条目。`, 'success');
      } else {
        await unwrap(window.mediadesk.jobs.resume({ id }));
        toast.notify('任务已重新排队，从保存的断点继续。', 'success');
      }
      await loadJobs(true);
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusyJob(null);
    }
  };

  const openCreate = async (): Promise<void> => {
    if (createOpen) {
      setCreateOpen(false);
      return;
    }
    setCreateOpen(true);
    setChannelsError('');
    try {
      const list = await unwrap(window.mediadesk.analytics.listChannels());
      setChannels(list);
      setChannelId((current) => current || list[0]?.id || '');
    } catch (e) {
      setChannelsError(errorMessage(e));
    }
  };

  const createSnapshotJob = async (): Promise<void> => {
    if (creating) return;
    if (!channelId) {
      toast.notify('请先选择渠道账号。', 'error');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(statDate)) {
      toast.notify('快照日期格式应为 YYYY-MM-DD。', 'error');
      return;
    }
    setCreating(true);
    try {
      const payload: Record<string, unknown> = { channelId, statDate };
      if (followers.trim() !== '') payload.followers = Number(followers);
      if (plays.trim() !== '') payload.plays = Number(plays);
      const result = await unwrap(
        window.mediadesk.jobs.create({ type: 'record_snapshot', sourceId: 'manual', payload }),
      );
      toast.notify(
        result.duplicate ? '相同幂等任务已存在，未重复创建。' : '已创建快照任务，队列会自动执行。',
        'success',
      );
      setCreateOpen(false);
      await loadJobs(true);
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    } finally {
      setCreating(false);
    }
  };

  const groups = {
    all: { label: '全部任务', items: jobs },
    busy: { label: '进行中', items: jobs.filter(j => ['running','queued'].includes(j.state)) },
    attention: { label: '需处理', items: jobs.filter(j => ['failed','partial','interrupted'].includes(j.state)) },
    done: { label: '已完成', items: jobs.filter(j => j.state === 'done') },
    cancelled: { label: '已取消', items: jobs.filter(j => j.state === 'cancelled') },
  };
  const visible = groups[filter as keyof typeof groups].items;
  const names: Record<string,string> = {
    intel_sync: '来源抓取', editorial_refresh: '研究前同步', record_snapshot: '账号数据快照',
  };

  return (
    <div data-testid="page-tasks" className="tasks-page">
      <PageHeader
        title="采集任务" subtitle="最近 100 条记录 · 每 5 秒更新"
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPage('sources')}>返回数据抓取</Button>
            <Button variant="secondary" size="sm" onClick={() => void loadJobs()}>
              刷新
            </Button>
            <Button variant="primary" size="sm" data-testid="task-create-open" onClick={() => void openCreate()}>
              {createOpen ? '收起创建' : '创建快照任务'}
            </Button>
          </>
        }
      />
      <div className="page-canvas tasks-canvas">
        {createOpen ? (
          <section className="bento-card task-create" data-testid="task-create-form">
            <div className="section-title">创建快照任务（record_snapshot）</div>
            {channelsError ? (
              <div className="workflow-note is-warning" role="alert">
                {channelsError}
              </div>
            ) : channels.length === 0 ? (
              <div className="workflow-note">
                还没有渠道账号：先到「我的账号」添加渠道后再来记录快照。
              </div>
            ) : (
              <>
                <div className="task-create-grid">
                  <label className="task-create-field">
                    <span>渠道账号</span>
                    <select
                      className="select"
                      data-testid="task-create-channel"
                      value={channelId}
                      onChange={(e) => setChannelId(e.target.value)}
                    >
                      {channels.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          {CHANNEL_PLATFORM_LABELS[channel.platform] ?? channel.platform} · {channel.handleName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="task-create-field">
                    <span>快照日期</span>
                    <input
                      className="input"
                      type="date"
                      data-testid="task-create-date"
                      value={statDate}
                      onChange={(e) => setStatDate(e.target.value)}
                    />
                  </label>
                  <label className="task-create-field">
                    <span>粉丝数（可选）</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      data-testid="task-create-followers"
                      value={followers}
                      onChange={(e) => setFollowers(e.target.value)}
                    />
                  </label>
                  <label className="task-create-field">
                    <span>播放（可选）</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      data-testid="task-create-plays"
                      value={plays}
                      onChange={(e) => setPlays(e.target.value)}
                    />
                  </label>
                </div>
                <div className="row task-actions">
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="task-create-submit"
                    disabled={creating || !channelId}
                    onClick={() => void createSnapshotJob()}
                  >
                    {creating ? '创建中…' : '创建任务'}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={creating} onClick={() => setCreateOpen(false)}>
                    取消
                  </Button>
                </div>
              </>
            )}
          </section>
        ) : null}
        <section className="bento-card">
          <div className="desk-switch" role="group" aria-label="按任务状态筛选">
            {Object.entries(groups).map(([key, group]) => <button key={key}
              aria-pressed={filter===key} onClick={() => choose(key)}>
              {group.label}<small>{group.items.length}</small>
            </button>)}
          </div>
          {jobsError ? (
            <div className="workflow-note is-warning" role="alert">
              {jobsError}
              <Button size="sm" onClick={() => void loadJobs()}>
                重试
              </Button>
            </div>
          ) : loadingJobs && jobs.length === 0 ? (
            <div className="workflow-note" role="status">
              正在读取任务…
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              icon="tasks"
              title={filter === "all" ? "暂无任务" : "当前状态没有任务"}
              description="采集或同步发起后，任务会在这里排队执行；重启应用不会丢失进度。"
            />
          ) : (
            <div className="tasks-table" role="region" aria-label="任务列表" tabIndex={0}>
              <table className="cue-table">
                <thead>
                  <tr>
                    <th>任务</th>
                    <th>状态</th>
                    <th>进度</th>
                    <th>说明</th>
                    <th>更新时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((job) => (
                    <tr key={job.id}>
                      <td>
                        <span className="task-type" title={job.type}>{names[job.type] || job.type}</span>
                        <span className="text-xs muted task-id" title={job.id}>{job.id}</span>
                      </td>
                      <td>
                        <span className={'badge' + STATE_BADGE[job.state]}>
                          {STATE_TEXT[job.state]}
                        </span>
                      </td>
                      <td className="tabular-nums">
                        {job.done}/{job.total}
                        <span className="task-progress">
                          <span
                            className="task-progress-fill"
                            style={{
                              width: `${job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0}%`,
                            }}
                          />
                        </span>
                      </td>
                      <td className="task-note">{job.errorText || job.summary || '—'}</td>
                      <td className="text-xs muted">{formatDateTime(job.updatedAt)}</td>
                      <td>
                        <div className="row task-actions">
                          {(job.state === 'queued' || job.state === 'running') && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busyJob !== null}
                              onClick={() => void act(job.id, 'cancel')}
                            >
                              取消
                            </Button>
                          )}
                          {job.state === 'failed' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busyJob !== null}
                              onClick={() => void act(job.id, 'retry')}
                            >
                              重试失败项
                            </Button>
                          )}
                          {(job.state === 'interrupted' ||
                            job.state === 'cancelled' ||
                            job.state === 'failed') && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busyJob !== null}
                              onClick={() => void act(job.id, 'resume')}
                            >
                              恢复
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
