import { EvidenceRow } from './ResearchBar';
import type { ResearchAccount, Source } from '../../shared/contracts/editorial';
import { useApp } from '../../state/AppContext';
import { Glyph } from './Symbol';
import { Btn, date, Empty, platforms, useDesk } from './shared';

function Metric({ label, value, count }: { label: string; value: number | null; count: number }) {
  return (
    <span className="intel-metric">
      <span>{label}</span>
      <strong>{value == null ? '—' : value.toLocaleString('zh-CN')}</strong>
      <small>{count ? count + ' 条有值' : '暂无数据'}</small>
    </span>
  );
}

function AccountRow({ account: a, rows }: { account: ResearchAccount; rows: Source[] }) {
  const ids = new Set(a.selected);
  const picks = rows.filter((r) => ids.has(r.id));
  const rest = rows.filter((r) => !ids.has(r.id));
  return (
    <details className="intel-account">
      <summary>
        <span className="intel-identity">
          <span className={a.own ? 'role own' : 'role'}>{a.own ? '自有' : '对标'}</span>
          <span><strong>{a.name}</strong><small>{platforms[a.platform] || a.platform}</small></span>
        </span>
        <span className="intel-metric">
          <span>时段内作品</span>
          <strong>{a.recent}</strong>
          <small>已选 {picks.length} 条爆款</small>
        </span>
        <Metric label="点赞中位数" value={a.medianLikes} count={a.likeCount} />
        <Metric label="播放中位数" value={a.medianViews} count={a.viewCount} />
        <span className="intel-time">
          <span>{a.latest ? '最新发布 ' + date(a.latest) : '暂无发布时间'}</span>
          <small>{a.lastSync ? '同步 ' + date(a.lastSync) : '未记录同步时间'}</small>
        </span>
        <Glyph name="down" />
      </summary>
      <div className="intel-account-detail">
        <p className="hint">
          库内 {a.total} 条，{a.dated} 条有发布日期。本时段可展开 {rows.length} 条。
        </p>
        {!!picks.length && <>
          <h4>已选爆款 · {picks.length} 条</h4>
          {picks.map(m => <EvidenceRow key={m.id} m={m} />)}
        </>}
        {!!rest.length && <h4>{picks.length ? '其余作品' : '时段内作品'} · 按发布时间</h4>}
        {rest.map((m) => <EvidenceRow key={m.id} m={m} />)}
        {!rows.length && <p>本时段没有可查看的作品，可调整业务资料中的回看时长，或更新账号数据。</p>}
      </div>
    </details>
  );
}

export function AccountComparison({ platform }: { platform: string }) {
  const { desk, go } = useDesk();
  const { setPage } = useApp();
  const research = desk.research;
  const list = research?.accounts ?? [];
  const accounts = list.filter((a) => !platform || a.platform === platform);
  const own = accounts.filter((a) => a.own);
  const peers = accounts.filter((a) => !a.own);
  const available = desk.accounts.length;
  return (
    <section className="intel-comparison">
      <div className="intel-caption">
        <h3>自有 {own.length}　/　对标 {peers.length}</h3>
        <span>全工作区 {available} 个可选账号 · 本赛道展示 {list.length} 个</span>
        {research?.asOf && <span>统计于 {date(research.asOf)}</span>}
      </div>
      {accounts.length ? <>
        <p className="hint">
          对比同一时段发布的作品，不限关键词。只计算有值的记录，展开账号查看明细。跨平台数据口径可能不同。
        </p>
        <div className="intel-accounts">
          <div className="intel-table-head" aria-hidden="true">
            <span>所属账号</span><span>时段内作品</span><span>点赞中位数</span><span>播放中位数</span><span>数据时间</span>
          </div>
          {[...own, ...peers].map((a) => (
            <AccountRow key={a.id} account={a}
              rows={(research?.rows ?? []).filter((m) => m.accountId === a.id)} />
          ))}
        </div>
        {(!own.length || !peers.length) &&
          <p className="hint">当前范围缺少{!own.length ? '自有' : '对标'}账号，暂不能做双方比较。</p>}
      </> : (
        <Empty
          title={list.length ? '该平台没有已选账号' : '当前没有可对比的账号'}
          detail={available
            ? '在业务资料中选择自有账号、对标账号和对应平台。其他赛道的账号不会自动加入。'
            : '可先在我的账号里采集自有作品，或添加对标账号。'}
        >
          {!!available && <Btn onClick={() => go('profile')}>设置研究范围</Btn>}
        </Empty>
      )}
      {research?.notes?.map((s) => <p key={s} className="hint">{s}</p>)}
      <div className="row wrap intel-links">
        <Btn onClick={() => setPage('selfmedia')}>采集自有作品</Btn>
        <Btn onClick={() => setPage('creators')}>管理对标账号</Btn>
        <p className="hint">可在对标账号中管理名单，选择参与本赛道研究的账号。</p>
      </div>
    </section>
  );
}
