import { PickEvidence } from '../../features/editorial/ResearchBar';
import { CreatorScope } from '../editorial/CreatorScope';
import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { ToastApi } from '../../components/ui/Toast';
import { errorMessage, unwrap } from '../../lib/api';
import type { CreatorDetailDto, CreatorOverviewDto, CreatorWorkDto } from '../../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../../shared/types';
import type { Metric } from '../../pages/TrackedCreatorsPage';

interface TrackedCreatorDetailsModel {
  listError: string;
  loadingDetail: boolean;
  detail: CreatorDetailDto | null;
  detailError: string;
  setReloadDetail: React.Dispatch<React.SetStateAction<number>>;
  num: (value: number | null) => string;
  works: CreatorWorkDto[];
  busy: string | null;
  hide: (id: string, hidden: boolean, workId?: string | undefined) => Promise<void>;
  saveMeta: (id: string, patch: { category?: string; starred?: boolean; profileUrl?: string }) => Promise<void>;
  setCollect: React.Dispatch<React.SetStateAction<{ id: string; name: string; } | null>>;
  syncWorks: () => Promise<void>;
  importInput: React.RefObject<HTMLInputElement | null>;
  setImportError: React.Dispatch<React.SetStateAction<string>>;
  setPending: React.Dispatch<React.SetStateAction<{ id: string; name: string; file: File; } | null>>;
  setBusy: React.Dispatch<React.SetStateAction<string | null>>;
  setPlatform: React.Dispatch<React.SetStateAction<string>>;
  load: (focus?: string | undefined) => Promise<void>;
  toast: ToastApi;
  notice: { id: string; message: string; } | null;
  selectedId: string | null;
  setNotice: React.Dispatch<React.SetStateAction<{ id: string; message: string; } | null>>;
  tab: "works" | "overview";
  setTab: React.Dispatch<React.SetStateAction<"works" | "overview">>;
  metric: "views" | "likes" | "collects" | "comments";
  setMetric: React.Dispatch<React.SetStateAction<"views" | "likes" | "collects" | "comments">>;
  metrics: { views: string; likes: string; collects: string; comments: string; };
  view: "cards" | "table";
  setView: React.Dispatch<React.SetStateAction<"cards" | "table">>;
  allWorks: CreatorWorkDto[];
  workQuery: string;
  setWorkQuery: React.Dispatch<React.SetStateAction<string>>;
  hiddenWorks: boolean;
  setHiddenWorks: React.Dispatch<React.SetStateAction<boolean>>;
  filtered: CreatorWorkDto[];
  ranked: CreatorWorkDto[];
  limit: number;
  hiddenList: boolean;
  openWork: (id: string) => Promise<void>;
  setLimit: React.Dispatch<React.SetStateAction<number>>;
  overview: CreatorOverviewDto | null;
  maxBar: number;
}

const accessText: Record<CreatorDetailDto['workAccess'], string> = {
  history: '范围外历史账号，可查看已有作品，不同步或导入新作品。',
  hidden: '账号隐藏后停止采集；历史作品仍保留。',
  import: '仅导入作品，当前对标账号不支持同步。',
  'needs-profile': '缺少完整抖音主页链接，暂不能同步；可导入 CSV。',
  sync: '可请求同步已选账号。未登录或同步失败时，可导入 CSV。',
};

export function TrackedCreatorDetails({ model }: { model: TrackedCreatorDetailsModel }) {
  const { listError, loadingDetail, detail, detailError, setReloadDetail, num, works, busy, hide, saveMeta, setCollect, syncWorks, importInput, setImportError, setPending, setBusy, setPlatform, load, toast, notice, selectedId, setNotice, tab, setTab, metric, setMetric, metrics, view, setView, allWorks, workQuery, setWorkQuery, hiddenWorks, setHiddenWorks, filtered, ranked, limit, hiddenList, openWork, setLimit, overview, maxBar } = model;
  const [categoryDraft, setCategoryDraft] = useState('');
  const [profileDraft, setProfileDraft] = useState('');
  const creatorId = detail?.creator.id;
  const creatorCategory = detail?.creator.category ?? '';
  useEffect(() => {
    setCategoryDraft(creatorCategory);
  }, [creatorId, creatorCategory]);
  useEffect(() => {
    setProfileDraft('');
  }, [creatorId]);
  return (
    <section className="creator-detail">
          {listError ? (
            <div className="workflow-note">名单读取失败，请先重试。</div>
          ) : loadingDetail && !detail ? (
            <div className="workflow-note" role="status">
              加载博主作品中…
            </div>
          ) : detailError ? (
            <EmptyState
              icon="users"
              title="读取博主失败"
              description={detailError}
              action={<Button onClick={() => setReloadDetail((n) => n + 1)}>重新读取</Button>}
            />
          ) : detail === null ? (
            <EmptyState
              icon="users"
              title="选择或添加对标博主"
              description="手动建档后可导入作品 CSV；只有完整抖音主页可以请求同步。"
            />
          ) : (
            <>
              {detail.workAccess !== 'history' && detail.workAccess !== 'hidden' &&
                <CreatorScope creator={detail.creator} disabled={!!busy} />}
              <div className="creator-head-card">
                <div className="creator-avatar is-large">{detail.creator.name.slice(0, 1)}</div>
                <div className="creator-head-main">
                  <div className="creator-name is-large">{detail.creator.name}</div>
                  <div className="creator-meta">
                    {CHANNEL_PLATFORM_LABELS[detail.creator.platform] ?? detail.creator.platform} ·
                    粉丝 {num(detail.creator.followers)} · 总赞 {num(detail.creator.totalLikes)} ·
                    平台作品 {num(detail.creator.totalWorks)} · 本地可见 {works.length} 条
                  </div>
                  <div className="text-xs muted">
                    {accessText[detail.workAccess]}
                  </div>
                  {detail.creator.bio.length > 0 ? (
                    <div className="text-xs muted">{detail.creator.bio}</div>
                  ) : null}
                  <div className="creator-meta-editor">
                    <input
                      className="input"
                      aria-label="博主分类"
                      placeholder="分类，如：美妆、数码"
                      value={categoryDraft}
                      disabled={!!busy}
                      onChange={(e) => setCategoryDraft(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!!busy || categoryDraft.trim() === creatorCategory}
                      onClick={() => void saveMeta(detail.creator.id, { category: categoryDraft.trim() })}
                    >
                      保存分类
                    </Button>
                  </div>
                  {detail.workAccess === 'needs-profile' ? (
                    <div className="creator-meta-editor">
                      <input
                        className="input"
                        aria-label="主页链接"
                        placeholder="https://www.douyin.com/user/…"
                        value={profileDraft}
                        disabled={!!busy}
                        onChange={(e) => setProfileDraft(e.target.value)}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!!busy || !profileDraft.trim()}
                        onClick={() => void saveMeta(detail.creator.id, { profileUrl: profileDraft.trim() })}
                      >
                        保存主页链接
                      </Button>
                    </div>
                  ) : null}
                </div>
                <div className="row">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!!busy}
                    onClick={() => void hide(detail.creator.id, !detail.creator.hidden)}
                  >
                    {detail.creator.hidden ? '恢复跟踪' : '隐藏博主'}
                  </Button>
                  {(detail.workAccess === 'sync' || detail.workAccess === 'import' || detail.workAccess === 'needs-profile') && (
                    <>
                      {detail.workAccess === 'sync' && (
                        <Button
                          size="sm"
                          disabled={!!busy}
                          onClick={() =>
                            setCollect({ id: detail.creator.id, name: detail.creator.name })
                          }
                        >
                          采集主页作品
                        </Button>
                      )}
                      {detail.workAccess === 'sync' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={!!busy}
                          onClick={() => void syncWorks()}
                        >
                          {busy === 'sync' ? '同步中…' : '同步作品'}
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => importInput.current?.click()}
                      >
                        {busy === 'import' ? '导入中…' : '导入作品 CSV'}
                      </Button>
                      <input
                        ref={importInput}
                        type="file"
                        accept=".csv,text/csv"
                        hidden
                        data-testid="creator-works-file"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (file) {
                            setImportError('');
                            setPending({ id: detail.creator.id, name: detail.creator.name, file });
                          }
                        }}
                      />{' '}
                    </>
                  )}
                  <Button
                    disabled={!!busy}
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void (async () => {
                        try {
                          if (
                            !window.confirm(
                              `删除「${detail.creator.name}」及其跟踪记录？此操作无法撤销。`,
                            )
                          )
                            return;
                          setBusy('delete');
                          await unwrap(window.mediadesk.creators.delete(detail.creator.id));
                          setPlatform('all');
                          await load();
                          toast.notify('已移除跟踪博主。', 'success');
                        } catch (error) {
                          toast.notify(errorMessage(error), 'error');
                        } finally {
                          setBusy(null);
                        }
                      })();
                    }}
                  >
                    删除
                  </Button>
                </div>
              </div>
              {notice?.id === selectedId && (
                <div className="workflow-note" role="status">
                  {notice.message}
                  <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
                    收起提示
                  </Button>
                </div>
              )}
              <div className="discover-tabs creator-controls">
                <button
                  className={'chip' + (tab === 'works' ? ' is-on' : '')}
                  aria-pressed={tab === 'works'}
                  onClick={() => setTab('works')}
                >
                  作品集合
                </button>
                <button
                  className={'chip' + (tab === 'overview' ? ' is-on' : '')}
                  aria-pressed={tab === 'overview'}
                  onClick={() => setTab('overview')}
                >
                  数据概览
                </button>
                <div className="spacer" />
                <select
                  className="select"
                  aria-label="作品对比指标"
                  value={metric}
                  onChange={(e) => setMetric(e.target.value as Metric)}
                >
                  {Object.entries(metrics).map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
                {tab === 'works' && (
                  <div className="view-toggle">
                    <button
                      className={view === 'cards' ? 'is-active' : ''}
                      aria-pressed={view === 'cards'}
                      onClick={() => setView('cards')}
                    >
                      卡片
                    </button>
                    <button
                      className={view === 'table' ? 'is-active' : ''}
                      aria-pressed={view === 'table'}
                      onClick={() => setView('table')}
                    >
                      表格
                    </button>
                  </div>
                )}
              </div>
              {tab === 'works' ? (
                allWorks.length === 0 ? (
                  <EmptyState
                    icon="film"
                    title="暂无作品"
                    description="可导入带标题的 UTF-8 CSV。缺失指标不会计作 0。"
                  />
                ) : (
                  <>
                    <div className="creator-filters">
                      <input
                        className="input"
                        type="search"
                        aria-label="搜索作品"
                        placeholder="搜标题、作品 ID 或逐字稿"
                        value={workQuery}
                        onChange={(e) => setWorkQuery(e.target.value)}
                      />
                      <button
                        className={'chip' + (!hiddenWorks ? ' is-on' : '')}
                        aria-pressed={!hiddenWorks}
                        onClick={() => setHiddenWorks(false)}
                      >
                        跟踪作品 {works.length}
                      </button>
                      <button
                        className={'chip' + (hiddenWorks ? ' is-on' : '')}
                        aria-pressed={hiddenWorks}
                        onClick={() => setHiddenWorks(true)}
                      >
                        已隐藏作品 {allWorks.length - works.length}
                      </button>
                    </div>
                    {filtered.length === 0 ? (
                      <div className="workflow-note" role="status">
                        {workQuery
                          ? '找不到匹配的作品。'
                          : hiddenWorks
                            ? '没有隐藏的作品。'
                            : '没有可见作品。'}
                        {workQuery ? (
                          <Button size="sm" onClick={() => setWorkQuery('')}>
                            重置作品搜索
                          </Button>
                        ) : (
                          <Button size="sm" onClick={() => setHiddenWorks(!hiddenWorks)}>
                            {hiddenWorks ? '查看跟踪作品' : '查看已隐藏作品'}
                          </Button>
                        )}
                      </div>
                    ) : (
                      <>
                        {view === 'cards' && !hiddenWorks && (
                          <>
                            <div className="section-title">
                              {metrics[metric]} TOP 5 · 仅统计{workQuery ? '搜索结果中' : ''}
                              有数据的作品
                            </div>
                            <div className="creator-top5">
                              {ranked.map((work, i) => (
                                <div key={work.id} className="creator-work-card">
                                  <span className="text-xs muted">
                                    #{i + 1} · {metrics[metric]}
                                  </span>
                                  <div className="creator-rank">{num(work[metric])}</div>
                                  <div className="material-title" title={work.title}>
                                    {work.title}
                                  </div>
                                </div>
                              ))}
                            </div>
                            {!ranked.length && (
                              <p className="text-xs muted">
                                暂无{metrics[metric]}数据，试试其他指标。
                              </p>
                            )}
                          </>
                        )}
                        <div className="section-title">
                          {workQuery ? '筛选结果' : hiddenWorks ? '已隐藏作品' : '全部作品'} ·{' '}
                          {filtered.length}
                        </div>
                        <div
                          className="creator-table"
                          role="region"
                          aria-label="作品明细"
                          tabIndex={0}
                        >
                          <table className="cue-table">
                            <thead>
                              <tr>
                                <th>作品 / 发布时间</th>
                                <th>播放</th>
                                <th>点赞</th>
                                <th>收藏</th>
                                <th>评论</th>
                                <th>管理</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filtered.slice(0, limit).map((work) => (
                                <tr key={work.id} className="creator-record">
                                  <td>
                                    {work.transcript || work.url || work.platformItemId ? (
                                      <details>
                                        <summary>{work.title}</summary>
                                        <div className="text-xs muted">
                                          {work.platformItemId} {work.url}
                                        </div>
                                        <div className="text-sm">{work.transcript}</div>
                                      </details>
                                    ) : (
                                      work.title
                                    )}
                                    <span className="text-xs muted">
                                      {work.publishedAt
                                        ? formatDateTime(work.publishedAt)
                                        : '发布时间未知'}
                                    </span>
                                  </td>
                                  <td>{num(work.views)}</td>
                                  <td>{num(work.likes)}</td>
                                  <td>{num(work.collects)}</td>
                                  <td>{num(work.comments)}</td>
                                  <td>
                                    {!hiddenWorks && <PickEvidence id={"creator:"+work.id} />}
                                    {detail.workAccess !== 'history' && !hiddenList && !hiddenWorks && (
                                      <Button variant="secondary" size="sm" disabled={busy !== null || loadingDetail}
                                        aria-label={'选题拆解：' + work.title} onClick={() => void openWork(work.id)}>
                                        选题拆解
                                      </Button>
                                    )}
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={busy !== null || loadingDetail}
                                      aria-label={
                                        (hiddenWorks ? '恢复作品 ' : '隐藏作品 ') + work.title
                                      }
                                      onClick={() =>
                                        void hide(detail.creator.id, !hiddenWorks, work.id)
                                      }
                                    >
                                      {hiddenWorks ? '恢复' : '隐藏'}
                                    </Button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {filtered.length > limit && (
                          <Button size="sm" onClick={() => setLimit((n) => n + 30)}>
                            显示更多作品（剩 {filtered.length - limit}）
                          </Button>
                        )}
                      </>
                    )}
                  </>
                )
              ) : overview === null ? (
                <div className="text-xs muted">{loadingDetail ? '更新指标中…' : '暂无数据'}</div>
              ) : (
                <>
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <span className="kpi-label">近 30 天发片</span>
                      <span className="kpi-value">{num(overview.last30Count)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">中位数</span>
                      <span className="kpi-value">{num(overview.median)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">2× 爆款阈值</span>
                      <span className="kpi-value">{num(overview.hitThreshold)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="kpi-label">爆款 / 评赞比</span>
                      <span className="kpi-value">
                        {overview.hitThreshold == null ? '—' : overview.hitCount} /{' '}
                        {overview.commentLikeRatio === null ? '—' : `${overview.commentLikeRatio}%`}
                      </span>
                    </div>
                  </div>
                  <div className="section-title">
                    作品{metrics[metric]} · 有效样本 {overview.sampleSize} · 不含隐藏作品
                  </div>
                  <div className="bar-chart">
                    {works.map((work) => {
                      const value = work[metric];
                      const hit =
                        value != null &&
                        overview.hitThreshold !== null &&
                        value >= overview.hitThreshold;
                      return (
                        <div key={work.id} className="bar-row">
                          <span className="bar-label">{work.title.slice(0, 22)}</span>
                          <span
                            className={`bar-fill${hit ? ' is-hit' : ''}`}
                            style={{ width: `${((value ?? 0) / maxBar) * 100}%` }}
                          />
                          <span className="bar-value tabular-nums">
                            {hit ? '爆款 ' : ''}
                            {num(value)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  {overview.hits.length > 0 ? (
                    <>
                      <div className="section-title">爆款清单</div>
                      {overview.hits.map((hit) => (
                        <div key={hit.workId} className="activity-row is-static">
                          <span className="activity-title">{hit.title}</span>
                          <span className="badge is-success">
                            {hit.ratio === null ? '' : `${hit.ratio}×`} · {num(hit.value)}
                          </span>
                        </div>
                      ))}
                    </>
                  ) : null}
                </>
              )}
            </>
          )}
        </section>
  );
}
