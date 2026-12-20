import type { Rank, SyncLine } from '../../shared/contracts/editorial';
import { Btn, date, platforms, useDesk } from './shared';
import './feed.css';

const labels: Record<string, string> = {
  done: '已更新', failed: '更新失败', interrupted: '中断', running: '采集中', queued: '排队中',
};
const roles = { channel: '自有', creator: '对标', news: '热榜' };
const failed = (l: SyncLine) => l.state === 'failed' || l.state === 'interrupted';

export function CollectionPanel({ lines, checked, select, expanded = false }: {
  expanded?: boolean; lines: SyncLine[]; checked: string[]; select: (ids: string[]) => void;
}) {
  const { desk, act, t } = useDesk();
  const running = desk.collection?.running;
  if (!t) return null;
  const ready = lines.filter(l => !l.reason);
  const errors = lines.filter(failed).length;
  const latest = lines.map(l => l.lastSync).filter(Boolean).sort().at(-1);
  const collect = async (syncIds: string[]) => {
    if (await act('sync', { syncIds, confirmed: true })) select([]);
  };
  return <details open={expanded || undefined} className="feed-panel">
    <summary>
      <b>{expanded ? '采集来源' : '数据采集'}</b>
      <span role="status">{running ? '本赛道采集中…' : ready.length + ' 个来源可更新'}</span>
      {!!errors && <strong>{errors} 个未完成</strong>}
      <small>{latest ? '最近更新 ' + date(latest) : '暂无同步记录'}</small>
      <span className="feed-toggle">{checked.length ? '已勾选 ' + checked.length + ' 个来源' : '选择来源'}</span>
    </summary>
    {expanded && !lines.length && <p className="capture-none">没有符合筛选的来源</p>}
    {lines.map(l => <div className="feed-line" key={l.id} data-state={l.state}>

      <label>
        <input type="checkbox" disabled={!!l.reason || running} checked={checked.includes(l.id)}
          onChange={e => select(e.target.checked ? [...checked, l.id] : checked.filter(id => id !== l.id))} />
        <span>{l.name}<small>{platforms[l.platform]} · {roles[l.role]}</small></span>
      </label>
      <div>
        <span className={failed(l) ? 'feed-error' : ''}>{l.reason || labels[l.state || ''] || (l.lastSync ? '已有记录' : '待采集')}</span>
        {!l.reason && l.message && <small>{l.message}</small>}
        {l.lastSync && <small>上次更新 {date(l.lastSync)}</small>}
        {failed(l) && l.updated && <small>尝试于 {date(l.updated)}</small>}
      </div>
      {!l.reason && (expanded || failed(l)) && <Btn disabled={running} onClick={() => void collect([l.id])}>
        {failed(l) ? '重试' : '单独抓取'}
      </Btn>}
    </div>)}
    <div className="feed-end">
      <small>{ready.length ? '只更新勾选的来源，不启动 AI 研究。' : '当前没有可采集的来源，可导入清单或调整来源设置。'}</small>
      {!!ready.length && <>
        <Btn variant="flat" disabled={running} onClick={() => select(checked.length === ready.length ? [] : ready.map(l => l.id))}>
          {checked.length === ready.length ? '取消全选' : '全选可用'}
        </Btn>
        <Btn variant="primary" disabled={running || !checked.length} onClick={() => void collect(checked)}>
          只采集数据{checked.length > 0 && ' · ' + checked.length}
        </Btn>
      </>}
    </div>
  </details>;
}

const change: Record<string,string> = { baseline: '首次记录', new: '新上榜', back: '回榜', same: '持平' };
export function RankRow({ rank }: { rank: Rank }) {
  const worst = Math.max(2, ...rank.history);
  const trend = change[rank.change] || (rank.delta > 0 ? '上升 ' : '下降 ') + Math.abs(rank.delta);
  const title = '历史最高第 ' + rank.best + ' 名，按时间从早到晚 ' + rank.history.map(n => n || '未上榜').join(' → ');
  return <div className="feed-rank" title={title}>
    <b>第 {rank.position} 名</b><span data-change={rank.change}>{trend}</span>
    {rank.history.length > 1 && <svg viewBox="0 0 96 24" role="img" aria-label={title}>
      {rank.history.map((n,i) => {
        const w = 96 / rank.history.length;
        const h = n ? 3 + 20 * (worst - n) / (worst - 1) : 0;
        return <rect key={i} x={w*i} y={24-h} width={w*0.74} height={h} rx="1" />;
      })}
    </svg>}
  </div>;
}
