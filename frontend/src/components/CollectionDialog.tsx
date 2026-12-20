import { useEffect, useState } from 'react';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { Icon } from './Icons';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';

export function CollectionDialog({
  id,
  name,
  benchmark = false,
  onClose,
}: {
  id: string;
  name: string;
  benchmark?: boolean;
  onClose: () => void;
}) {
  const { setWorksChannel, setPage } = useApp();
  const [summary, setSummary] = useState<{ at: string; count: number; followers?: number | null } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [followersDaily, setFollowersDaily] = useState<
    Array<{ day: string; total: number; gain: number | null; loss: number | null; source: string }>
  >([]);
  useEffect(() => {
    let active = true;
    unwrap(window.mediadesk.portal.collect(id, benchmark, 'latest'))
      .then((value) => {
        if (active) setSummary({ at: value.at, count: value.rows?.length ?? 0, followers: value.followers ?? null });
      })
      .catch((e) => {
        if (active) setMessage(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [id, benchmark]);
  async function run(action: 'folder' | 'followers') {
    setBusy(true);
    setMessage('');
    try {
      const result = await unwrap(window.mediadesk.portal.collect(id, benchmark, action));
      if (action === 'followers') {
        setFollowersDaily(result.followersDaily ?? []);
        if (!(result.followersDaily?.length))
          setMessage('还没有粉丝日数据；采集一次后自动记录。');
      }
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function openWorks(): void {
    setWorksChannel({ id, name });
    setPage('works');
    onClose();
  }
  return (
    <Modal title={'作品采集 · ' + name} onClose={onClose}>
      {summary?.at && (
        <p className="text-xs muted" role="status">
          最近采集 {new Date(summary.at).toLocaleString()} · {summary.count} 条作品
          {(summary.followers ?? null) !== null ? ' · 总粉丝 ' + summary.followers : ''}
        </p>
      )}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
        {!benchmark && (
          <Button variant="primary" size="sm" onClick={openWorks} data-testid="collect-open-works">
            <Icon name="film" size={13} />
            展开查看作品（封面大图）
          </Button>
        )}
        {summary?.at && <Button size="sm" variant="ghost" onClick={() => void run('folder')}>查看历次采集文件</Button>}
        {!benchmark && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('followers')}>
            查看粉丝趋势
          </Button>
        )}
      </div>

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
    </Modal>
  );
}