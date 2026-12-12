import { useEffect, useState } from 'react';
import type { TimelineDeliveryDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../ui/Button';
import { formatClock, mediaFileUrl } from './useTimeline';
import './deliveries.css';

interface Props {
  projectId: string;
  refreshKey: string;
  unsaved: boolean;
}

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
const sizeLabel = (bytes: number) =>
  bytes < 1048576
    ? Math.max(1, Math.round(bytes / 1024)) + ' KB'
    : (bytes / 1048576).toFixed(1) + ' MB';

export function DeliveryShelf({ projectId, refreshKey, unsaved }: Props) {
  const [result, setResult] = useState<{ key: string; items: TimelineDeliveryDto[] } | null>(null);
  const [retry, setRetry] = useState(0);
  const [problem, setProblem] = useState('');
  const [viewing, setViewing] = useState('');
  const [opening, setOpening] = useState('');
  const [invalid, setInvalid] = useState('');
  const key = JSON.stringify([projectId, refreshKey, retry]);
  useEffect(() => {
    let active = true;
    setProblem('');
    setViewing('');
    setInvalid('');
    void unwrap(window.mediadesk.timeline.deliveries(projectId))
      .then((data) => {
        if (!active) return;
        if (
          data.projectId !== projectId ||
          !Array.isArray(data.items) ||
          data.items.some(
            (item) =>
              item.projectId !== projectId ||
              !/^[a-f0-9]{16}$/.test(item.id) ||
              !['mp4', 'srt'].includes(item.kind) ||
              item.fileName.includes('/') ||
              item.fileName.includes('\\') ||
              !item.fileName.endsWith('.' + item.kind),
          )
        )
          throw new Error('交付记录与项目不符，请重新读取。');
        setResult({ key, items: data.items });
      })
      .catch((error) => {
        if (active) setProblem(errorMessage(error));
      });
    return () => {
      active = false;
    };
  }, [key, projectId]);
  const open = async (id: string) => {
    if (opening) return;
    setOpening(id);
    try {
      await unwrap(window.mediadesk.timeline.openDelivery({ projectId, id }));
    } catch (error) {
      setInvalid(id);
      setProblem(errorMessage(error));
    } finally {
      setOpening('');
    }
  };
  const items = result?.key === key ? result.items : [];
  const latest = items.filter(
    (item, i) => items.findIndex((entry) => entry.kind === item.kind) === i,
  );
  const older = items.filter((item) => !latest.includes(item));
  const entry = (item: TimelineDeliveryDto) => {
    const url =
      mediaFileUrl(projectId, 'exports/' + item.fileName) +
      '?delivery=' +
      encodeURIComponent(item.id);
    const usable = item.available && item.id !== invalid;
    const outdated = !item.current || unsaved;
    const status = !usable
      ? '文件已移动或变更'
      : !item.current
        ? '此前版本'
        : unsaved
          ? '已保存版本'
          : '当前剪辑';
    return (
      <article
        className="cc-delivery"
        data-testid="chatcut-delivery"
        key={item.id}
        data-kind={item.kind}
      >
        <div>
          <b>{item.kind.toUpperCase()}</b>
          <span className={outdated || !usable ? 'cc-delivery-old' : ''}>
            {status} · v{item.revision}
          </span>
        </div>
        <strong>{item.fileName}</strong>
        <small>
          {dateTime.format(new Date(item.createdAt))} · {sizeLabel(item.sizeBytes)} ·{' '}
          {formatClock(item.durationMs)}
          {item.kind === 'mp4' ? (item.burned ? ' · 已烧录' : ' · 未烧录') : ''}
        </small>
        {usable && (
          <>
            <div className="cc-delivery-actions">
              {item.kind === 'mp4' && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={viewing === item.id}
                  aria-label={'预览 ' + item.fileName}
                  onClick={() => setViewing(viewing === item.id ? '' : item.id)}
                >
                  {viewing === item.id ? '收起' : '预览'}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={!!opening}
                aria-label={'打开 ' + item.fileName}
                onClick={() => void open(item.id)}
              >
                {opening === item.id ? '核对中…' : '打开'}
              </Button>
              <a
                className="btn btn-secondary btn-sm"
                download={item.fileName}
                href={url}
                aria-label={'下载 ' + item.fileName}
              >
                下载
              </a>
            </div>
            {item.kind === 'mp4' && viewing === item.id && (
              <video
                controls
                preload="metadata"
                aria-label={'交付预览：' + item.fileName}
                src={url}
                onError={() => {
                  setInvalid(item.id);
                  setProblem('无法预览此成片，请检查文件或重新导出。');
                }}
              />
            )}
          </>
        )}
      </article>
    );
  };
  if (result?.key === key && !items.length && !problem) return null;
  return (
    <section className="cc-deliveries" aria-label="本项目交付记录" data-testid="chatcut-deliveries">
      <header>
        <strong>本项目交付</strong>
        <Button size="sm" variant="ghost" onClick={() => setRetry((n) => n + 1)}>
          刷新记录
        </Button>
      </header>
      {!!problem ? (
        <p role="alert">{problem}</p>
      ) : result?.key !== key ? (
        <small role="status">正在核对文件…</small>
      ) : null}
      {unsaved && !!items.length && <p>修改尚未确认，下面的文件不含本次更改。</p>}
      {latest.map(entry)}
      {!!older.length && (
        <details>
          <summary>查看此前交付（{older.length}）</summary>
          {older.map(entry)}
        </details>
      )}
    </section>
  );
}
