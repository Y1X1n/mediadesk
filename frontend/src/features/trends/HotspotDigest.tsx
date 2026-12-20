import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';
import { formatDateTime, type HotspotEvidence, type HotspotReport } from '../../shared/types';
import './hotspot-digest.css';

function ShortlistButton({ item }: { item: HotspotEvidence }) {
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved'>('ready');
  const toast = useToast();
  const save = async () => {
    if (!item.revision || status !== 'ready') return;
    setStatus('saving');
    try {
      const result = await unwrap(window.mediadesk.hotspot.shortlist(item.id, item.revision));
      setStatus('saved');
      toast.notify(result.added ? '已加入今日选题池。' : '这条素材已在今日选题池。', 'success');
    } catch (e) {
      setStatus('ready');
      toast.notify(errorMessage(e), 'error');
    }
  };
  return (
    <Button size="sm" disabled={status !== 'ready'} onClick={() => void save()}>
      {status === 'saved' ? '已加入选题池' : status === 'saving' ? '保存中…' : '加入今日选题池'}
    </Button>
  );
}

export function HotspotDigest({ onBack }: { onBack: () => void }) {
  const [keyword, setKeyword] = useState('');
  const [report, setReport] = useState<HotspotReport>();
  const [error, setError] = useState('');
  const [tick, reload] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setReport(undefined);
    setError('');
    const timer = setTimeout(() => {
      unwrap(window.mediadesk.hotspot.digest(keyword.trim(), ctrl.signal))
        .then((data) => {
          if (!ctrl.signal.aborted) setReport(data);
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) setError(errorMessage(e));
        });
    }, keyword ? 180 : 0);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [keyword, tick]);
  return (
    <>
      <header>
        <div>
          <h2>48 小时热点</h2>
          <small>按上榜时间统计 · 每个榜单保留最近 32 次成功采样</small>
        </div>
        <div className="row">
          <Button size="sm" variant="ghost" onClick={onBack}>返回单榜</Button>
          <Button size="sm" onClick={() => reload((n) => n + 1)}>重读记录</Button>
        </div>
      </header>
      <div className="trend-filters">
        <strong role="status">
          {report && `${report.boards} 个榜有记录 · ${report.total} 组热点 · ${report.multiSource} 组跨平台`}
        </strong>
        <input
          className="input"
          type="search"
          value={keyword}
          maxLength={100}
          placeholder="筛选热点标题"
          aria-label="筛选热点标题"
          onChange={(event) => setKeyword(event.target.value)}
        />
      </div>
      {error && <div role="alert">{error}</div>}
      {!report && !error && <p role="status">读取已保存的榜单…</p>}
      {report && (
        <div className="trend-list digest-list" aria-label="热点汇总">
          <details className="digest-method">
            <summary>截至 {formatDateTime(report.asOf)} · 关注度怎么算</summary>
            同链接或相同长标题归为一组。每个平台只按最近一次上榜计分，刚上榜计 1 分，24 小时后减半。
            跨平台出现仅表示传播范围，仍需核对原始报道。选题池接收视频号、抖音、TikTok 和 X 的有效条目。
          </details>
          {report.issues.map((issue) => <p key={issue}><small>{issue}</small></p>)}
          {report.state === 'empty' && (
            <div className="trend-empty">
              {report.boards ? '没有匹配的标题，试试更短的关键词。' : '近 48 小时没有可用记录。可选择榜单并刷新。'}
            </div>
          )}
          {report.groups.map((group, index) => {
            const first = group.evidence[0];
            const picks = group.evidence.filter((item) => item.revision);
            return (
              <article className="digest-row" key={first.id}>
                <span className="digest-rank">{String(index + 1).padStart(2, '0')}</span>
                <div>
                  <a href={first.url} target="_blank" rel="noreferrer">{group.title} ↗</a>
                  <div className="digest-sources">
                    <strong>{group.sourceCount} 个平台</strong>
                    {group.evidence.map((item) => (
                      <span key={item.boardId}>{item.board} · 第 {item.position} 位</span>
                    ))}
                  </div>
                  <details>
                    <summary>核对上榜记录 · {formatDateTime(first.observedAt)}</summary>
                    {group.evidence.map((item) => (
                      <div key={item.boardId} className="digest-hit">
                        <small>{item.board} · {formatDateTime(item.observedAt)} · 第 {item.position} 位</small>
                        <a href={item.url} target="_blank" rel="noreferrer">{item.title} ↗</a>
                        {item.summary && item.summary !== item.title && <p>{item.summary}</p>}
                        {picks.length > 1 && item.revision && <ShortlistButton item={item} />}
                      </div>
                    ))}
                  </details>
                </div>
                <div className="digest-action">
                  <span>关注度 <strong>{group.heat.toFixed(2)}</strong></span>
                  {picks.length === 1 ? (
                    <>
                      <small>{picks[0].board}</small>
                      <ShortlistButton item={picks[0]} />
                    </>
                  ) : (
                    <small>{picks.length ? '展开记录选择素材' : '仅供浏览'}</small>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
