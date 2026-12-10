import { Fragment, useEffect, useState } from 'react';
import type { ChannelWorkDto as WorkRow } from '../shared/types';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { errorMessage, unwrap } from '../lib/api';

function num(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toLocaleString('zh-CN');
}

function dateText(value: string | null | undefined): string {
  if (!value) return '—';
  return value.slice(0, 10);
}

export function WorksDetailModal({
  channelId,
  channelName,
  onClose,
}: {
  channelId: string;
  channelName: string;
  onClose: () => void;
}) {
  const [works, setWorks] = useState<WorkRow[]>([]);
  const [keyword, setKeyword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [trend, setTrend] = useState<Record<string, string>>({});

  async function load(nextKeyword: string): Promise<void> {
    setBusy(true);
    setMessage('');
    try {
      const rows = await unwrap(
        window.mediadesk.analytics.listWorks({
          channelId,
          keyword: nextKeyword || undefined,
          limit: 500,
        }),
      );
      setWorks(rows ?? []);
      if (!rows || rows.length === 0) setMessage('暂无已采集作品。先在采集弹窗完成一次采集，作品明细会出现在这里。');
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load('');
    // 只在打开时加载一次即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function showTrend(work: WorkRow): Promise<void> {
    if (!work.platformItemId) return;
    const key = work.platformItemId;
    if (trend[key]) {
      setTrend((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    try {
      const snaps = await unwrap(
        window.mediadesk.analytics.workSnapshots({ channelId, itemId: key }),
      );
      const text = (snaps ?? [])
        .map((s) => `${s.statDate.slice(5)} 播${num(s.views)}`)
        .join(' · ');
      setTrend((prev) => ({ ...prev, [key]: text || '暂无快照' }));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  return (
    <Modal title={`作品明细 · ${channelName}`} onClose={onClose}>
      <div className="row">
        <input
          className="text-input"
          placeholder="搜索作品标题…"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void load(keyword);
          }}
        />
        <Button size="sm" disabled={busy} onClick={() => void load(keyword)}>
          {busy ? '加载中…' : '搜索'}
        </Button>
        <span className="text-xs muted">共 {works.length} 条</span>
      </div>
      {message && <p role="status">{message}</p>}
      <div style={{ maxHeight: 460, overflow: 'auto' }}>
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
              const trendText = work.platformItemId ? trend[work.platformItemId] : undefined;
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
                      <Button size="sm" variant="ghost" onClick={() => void showTrend(work)}>
                        {trendText ? '收起' : '查看'}
                      </Button>
                    </td>
                  </tr>
                  {trendText && (
                    <tr>
                      <td colSpan={8} className="text-xs muted">
                        {trendText}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
