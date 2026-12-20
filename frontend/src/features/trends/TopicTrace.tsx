import { useEffect, useState } from 'react';
import { errorMessage, unwrap } from '../../lib/api';
import { formatDateTime, type TopicTrace as Trace } from '../../shared/types';
import { Button } from '../../components/ui/Button';

export function TopicTrace({ keyword, onSelect }: { keyword: string; onSelect: (id: string) => void }) {
  const [rows, setRows] = useState<Trace[]>();
  const [error, setError] = useState('');
  const [tick, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setRows(undefined);
    setError('');
    const token = setTimeout(() => {
      unwrap(window.mediadesk.hotspot.trace(keyword, ctrl.signal))
        .then((list) => {
          if (!ctrl.signal.aborted) setRows(list);
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) setError(errorMessage(e));
        });
    }, 180);
    return () => {
      clearTimeout(token);
      ctrl.abort();
    };
  }, [keyword, tick]);
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <Button size="sm" onClick={() => retry((x) => x + 1)}>
          重试
        </Button>
      </div>
    );
  if (!rows) return <p role="status">查找历史榜单…</p>;
  return (
    <div className="trend-list" aria-label="跨榜记录">
      <p role="status">
        「{keyword}」在 {rows.length} 个来源出现过
      </p>
      <p>
        <small>按标题查找，每个来源保留最近 32 次成功采样。同一次命中多条时，只计一次，取最靠前的位置。</small>
      </p>
      {rows.map((row) => (
        <article key={row.feedId} className="trace-row">
          <div>
            <strong>{row.name}</strong>
            <a href={row.url} target="_blank" rel="noreferrer">
              {row.title} ↗
            </a>
            <small>最近命中　{formatDateTime(row.lastSeen)}</small>
          </div>
          <div>
            命中 {row.matched} / {row.total} 次
            <meter min={0} max={row.total} value={row.matched} aria-label="命中占比" />
          </div>
          <div>
            {row.current ? '本次第 ' + row.current + ' 位' : '本次未出现'}
            <small>最高第 {row.best} 位</small>
          </div>
          <Button size="sm" onClick={() => onSelect(row.feedId)}>
            查看该榜
          </Button>
        </article>
      ))}
    </div>
  );
}
