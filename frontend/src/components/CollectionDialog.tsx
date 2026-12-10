import { useEffect, useState } from 'react';
import type { CollectionRow } from '../shared/types';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { errorMessage, unwrap } from '../lib/api';

export function CollectionDialog({
  id,
  name,
  benchmark = false,
  onClose,
  onSaved,
}: {
  id: string;
  name: string;
  benchmark?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [data, setData] = useState<{
    at: string;
    rows: CollectionRow[];
    followers?: number | null;
  }>({ at: '', rows: [] });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [followersDaily, setFollowersDaily] = useState<
    Array<{ day: string; total: number; gain: number | null; loss: number | null; source: string }>
  >([]);
  const [bridge, setBridge] = useState<{ port: number; token: string } | null>(null);
  useEffect(() => {
    let active = true;
    unwrap(window.mediadesk.portal.bridgeInfo())
      .then((value) => {
        if (active) setBridge(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  async function copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('已复制。');
    } catch {
      setMessage('复制失败，请手动选中文本复制。');
    }
  }
  useEffect(() => {
    let active = true;
    unwrap(window.mediadesk.portal.collect(id, benchmark, 'latest'))
      .then((value) => {
        if (active) setData(value);
      })
      .catch((e) => {
        if (active) setMessage(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [id, benchmark]);
  async function run(action: 'open' | 'capture' | 'folder' | 'followers') {
    setBusy(true);
    setMessage('');
    try {
      const result = await unwrap(window.mediadesk.portal.collect(id, benchmark, action));
      if (action === 'capture') {
        setData(result);
        onSaved();
      } else if (action === 'followers') {
        setFollowersDaily(result.followersDaily ?? []);
        if (!(result.followersDaily?.length))
          setMessage('还没有粉丝日数据。开始采集一次后会自动记录今日粉丝与可回补的历史序列。');
      } else if(action==='open') setMessage('在采集窗口确认登录并打开作品列表，再切回这里点「开始采集」。');
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={'作品采集 · ' + name} onClose={onClose}>
      <p>
        {benchmark
          ? '打开指定博主的公开主页，自动滚动加载全部作品后保存。作品按平台 ID 与全量指标加入该博主的作品列表。'
          : '在独立窗口登录并确认是「' +
            name +
            '」的账号，然后点「开始采集」：程序会自动翻页/滚动加载全部作品并整批落盘，失败不会覆盖上次成功数据。'}
      </p>
      <div className="row">
        <Button disabled={busy} onClick={() => void run('open')}>
          打开采集窗口
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void run('capture')}>
          {busy ? '采集中（自动翻页，请稍候）…' : '开始采集'}
        </Button>
      </div>
      {!benchmark && bridge && (
        <div>
          <p>
            或用 Chrome 扩展采集：在你已登录的创作者后台标签页点扩展采集，数据经本机桥回传到本账号（账号
            ID：{id}）。
          </p>
          <p>
            桥端口：{bridge.port}{' '}
            <Button size="sm" variant="ghost" onClick={() => void copyText(String(bridge.port))}>
              复制端口
            </Button>
          </p>
          <p>
            桥令牌：{bridge.token}{' '}
            <Button size="sm" variant="ghost" onClick={() => void copyText(bridge.token)}>
              复制令牌
            </Button>
          </p>
        </div>
      )}
      {data.at && <Button size="sm" variant="ghost" onClick={()=>void run('folder')}>查看历次采集文件</Button>}
      {!benchmark && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('followers')}>
          查看粉丝趋势
        </Button>
      )}
      {followersDaily.length > 0 && (
        <div>
          <h3>粉丝近 30 天</h3>
          <p>
            {followersDaily
              .slice(0, 14)
              .map((d) => `${d.day} ${d.total.toLocaleString()}${d.source === 'backfill' ? '(补)' : ''}`)
              .join(' · ')}
          </p>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {data.at && (
        <>
          <h3>最近一次采集</h3>
          <p>
            {new Date(data.at).toLocaleString()} · {data.rows.length} 条作品
            {(data.followers ?? null) !== null ? ' · 总粉丝 ' + data.followers : ''}
          </p>
          <div style={{ maxHeight: 300, overflow: 'auto' }}>
            <table>
              <thead>
                <tr>
                  {['作品', '发布时间', '播放', '点赞', '评论', '收藏', '转发'].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.title}</td>
                    <td>{r.publishedAt ? r.publishedAt.slice(0, 10) : '—'}</td>
                    {[r.views, r.likes, r.comments, r.favorites, r.shares].map((v, k) => (
                      <td key={k}>{v ?? '—'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
