import '../styles/workflows.css';
import type { ReactNode } from 'react';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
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

export function WorksDetailPage(): ReactNode {
  const { worksChannel, setPage } = useApp();
  const toast = useToast();
  const [works, setWorks] = useState<WorkRow[]>([]);
  const [keyword, setKeyword] = useState('');
  const request = useRef(0);
  const [applied, setApplied] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [trend, setTrend] = useState<Record<string, WorkSnapshotDto[]>>({});
  const [loadingTrends, setLoadingTrends] = useState<Record<string, boolean>>({});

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
          setMessage(nextKeyword.trim() ? '试试较短的关键词，或清空搜索。' : '在账号数据页采集作品后，就能查看表现趋势。');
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

  if (worksChannel === null) {
    return (
      <div data-testid="page-works" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <PageHeader title="作品明细" subtitle="从账号数据页选择渠道的「作品明细」进入" />
        <div className="page-canvas" style={{ padding: '4px 24px 24px' }}>
          <EmptyState
            icon="chart"
            title="尚未选择渠道"
            description="在账号数据页点渠道卡上的「作品明细」即可在这里查看该账号的全部已采集作品。"
            action={
              <Button variant="primary" onClick={() => setPage('selfmedia')}>
                返回账号数据
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div data-testid="page-works" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title={`作品明细 · ${worksChannel.name}`}
        subtitle={`已采集作品与指标快照（共 ${works.length} 条）`}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPage('selfmedia')}>
              <Icon name="chevron-left" size={13} />
              返回账号数据
            </Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => void load(keyword)}>
              <Icon name="refresh" size={13} />
              {busy ? '加载中…' : '刷新'}
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="row" style={{ marginBottom: 12 }}>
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
          <span role="status" className="text-xs muted">{applied ? `“${applied}” · ` : ''}共 {works.length} 条</span>
        </div>
        {message && works.length > 0 && <p role="status">{message}</p>}
        {works.length === 0 && !busy ? (
          <EmptyState
            icon="film"
            title={applied ? '没有符合条件的作品' : '暂无作品'}
            description={message || '先在账号数据页完成一次采集，作品会出现在这里。'}
          />
        ) : (
          <div className="works-table" role="region" aria-label="作品表现，可横向滚动" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>作品</th>
                <th>发布时间</th>
                <th>播放</th>
                <th>点赞</th>
                <th>评论</th>
                <th>收藏</th>
                <th>转发</th>
                <th>趋势</th>
              </tr>
            </thead>
            <tbody>
              {works.map((work) => {
                const cover = typeof work.extra?.coverUrl === 'string' ? work.extra.coverUrl : null;
                const duration =
                  typeof work.extra?.durationSec === 'number' ? ` · ${work.extra.durationSec}s` : '';
                const trendSnaps = work.platformItemId ? trend[work.platformItemId] : undefined;
                const waiting = !!work.platformItemId && !!loadingTrends[work.platformItemId];
                const tier = outlierTier(work.outlierScore);
                return (
                  <Fragment key={work.id}>
                    <tr>
                      <td>
                        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                          {cover ? (
                            <img
                              src={cover}
                              alt=""
                              style={{ width: 44, height: 58, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                            />
                          ) : (
                            <div
                              style={{
                                width: 44,
                                height: 58,
                                borderRadius: 6,
                                background: '#eee',
                                flexShrink: 0,
                              }}
                            />
                          )}
                          <span>
                            {work.url ? (
                              <a href={work.url} target="_blank" rel="noreferrer">
                                {work.title}
                              </a>
                            ) : (
                              work.title
                            )}
                            {duration && <span className="text-xs muted">{duration}</span>}
                            {tier !== null ? (
                              <span className={`badge${tier.accent ? ' is-accent' : ''}`} data-testid="work-outlier">
                                {tier.label}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      </td>
                      <td>{dateText(work.publishedAt)}</td>
                      <td>{num(work.views)}</td>
                      <td>{num(work.likes)}</td>
                      <td>{num(work.comments)}</td>
                      <td>{num(work.collects)}</td>
                      <td>{num(work.shares)}</td>
                      <td>
                        <Button size="sm" variant="ghost" aria-label={`${!work.platformItemId ? '无标识' : trendSnaps ? '收起' : '查看'}${work.title}趋势`}
                          aria-expanded={!!trendSnaps} disabled={!work.platformItemId || waiting} onClick={() => void showTrend(work)}>
                          {waiting ? '读取中…' : trendSnaps ? '收起' : '查看'}
                        </Button>
                      </td>
                    </tr>
                    {trendSnaps && (
                      <tr>
                        <td colSpan={8}>
                          {trendSnaps.length === 0 ? (
                            <span className="text-xs muted">暂无快照</span>
                          ) : (
                            <div className="row" style={{ alignItems: 'flex-end', gap: 8 }}>
                              {trendSnaps.map((s) => {
                                const maxV = Math.max(1, ...trendSnaps.map((x) => x.views ?? 0));
                                const h = 8 + Math.round((44 * (s.views ?? 0)) / maxV);
                                return (
                                  <div key={`${s.statDate}-${s.views ?? 0}`} style={{ textAlign: 'center' }}>
                                    <div
                                      style={{
                                        width: 18,
                                        height: h,
                                        background: 'var(--accent, #888)',
                                        borderRadius: 3,
                                        margin: '0 auto',
                                      }}
                                      title={`${s.statDate} 播放 ${num(s.views)}`}
                                    />
                                    <div className="text-xs muted">{s.statDate.slice(5)}</div>
                                    <div className="text-xs">{num(s.views)}</div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  );
}
