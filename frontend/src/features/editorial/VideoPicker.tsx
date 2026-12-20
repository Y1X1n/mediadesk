import { EvidenceRow } from './ResearchBar';
import { useState } from 'react';
import type { ResearchAccount, Source } from '../../shared/contracts/editorial';
import { Btn, useDesk } from './shared';

function VideoGroup({ account, rows, term }: { account: ResearchAccount; rows: Source[]; term: string }) {
  const { act, busy } = useDesk();
  const [order, sort] = useState<'date' | 'likes' | 'shares' | 'views'>('date');
  const [only, filter] = useState(false);
  const [pending, setPending] = useState<string[]>();
  const selected = new Set(pending ?? account.selected);
  const suggested = new Set(account.suggested);
  const visible = rows.filter((row) =>
    (!only || selected.has(row.id)) &&
    (!term || [row.title, row.author, row.text].join(' ').toLocaleLowerCase().includes(term)));
  if (order !== 'date') {
    visible.sort((a,b) => (b[order] ?? -1) - (a[order] ?? -1));
  }
  const save = async (ids: string[]) => {
    setPending(ids);
    try {
      await act('source', { action: 'pickVideos', sourceId: account.id, works: ids });
    } finally {
      setPending(undefined);
    }
  };
  const withoutVisible = () => {
    const shown = new Set(visible.map(m => m.id));
    return account.selected.filter(id => !shown.has(id));
  };
  return (
    <section className="pick-account" aria-label={account.name}>
      <div className="pick-line">
        <strong>{account.name}</strong>
        <span>{account.own ? '自有' : '对标'}</span>
        <span aria-live="polite">{pending ? '保存中' : account.manual ? '手选' : '自动'} · 已选 {selected.size} / {rows.length}</span>
        <div className="stretch" />
        <Btn variant="flat" disabled={!account.manual}
          onClick={() => void act('source', { action: 'autoVideos', sourceId: account.id })}>恢复推荐</Btn>
      </div>
      {!!rows.length && <div className="pick-line">
        <select aria-label={account.name + '作品排序'} value={order}
          onChange={e => sort(e.target.value as typeof order)}>
          <option value="date">最新发布</option>
          <option value="likes">点赞最多</option>
          <option value="shares">分享最多</option>
          <option value="views">播放最多</option>
        </select>
        <Btn variant={only ? 'chosen' : 'flat'} onClick={() => filter(!only)}>{only ? '查看全部' : '只看已选'}</Btn>
        <Btn disabled={!visible.length} onClick={() => void save([...withoutVisible(), ...visible.map(m => m.id)])}>全选当前</Btn>
        <Btn disabled={!visible.some(m => selected.has(m.id))} onClick={() => void save(withoutVisible())}>取消当前</Btn>
      </div>}
      {visible.map(m => (
        <div key={m.id} className="pick-video" data-selected={selected.has(m.id)}>
          <label>
            <input type="checkbox" checked={selected.has(m.id)} disabled={busy}
              aria-label={'选择爆款 ' + m.title} onChange={e => void save(e.target.checked
                ? [...account.selected, m.id] : account.selected.filter(id => id !== m.id))} />
          </label>
          <EvidenceRow m={m} />
          {suggested.has(m.id) && <small>推荐</small>}
        </div>
      ))}
      {!visible.length && <p className="hint">{!rows.length ? '本时段没有可用作品' : only ? '当前没有选中的作品' : '没有匹配的作品'}</p>}
    </section>
  );
}

export function VideoPicker({ platform, account, term }: { platform: string; account: string; term: string }) {
  const { desk, t } = useDesk();
  const board = desk.research;
  if (!board?.accounts.length) return null;
  return <>
    <p className="hint">本赛道共选 {desk.selectedCount} 条，其中 {desk.transcriptCount} 条有原稿。勾选自动保存到本赛道。手选后该账号按你的选择研究，其他账号不变。已选作品超出研究时段后自动跳过。</p>
    {board.accounts.filter(a => (!platform || a.platform === platform) && (!account || a.id === account)).map(a =>
      <VideoGroup key={t?.profile.id + a.id} account={a} term={term} rows={board.rows.filter(m => m.accountId === a.id)} />)}
    {board.notes.map(note => <p className="hint" key={note}>{note}</p>)}
  </>;
}
