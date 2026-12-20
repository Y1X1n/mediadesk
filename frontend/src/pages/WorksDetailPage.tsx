import { PickEvidence } from '../features/editorial/ResearchBar';
import '../styles/workflows.css';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChannelWorkDto as WorkRow, WorkSnapshotDto } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap, outlierTier } from '../lib/api';

function num(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toLocaleString('zh-CN');
}

function dateText(value: string | null | undefined): string {
  if (!value) return '—';
  return value.slice(0, 10);
}

function compact(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value >= 10000) return (value / 10000).toFixed(1).replace(/\.0$/, '') + '万';
  return value.toLocaleString('zh-CN');
}

export function WorksDetailPage(): ReactNode {
  const { worksChannel, setPage } = useApp();
  const toast = useToast();
  const [order, setOrder] = useState('default');
  const [works, setWorks] = useState<WorkRow[]>([]);
  const [keyword, setKeyword] = useState('');
  const request = useRef(0);
  const [applied, setApplied] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [trend, setTrend] = useState<Record<string, WorkSnapshotDto[]>>({});
  const [loadingTrends, setLoadingTrends] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState(false);

  const load = useCallback(
    async (nextKeyword: string): Promise<void> => {
      if (worksChannel === null) return;
      const id = ++request.current;
      setBusy(true);
      setMessage('');
      try {
        const rows = await unwrap(
          window.mediadesk.analytics.listWorks({
            channelId: worksChannel.id,
            keyword: nextKeyword || undefined,
            limit: 500,
          }),
        );
        if (id !== request.current) return;
        setTrend({});
        setLoadingTrends({});
        setApplied(nextKeyword.trim());
        setWorks(rows ?? []);
        if (!rows || rows.length === 0) {
          setMessage(nextKeyword.trim() ? '试试较短的关键词，或清空搜索。' : '在「我的账号」同步或采集作品后，就能在这里看到封面与表现趋势。');
        }
      } catch (e) {
        if (id !== request.current) return;
        setMessage(errorMessage(e));
        toast.notify(errorMessage(e), 'error');
      } finally {
        if (request.current === id) setBusy(false);
      }
    },
    [worksChannel, toast],
  );

  useEffect(() => {
    setKeyword('');
    setTrend({});
    void load('');
    return () => { ++request.current; };
  }, [load]);

  async function showTrend(work: WorkRow): Promise<void> {
    if (worksChannel === null || !work.platformItemId) return;
    const key = work.platformItemId;
    if (loadingTrends[key]) return;
    if (trend[key]) {
      setTrend((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    const id = request.current;
    setLoadingTrends((current) => ({ ...current, [key]: true }));
    try {
      const snaps = await unwrap(
        window.mediadesk.analytics.workSnapshots({ channelId: worksChannel.id, itemId: key }),
      );
      if (id === request.current) setTrend((prev) => ({ ...prev, [key]: snaps ?? [] }));
    } catch (e) {
      if (id === request.current) toast.notify(errorMessage(e), 'error');
    } finally {
      setLoadingTrends((current) => ({ ...current, [key]: false }));
    }
  }

  async function exportJson(): Promise<void> {
    if (worksChannel === null || exporting) return;
    setExporting(true);
    try {
      const data = await unwrap(
        window.mediadesk.analytics.exportWorksJson({
          scope: 'channel',
          channelId: worksChannel.id,
          ...(applied ? { keyword: applied } : {}),
        }),
      );
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `作品导出-${worksChannel.name}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.notify(`已导出 ${data.works.length} 条作品（含追溯头）`, 'success');
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    } finally {
      setExporting(false);
    }
  }

  if (worksChannel === null) {
    return (
      <div data-testid="page-works" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <PageHeader title="作品" subtitle="从「我的账号」选择账号的「作品」进入" />
        <div className="page-canvas" style={{ padding: '4px 24px 24px' }}>
          <EmptyState
            icon="chart"
            title="尚未选择账号"
            description="在「我的账号」点账号卡上的「作品」即可在这里查看该账号的全部已采集作品（封面大图 + 数据）。"
            action={
              <Button variant="primary" onClick={() => setPage('selfmedia')}>
                返回我的账号
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  const views = works.flatMap(w => w.views == null ? [] : [w.views]);
  const likes = works.flatMap(w => w.likes == null ? [] : [w.likes]);
  const totalViews = views.length ? views.reduce((a,b) => a+b, 0) : null;
  const totalLikes = likes.length ? likes.reduce((a,b) => a+b, 0) : null;
  const avgViews = totalViews == null ? null : Math.round(totalViews / views.length);
  const ordered = order === 'views' || order === 'likes'
    ? [...works].sort((a,b) => (b[order] ?? -1) - (a[order] ?? -1)) : works;

  return (
    <div data-testid="page-works" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title={`作品 · ${worksChannel.name}`}
        subtitle={`已采集 ${works.length} 条作品 · 封面大图展开查看表现与趋势`}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPage('selfmedia')}>
              <Icon name="chevron-left" size={13} />
              返回我的账号
            </Button>
            <Button variant="secondary" size="sm" disabled={busy || exporting} data-testid="works-export-json" onClick={() => void exportJson()}>
              <Icon name="file" size={13} />
              {exporting ? '导出中…' : '导出 JSON'}
            </Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => void load(keyword)}>
              <Icon name="refresh" size={13} />
              {busy ? '加载中…' : '刷新'}
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="works-toolbar">
          <input
            className="input" type="search" aria-label="搜索作品标题"
            placeholder="搜索作品标题…"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat && !busy) void load(keyword.trim());
            }}
          />
          <Button size="sm" disabled={busy} onClick={() => void load(keyword)}>
            {busy ? '加载中…' : '搜索'}
          </Button>
          {(keyword || applied) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {setKeyword(''); void load('');}}>清空搜索</Button>}
          <select className="select" aria-label="作品排序" value={order} onChange={e => setOrder(e.target.value)}>
            <option value="default">默认顺序</option>
            <option value="views">播放量从高到低</option>
            <option value="likes">点赞量从高到低</option>
          </select>
          <span role="status" className="text-xs muted">{applied ? `“${applied}” · ` : ''}共 {works.length} 条</span>
        </div>

        {works.length > 0 && (
          <div className="works-summary">
            <span className="works-sum-chip">总播放 <strong className="tabular-nums">{compact(totalViews)}</strong></span>
            <span className="works-sum-chip">总点赞 <strong className="tabular-nums">{compact(totalLikes)}</strong></span>
            <span className="works-sum-chip">均播放 <strong className="tabular-nums">{compact(avgViews)}</strong></span>
            <small>有播放数据 {views.length} 条 · 有点赞数据 {likes.length} 条</small>
          </div>
        )}

        {message && works.length > 0 && <p role="status">{message}</p>}
        {works.length === 0 && !busy ? (
          <EmptyState
            icon="film"
            title={applied ? '没有符合条件的作品' : '暂无作品'}
            description={message || '先在「我的账号」完成一次同步或采集，作品会出现在这里。'}
          />
        ) : (
          <div className="works-grid" role="list" aria-label="作品列表">
            {ordered.map((work) => {
              const cover = typeof work.extra?.coverUrl === 'string' ? work.extra.coverUrl : null;
              const duration = typeof work.extra?.durationSec === 'number' ? work.extra.durationSec : null;
              const trendSnaps = work.platformItemId ? trend[work.platformItemId] : undefined;
              const waiting = !!work.platformItemId && !!loadingTrends[work.platformItemId];
              const tier = outlierTier(work.outlierScore);
              return (
                <article key={work.id} className="work-card" role="listitem">
                  <div className="work-cover">
                    {cover ? (
                      <img src={cover} alt={work.title} loading="lazy" />
                    ) : (
                      <div className="work-cover-ph">
                        <Icon name="film" size={30} />
                        <span>无封面</span>
                      </div>
                    )}
                    {tier !== null && (
                      <span className={`work-outlier${tier.accent ? ' is-accent' : ''}`} data-testid="work-outlier">
                        {tier.label}
                      </span>
                    )}
                    {duration !== null && <span className="work-duration tabular-nums">{duration}s</span>}
                  </div>
                  <div className="work-body"><PickEvidence id={"channel:"+work.id} />
                    <h4 className="work-title" title={work.title}>
                      {work.url ? (
                        <a href={work.url} target="_blank" rel="noreferrer">{work.title}</a>
                      ) : work.title}
                    </h4>
                    <div className="work-date">{dateText(work.publishedAt)}</div>
                    <div className="work-metrics">
                      <span title="播放"><Icon name="pulse" size={12} />{compact(work.views)}</span>
                      <span title="点赞"><Icon name="star" size={12} />{compact(work.likes)}</span>
                      <span title="评论"><Icon name="copy" size={12} />{compact(work.comments)}</span>
                      <span title="收藏"><Icon name="folder" size={12} />{compact(work.collects)}</span>
                      <span title="转发"><Icon name="share" size={12} />{compact(work.shares)}</span>
                    </div>
                    <Button
                      size="sm" variant="ghost"
                      aria-label={`${!work.platformItemId ? '无标识' : trendSnaps ? '收起' : '查看'}${work.title}趋势`}
                      aria-expanded={!!trendSnaps}
                      disabled={!work.platformItemId || waiting}
                      onClick={() => void showTrend(work)}
                    >
                      {waiting ? '读取中…' : trendSnaps ? '收起趋势' : '查看趋势'}
                    </Button>
                    {trendSnaps && (
                      <div className="work-trend">
                        {trendSnaps.length === 0 ? (
                          <span className="text-xs muted">暂无快照</span>
                        ) : (
                          <div className="work-trend-bars">
                            {trendSnaps.map((s) => {
                              const maxV = Math.max(1, ...trendSnaps.map((x) => x.views ?? 0));
                              const h = 8 + Math.round((40 * (s.views ?? 0)) / maxV);
                              return (
                                <div key={`${s.statDate}-${s.views ?? 0}`} className="work-trend-col">
                                  <div className="work-trend-bar" style={{ height: h }} title={`${s.statDate} 播放 ${num(s.views)}`} />
                                  <div className="text-xs muted">{s.statDate.slice(5)}</div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}