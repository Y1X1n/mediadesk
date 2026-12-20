import { useEffect, useRef, useState } from 'react';
import { unwrap, errorMessage } from '../../lib/api';
import { useNewsProject } from './useNewsProject';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import {
  formatDateTime,
  type HotspotSourceDto,
  type TrendReport,
  type TrendItem,
  type TrendChange,
} from '../../shared/types';
import { HotspotDigest } from './HotspotDigest';
import { TopicTrace } from './TopicTrace';
import './trends.css';

const changes: Record<TrendChange, string> = {
  new: '新增',
  back: '回榜',
  same: '持平',
  up: '上移',
  down: '下移',
  out: '离榜',
  baseline: '首采',
};
function PositionHistory({ item, times }: { item: TrendItem; times: string[] }) {
  const max = Math.max(1, ...item.history);
  return (
    <details className="trend-history">
      <summary aria-label={'查看采样记录 ' + item.title}>
        <span className="trend-bars">
          {item.history.map((p, i) => (
            <i
              key={i}
              className={!p ? 'absent' : ''}
              style={{ height: p ? 5 + 21 * (1 - (p - 1) / max) : 2 }}
            />
          ))}
        </span>
        <span>{item.samples} 次</span>
      </summary>
      <div>
        最高位置 {item.best}
        {times.map((time, i) => (
          <p key={i}>
            {formatDateTime(time)}　{item.history.at(-1 - i) || '未出现'}
          </p>
        ))}
      </div>
    </details>
  );
}

export function TrendDesk({ onCollected }: { onCollected: () => void }) {
  const [sources, setSources] = useState<HotspotSourceDto[]>([]);
  const [sourceId, select] = useState('');
  const [report, setReport] = useState<TrendReport>();
  const [error, setError] = useState('');
  const [filter, filterBy] = useState('all');
  const [keyword, search] = useState('');
  const [across, setAcross] = useState(false);
  const [digest, setDigest] = useState(false);
  const [tick, reload] = useState(0);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const request = useRef<AbortController | null>(null);
  const transfer = useNewsProject();
  const toast = useToast();
  const api = window.mediadesk;
  const current = sources.find((s) => s.id === sourceId);
  useEffect(() => {
    let live = true;
    unwrap(api.hotspot.sources())
      .then((list) => {
        if (!live) return;
        setSources(list);
        select(
          (old) =>
            list.find((f) => f.id === old)?.id ||
            list.find((f) => f.enabled && f.key === 'douyin')?.id ||
            list[0]?.id ||
            '',
        );
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [api, tick]);
  useEffect(() => {
    if (!sourceId || digest) return;
    const ctrl = new AbortController();
    setError('');
    setReport(undefined);
    unwrap(api.hotspot.trends(sourceId, ctrl.signal))
      .then((r) => {
        if (!ctrl.signal.aborted) setReport(r);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(errorMessage(e));
      });
    return () => ctrl.abort();
  }, [api, sourceId, tick, digest]);
  useEffect(() => () => request.current?.abort(), []);
  const run = async (name: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(name);
    setStatus('');
    try {
      await action();
    } catch (e) {
      if (!request.current?.signal.aborted) toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy('');
      request.current = null;
    }
  };
  const refresh = (keys: string[]) =>
    run('fetch', async () => {
      const ctrl = new AbortController();
      request.current = ctrl;
      try {
        const r = await unwrap(api.hotspot.refresh({ keys }, ctrl.signal));
        setStatus(
          `已更新 ${r.fetchedSources} 个来源 · 新收录 ${r.newItems} 条` +
            (r.failed.length ? ' · 失败 ' + r.failed.map((f) => f.name).join('、') : ''),
        );
      } finally {
        if (ctrl.signal.aborted) setStatus('已取消剩余请求，已完成的来源保留。');
        reload((n) => n + 1);
        onCollected();
      }
    });
  const useItem = (item: TrendItem, create: boolean) => run('topic', () => transfer(item, create));
  const active = sources.filter((f) => f.enabled);
  const data = report?.feedId === sourceId ? report : undefined;
  const matches = (data?.items || []).filter((t) =>
    t.title.toLowerCase().includes(keyword.trim().toLowerCase()),
  );
  const visible = matches.filter((t) => filter === 'all' || filter === t.change);
  return (
    <section className="trend-desk" aria-label="榜单趋势">
      <aside>
        <header>
          <strong>采集来源</strong>
          <small>{active.length} 个启用</small>
        </header>
        <div className="trend-sources">
          <button
            type="button"
            className="digest-toggle"
            aria-pressed={digest}
            onClick={() => setDigest(true)}
          >
            <span>48 小时热点</span>
            <small>汇总已启用榜单</small>
          </button>
          {sources.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={!digest && s.id === sourceId}
              onClick={() => {
                setDigest(false);
                select(s.id);
                setAcross(false);
                filterBy('all');
                search('');
              }}
            >
              <span>
                {s.name}
                <small>{!s.enabled ? '停用' : s.lastError ? '失败' : s.itemCount + ' 条'}</small>
              </span>
              <small>{s.lastFetchedAt ? formatDateTime(s.lastFetchedAt) : '尚未采集'}</small>
            </button>
          ))}
        </div>
        <Button disabled={!!busy || !active.length} onClick={() => void refresh(active.map((s) => s.key))}>
          刷新已启用来源
        </Button>
      </aside>
      {digest ? (
        <div className="trend-main">
          <HotspotDigest key={tick} onBack={() => setDigest(false)} />
          {error && <div role="alert">{error}</div>}
          {status && <p role="status">{status}</p>}
          {busy === 'fetch' && <Button onClick={() => request.current?.abort()}>停止刷新</Button>}
        </div>
      ) : (
        <div className="trend-main">
          <header>
            <div>
              <h2>{current?.name || '榜单趋势'}</h2>
              <small>
                {data?.times[0]
                  ? formatDateTime(data.times[0]) + ' · 已保存 ' + data.times.length + ' 次采样'
                  : '等待首次成功采集'}
              </small>
            </div>
            {current && (
              <div className="row">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy}
                  onClick={() =>
                    void run('enable', async () => {
                      await unwrap(api.hotspot.setEnabled({ id: sourceId, enabled: !current.enabled }));
                      reload((n) => n + 1);
                      onCollected();
                    })
                  }
                >
                  {current.enabled ? '停用' : '启用'}
                </Button>
                {busy === 'fetch' ? (
                  <Button onClick={() => request.current?.abort()}>停止刷新</Button>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!!busy || !current.enabled}
                    onClick={() => void refresh([current.key])}
                  >
                    刷新当前来源
                  </Button>
                )}
              </div>
            )}
          </header>
          {error && (
            <div role="alert">
              {error} <Button onClick={() => reload((n) => n + 1)}>重试</Button>
            </div>
          )}
          {status && <p role="status">{status}</p>}
          {current?.lastError && <p className="workflow-note is-warning">上次采集失败 · {current.lastError}</p>}
          <div className="trend-filters">
            {!across &&
              ['all', 'up', 'new', 'back', 'down', 'out'].map((k) => (
                <button
                  className={'chip' + (k === filter ? ' is-on' : '')}
                  key={k}
                  aria-pressed={filter === k}
                  onClick={() => filterBy(k)}
                >
                  {k === 'all' ? '全部' : changes[k as TrendChange]}{' '}
                  {k === 'all' ? matches.length : matches.filter((r) => r.change === k).length}
                </button>
              ))}
            <input
              className="input"
              type="search"
              value={keyword}
              maxLength={100}
              aria-label="筛选榜单"
              placeholder={across ? '输入跨榜关键词' : '筛选标题'}
              onChange={(e) => search(e.target.value)}
            />
            <button
              className={'chip' + (across ? ' is-on' : '')}
              type="button"
              aria-pressed={across}
              onClick={() => setAcross(!across)}
            >
              跨榜查词
            </button>
          </div>
          {across ? (
            keyword.trim() ? (
              <TopicTrace
                key={tick}
                keyword={keyword.trim()}
                onSelect={(id) => {
                  select(id);
                  setAcross(false);
                  filterBy('all');
                  search('');
                }}
              />
            ) : (
              <p role="status">输入关键词，查所有来源保留的标题和历史位置。</p>
            )
          ) : (
            <>
              <small>按该来源返回顺序对比最近两次成功采样。点击柱形查看每次出现的时间和位置。</small>
              <div className="trend-list">
                {!error && data && !visible.length && (
                  <div className="trend-empty">
                    {data.times.length
                      ? '当前条件下没有条目。'
                      : '刷新当前来源后，会把这次结果留作对照。下一次刷新就能看到变化。'}
                  </div>
                )}
                {visible.map((t) => (
                  <div className="trend-row" key={t.id}>
                    <strong>{t.position || '·'}</strong>
                    <span className={'trend-' + t.change}>
                      {changes[t.change]} {Math.abs(t.delta) || ''}
                    </span>
                    <div className="trend-subject">
                      <a href={t.url} target="_blank" rel="noreferrer">
                        {t.title} ↗
                      </a>
                      {t.summary && t.summary !== t.title && <small title={t.summary}>{t.summary}</small>}
                    </div>
                    <PositionHistory item={t} times={data!.times} />
                    <div className="row">
                      {t.platform ? (
                        <>
                          <Button size="sm" disabled={!!busy} onClick={() => void useItem(t, false)}>
                            加入选题
                          </Button>
                          <Button size="sm" disabled={!!busy} onClick={() => void useItem(t, true)}>
                            新建编导项目
                          </Button>
                        </>
                      ) : (
                        <small>仅供浏览</small>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
