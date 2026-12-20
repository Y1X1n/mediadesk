import { EvidenceRow, ResearchBar } from './ResearchBar';
import { CollectionPanel, RankRow } from './CollectionPanel';
import { FeedImport } from './FeedImport';
import { VideoPicker } from './VideoPicker';
import { useState } from 'react';
import { useApp } from '../../state/AppContext';
import { ImportForm } from './Library';
import { AccountComparison } from './AccountComparison';
import { Btn, date, Empty, kinds, platforms, status, Title, useDesk } from './shared';

const sections: Record<string, string> = { accounts: '账号对比', ...kinds, works: '账号新作' };
const hints: Record<string, string> = {
  news: '结合本赛道的关键词查看热点，可点开核对原始链接。',
  works: '按账号筛选自有作品或对标新作。点开可查看发布时间、互动数据和已获取的原文。',
  popular: '可多选。至少 3 条有值时，播放、点赞或分享达到本号对应中位数的 2 倍且中位数大于零，列为推荐。',
};

function ResearchSummary() {
  const { t, go, desk } = useDesk();
  const latest = t?.runs.find((r) => r.flow.id === 'A' && r.state !== 'cancelled');
  const ready = latest?.outputs.topics;
  return (
    <div className="intel-brief">
      <div>
        <strong>{t?.profile.name || '尚未设置赛道'}</strong>
        <p>
          {t && <>近 {t.profile.hours} 小时　·　全赛道取样 {desk.sampleCount} 条　·　</>}
          {latest
            ? '上次研究 ' + date(latest.createdAt) + '　·　' +
              (ready ? (ready.topics?.length ?? 0) + ' 个选题' : status(latest))
            : '暂无研究记录'}
        </p>
      </div>
      <div className="row wrap">
        {latest && <Btn onClick={() => ready ? go('today') : go('flows', latest.id)}>
          {ready ? '查看选题' : '查看进度'}
        </Btn>}
        <Btn onClick={() => go('profile')}>选择研究账号</Btn>
        <Btn variant="flat" onClick={() => go('options')}>{t?.schedule.enabled
          ? '每日 ' + t.schedule.clock + ' 研究'
          : '设置每日研究'}</Btn>
      </div>
    </div>
  );
}

export function Intelligence() {
  const { desk, launch, setPop, reload, t, picks } = useDesk();
  const { setPage } = useApp();
  const {intelTab:kind,setIntelTab:pick} = useDesk();
  const [platform, filter] = useState('');
  const [account, choose] = useState('');
  const [selected, select] = useState<string[]>([]);
  const [order, sort] = useState('');
  const [query, search] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const compare = kind === 'accounts';
  const items = desk.sources.filter((m) => m.kind === kind &&
    (!platform || platform === m.platform) && (!account || account === m.accountId) &&
    (!term || [m.title, m.text, m.summary, m.author].join(' ').toLocaleLowerCase().includes(term)));
  const accounts = desk.research?.accounts ?? [];
  const add = () => setPop({
    title: '导入材料',
    node: <ImportForm kind={compare ? 'works' : kind} approved={false} />,
  });
  const lines = (desk.collection?.lines || []).filter(l => (!platform || platform === l.platform)
    && (!account || account === l.id) && (compare || (kind === 'news') === (l.role === 'news')));
  const checked = lines.filter(l => !l.reason && selected.includes(l.id)).map(l => l.id);
  const sync = lines.some(l => !l.reason) && checked.length === selected.length;
  const ranks = desk.collection?.ranks || {};
  const times = desk.collection?.times || [];
  const tab = (key: string) => { select([]); pick(key); filter(''); choose(''); search(''); sort(''); };
  if (kind === 'news' && order !== 'time') {
    const score = (id: string) => order === 'rise' ? -(ranks[id]?.delta ?? -Infinity) : ranks[id]?.position ?? Infinity;
    items.sort((a,b) => score(a.id) - score(b.id));
  } else if (kind === 'works' && (order === 'likes' || order === 'views' || order === 'shares')) {
    items.sort((a,b) => (b[order] ?? -1) - (a[order] ?? -1));
  } else if (kind !== 'popular') items.sort((a,b) => Date.parse(b.date) - Date.parse(a.date));
  return (
    <div className="content scroll intelligence">
      <Title>
        <Btn onClick={() => setPage('sources')}>数据抓取</Btn>
        <Btn onClick={() => setPop({ title: '导入上游清单', node: <FeedImport initial={kind === 'news' ? 'news' : 'works'}
          trackId={t?.profile.id || ''} onDone={tab} /> })}>导入上游清单</Btn>
        <Btn onClick={add} icon="plus">导入材料</Btn>
        <Btn variant="primary" onClick={() => launch({ flowId: 'A' })}>{picks.length ? '全赛道研究' : '开始研究'}</Btn>
      </Title>
      <ResearchSummary />
      <ResearchBar active={kind} navigate={tab} />
      <div className="tabbar intel-tabs">
        {Object.entries(sections).map(([key, name]) => (
          <button key={key} aria-pressed={kind === key} aria-label={name}
            onClick={() => tab(key)}>
            <span>{name}</span>
            <small aria-hidden="true">{key === 'accounts' ? accounts.length :
              desk.sources.filter((m) => m.kind === key).length}</small>
          </button>
        ))}
      </div>
      <div className="actions">
        <select aria-label="来源筛选" value={platform}
          onChange={(e) => { filter(e.target.value); choose(''); select([]); }}>
          <option value="">全部来源</option>
          {Object.entries(platforms).filter(([k]) => !compare || k !== 'own').map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        {!compare && kind !== 'news' && !!accounts.length &&
          <select aria-label="账号筛选" value={account} onChange={(e) => { choose(e.target.value); select([]); }}>
            <option value="">全部账号</option>
            {accounts.filter((a) => !platform || a.platform === platform).map((a) => (
              <option key={a.id} value={a.id}>{a.own ? '自有' : '对标'} · {a.name}</option>
            ))}
          </select>}
        {kind === 'news' && <select aria-label="热点排序" value={order} onChange={e => sort(e.target.value)}>
          <option value="">榜单排名</option><option value="rise">涨幅优先</option><option value="time">最近时间</option>
        </select>}
        {kind === 'works' && <select aria-label="作品排序" value={order} onChange={e => sort(e.target.value)}>
          <option value="">最新发布</option><option value="views">播放最多</option><option value="likes">点赞最多</option><option value="shares">分享最多</option>
        </select>}
        <div className="stretch" />
        {sync && (
          <Btn icon="redo" disabled={desk.collection?.running} onClick={() => launch({
            sourceId: account || undefined, flowId: 'A', refresh: true, kind: compare ? undefined : kind,
            syncIds: checked.length ? checked : undefined,
          })}>
            {checked.length ? '同步勾选来源并研究' : compare ? '同步并研究' : '同步本栏并研究'}
          </Btn>
        )}
        {kind === 'works' && <Btn onClick={() => setPage('discover')}>发现作品</Btn>}
        {kind === 'popular' && <Btn onClick={() => setPage('radar')}>原稿与拆解</Btn>}
        {kind === 'news' && <Btn onClick={() => setPage('research')}>资料搜索</Btn>}
        <Btn onClick={() => void reload()}>重读数据</Btn>
        {!compare && <Btn onClick={() => setPage(kind === 'news' ? 'news' :
          kind === 'works' ? 'creators' : 'discover')}>
          管理来源
        </Btn>}
      </div>
      <CollectionPanel key={[t?.profile.id,kind,platform,account].join('/')} lines={lines} checked={checked} select={select} />
      {!compare ? <section>
        {kind === 'news' && items.some(m => ranks[m.id]) && <div className="intel-caption">
          <span>抖音热榜 · {date(times[0])}{times.length > 1 && '　对比 ' + date(times[1])}</span>
          <span>{times.length > 1 ? '近 ' + times.length + ' 次采集 · 柱越高排名越靠前' : '首次采集 · 下次更新后可对比排名'}</span>
        </div>}
        <div className="intel-search">
          <p className="hint">{hints[kind]}</p>
          <input type="search" aria-label="搜索当前栏目" value={query}
            placeholder="搜索标题、正文或作者"
            onChange={(e) => search(e.target.value)} />
        </div>
        {kind !== 'popular' && (term || account || platform) && <small>当前显示 {items.length} 条</small>}
        {!!items.length && !!desk.coverage[kind] && <p className="hint">{desk.coverage[kind]}</p>}
        {kind === 'popular' && <VideoPicker platform={platform} account={account} term={term} />}
        {items.filter((m) => kind !== 'popular' || !m.accountId).map((m) => ranks[m.id] ?
          <div className="feed-item" key={m.id}><EvidenceRow m={m} /><RankRow rank={ranks[m.id]} /></div> :
          <EvidenceRow key={m.id} m={m} />)}
        {!items.length && (kind !== 'popular' || !accounts.length) && (
          <Empty title={desk.coverage[kind] || '没有符合筛选的记录'}>
            <Btn onClick={add}>导入{sections[kind]}</Btn>
          </Empty>
        )}
      </section> : <AccountComparison platform={platform} />}
    </div>
  );
}
