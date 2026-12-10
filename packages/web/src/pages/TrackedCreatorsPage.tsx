import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CompareResultDto,
  ComparisonMatrixDto,
  CopyFrameworkDto,
  CreatorDto,
  CreatorOverviewDto,
  CreatorWorkDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { api, errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';
import { FrameworkComposer } from '../components/FrameworkComposer';
import { useApp } from '../state/AppContext';

function num(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

const PLATFORMS = ['douyin', 'xiaohongshu', 'bilibili', 'youtube'];

export function TrackedCreatorsPage(): ReactNode {
  const toast = useToast();
  const { accounts, openShortCopy } = useApp();
  const [mode, setMode] = useState<'browse' | 'compare'>('browse');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<ComparisonMatrixDto | null>(null);
  const [compareResult, setCompareResult] = useState<CompareResultDto | null>(null);
  const [compareBusy, setCompareBusy] = useState<'matrix' | 'report' | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [compareAccountId, setCompareAccountId] = useState<string>('');
  const [frameworks, setFrameworks] = useState<CopyFrameworkDto[]>([]);
  const [composeTopic, setComposeTopic] = useState<{ title: string; frameworkId: string } | null>(
    null,
  );
  const [creators, setCreators] = useState<CreatorDto[]>([]);
  const [platform, setPlatform] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    creator: CreatorDto;
    works: CreatorWorkDto[];
    overview: CreatorOverviewDto;
  } | null>(null);
  const [tab, setTab] = useState<'works' | 'overview'>('works');
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [metric, setMetric] = useState('views');
  const [busy, setBusy] = useState<string | null>(null);
  const [showUrl, setShowUrl] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPlatform, setManualPlatform] = useState('douyin');
  const [manualFollowers, setManualFollowers] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await unwrap(api.creators.list(platform === 'all' ? undefined : platform));
      setCreators(list);
      setSelectedId((current) =>
        current !== null && list.some((c) => c.id === current) ? current : (list[0]?.id ?? null),
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [platform, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void (async () => {
      try {
        setFrameworks(await unwrap(apiV6.frameworks.list()));
      } catch {
        setFrameworks([]);
      }
    })();
  }, []);

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    void (async () => {
      try {
        setDetail(await unwrap(api.creators.detail(selectedId, metric)));
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      }
    })();
  }, [selectedId, metric, toast]);

  const addFromUrl = async (): Promise<void> => {
    setBusy('url');
    try {
      const result = await unwrap(api.creators.addFromUrl(urlInput.trim()));
      setShowUrl(false);
      setUrlInput('');
      await load();
      setSelectedId(result.creator.id);
      if (result.syncError !== null)
        toast.notify(`已添加博主，但作品同步失败：${result.syncError}`, 'info');
      else toast.notify('已添加博主并同步作品。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const addManual = async (): Promise<void> => {
    try {
      const creator = await unwrap(
        api.creators.addManual({
          platform: manualPlatform,
          name: manualName,
          ...(manualFollowers.trim().length === 0 ? {} : { followers: Number(manualFollowers) }),
        }),
      );
      setShowManual(false);
      setManualName('');
      setManualFollowers('');
      await load();
      setSelectedId(creator.id);
      toast.notify('已手动添加对标博主。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const syncWorks = async (): Promise<void> => {
    if (selectedId === null) return;
    setBusy('sync');
    try {
      const result = await unwrap(apiV6.creators.syncCdp(selectedId));
      setDetail(await unwrap(api.creators.detail(selectedId, metric)));
      toast.notify(
        `CDP 采集 ${result.synced} 条作品，新增 ${result.inserted} 条（${result.source}）。`,
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const importWorks = async (): Promise<void> => {
    if (selectedId === null) return;
    setBusy('import');
    try {
      const result = await unwrap(api.creators.importWorksCsv(selectedId));
      if (result === null) return;
      setDetail(await unwrap(api.creators.detail(selectedId, metric)));
      toast.notify(
        `导入 ${result.rows} 行，新增 ${result.inserted} 条，失败 ${result.failed} 行。`,
        'success',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleCompareId = (id: string): void => {
    setMatrix(null);
    setCompareResult(null);
    setCompareError(null);
    setCompareIds((current) => {
      if (current.includes(id)) {
        return current.filter((value) => value !== id);
      }
      if (current.length >= 5) {
        toast.notify('最多勾选 5 个对标账号。', 'info');
        return current;
      }
      return [...current, id];
    });
  };

  const runMatrix = async (): Promise<void> => {
    setCompareBusy('matrix');
    setCompareError(null);
    try {
      setMatrix(await unwrap(apiV6.benchmark.matrix(compareIds)));
    } catch (error) {
      setCompareError(errorMessage(error));
    } finally {
      setCompareBusy(null);
    }
  };

  const runCompare = async (): Promise<void> => {
    setCompareBusy('report');
    setCompareError(null);
    try {
      const computed = await unwrap(apiV6.benchmark.matrix(compareIds));
      setMatrix(computed);
      const result = await unwrap(
        apiV6.benchmark.compare(compareIds, compareAccountId.length > 0 ? compareAccountId : null),
      );
      setMatrix(result.matrix);
      setCompareResult(result);
    } catch (error) {
      setCompareError(errorMessage(error));
    } finally {
      setCompareBusy(null);
    }
  };

  const overview = detail?.overview ?? null;
  const works = detail?.works ?? [];
  const maxBar = Math.max(1, ...works.map((w) => w[metric as 'views'] ?? 0));

  const renderComparePanel = (): ReactNode => {
    const best = matrix?.best ?? null;
    const bestClass = (key: keyof NonNullable<typeof best>, creatorId: string): string =>
      best !== null && best[key] === creatorId ? ' is-best' : '';
    return (
      <div className="compare-panel" data-testid="benchmark-compare">
        <div className="compare-select-card">
          <div className="compare-head">
            <div>
              <div className="section-title" style={{ marginTop: 0 }}>
                勾选 2–5 个对标账号
              </div>
              <div className="text-xs muted">
                可跨平台；量化矩阵完全由本地入库样本计算，缺失值显示 —。
              </div>
            </div>
            <div className="row">
              <select
                className="select"
                style={{ width: 190 }}
                value={compareAccountId}
                onChange={(e) => setCompareAccountId(e.target.value)}
              >
                <option value="">不指定我方人设</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    按「{account.name}」人设分析
                  </option>
                ))}
              </select>
              <Button
                variant="secondary"
                size="sm"
                data-testid="benchmark-matrix"
                disabled={compareIds.length < 2 || compareBusy !== null}
                onClick={() => void runMatrix()}
              >
                {compareBusy === 'matrix' ? '计算中…' : '量化对比矩阵'}
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="benchmark-run"
                disabled={compareIds.length < 2 || compareBusy !== null}
                onClick={() => void runCompare()}
              >
                {compareBusy === 'report' ? 'pi 诊断中…' : '横向对比 + AI 蓝海报告'}
              </Button>
            </div>
          </div>
          <div className="compare-account-grid">
            {creators.map((creator) => {
              const checked = compareIds.includes(creator.id);
              return (
                <button
                  key={creator.id}
                  type="button"
                  data-testid={`compare-pick-${creator.id}`}
                  className={`compare-account-chip${checked ? ' is-on' : ''}`}
                  onClick={() => toggleCompareId(creator.id)}
                >
                  <span className="compare-check">{checked ? '✓' : ''}</span>
                  <span className="creator-avatar">{creator.name.slice(0, 1)}</span>
                  <span className="compare-account-main">
                    <strong>{creator.name}</strong>
                    <span>
                      {CHANNEL_PLATFORM_LABELS[creator.platform] ?? creator.platform} · 粉丝{' '}
                      {num(creator.followers)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="text-xs muted">已选 {compareIds.length} / 5。少于 2 个无法对比。</div>
        </div>

        {compareError === null ? null : (
          <div className="compare-error" role="alert">
            AI 报告未生成：{compareError}
          </div>
        )}

        {matrix === null ? (
          <EmptyState
            icon="chart"
            title="先算一张确定性对比矩阵"
            description="勾选 2–5 个账号后点「量化对比矩阵」，即可看到粉丝体量、样本数、月更、点赞中位数、2× 爆款率、评赞比与 Top 1 爆款标题。"
          />
        ) : (
          <div className="compare-matrix-card">
            <div className="section-title" style={{ marginTop: 0 }}>
              多账号横向对比矩阵
            </div>
            <div className="table-scroll">
              <table className="compare-matrix" data-testid="compare-matrix">
                <thead>
                  <tr>
                    <th>账号</th>
                    <th>平台</th>
                    <th>粉丝体量</th>
                    <th>入库样本</th>
                    <th>近 30 天更新</th>
                    <th>点赞中位数</th>
                    <th>≥2× 爆款率</th>
                    <th>评赞比</th>
                    <th>Top 1 爆款标题</th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.rows.map((row) => (
                    <tr key={row.creatorId}>
                      <td className="compare-name">{row.name}</td>
                      <td>{CHANNEL_PLATFORM_LABELS[row.platform] ?? row.platform}</td>
                      <td className={`tabular-nums${bestClass('followers', row.creatorId)}`}>
                        {num(row.followers)}
                      </td>
                      <td className={`tabular-nums${bestClass('sampleSize', row.creatorId)}`}>
                        {row.sampleSize}
                      </td>
                      <td className={`tabular-nums${bestClass('monthlyCount', row.creatorId)}`}>
                        {row.monthlyCount === null ? '—' : `${row.monthlyCount} 条`}
                      </td>
                      <td className={`tabular-nums${bestClass('medianLikes', row.creatorId)}`}>
                        {num(row.medianLikes)}
                      </td>
                      <td className={`tabular-nums${bestClass('hitRate', row.creatorId)}`}>
                        {row.hitRate === null ? '—' : `${row.hitRate}%`}
                      </td>
                      <td className={`tabular-nums${bestClass('commentLikeRatio', row.creatorId)}`}>
                        {row.commentLikeRatio === null ? '—' : `${row.commentLikeRatio}%`}
                      </td>
                      <td className="compare-top-title">{row.topHitTitle ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-xs muted">
              绿底为该列最高值；爆款定义为点赞 ≥ 2× 点赞中位数。缺失指标绝不补 0。
            </div>
          </div>
        )}

        {compareResult === null ? null : (
          <div className="compare-report" data-testid="benchmark-report">
            <div className="compare-report-grid">
              <section className="compare-report-card">
                <h4>赛道共性爆款规律</h4>
                <ul>
                  {compareResult.report.commonPatterns.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
              <section className="compare-report-card">
                <h4>每个对标号的护城河</h4>
                {compareResult.report.eachCreatorEdge.map((edge) => (
                  <div key={edge.creatorId} className="compare-edge">
                    <strong>{edge.name}</strong>
                    <p>{edge.moat}</p>
                    <div className="text-xs">
                      <span className="badge is-success">可抄</span> {edge.copyable.join('、')}
                    </div>
                    <div className="text-xs">
                      <span className="badge is-danger">不可抄</span> {edge.notCopyable.join('、')}
                    </div>
                  </div>
                ))}
              </section>
            </div>
            <section className="compare-report-card">
              <h4>赛道蓝海空白</h4>
              <div className="compare-gaps">
                {compareResult.report.blueOceanGaps.map((gap) => (
                  <div key={gap.gap} className="compare-gap">
                    <strong>{gap.gap}</strong>
                    <span className="text-xs muted">证据：{gap.evidence}</span>
                    <span className="text-xs">切口：{gap.angle}</span>
                  </div>
                ))}
              </div>
            </section>
            <section className="compare-report-card">
              <h4>5 个可直接开拍的差异化选题</h4>
              <div className="compare-topics">
                {compareResult.report.actionableTopics.map((topic) => (
                  <div key={topic.title} className="compare-topic">
                    <div className="material-title">{topic.title}</div>
                    <div className="text-xs muted">切入角：{topic.angle}</div>
                    <div className="text-xs">{topic.whyItWorks}</div>
                    <div className="framework-constraints">
                      <span className="badge is-neutral">
                        推荐框架：
                        {frameworks.find((item) => item.id === topic.frameworkId)?.name ??
                          topic.frameworkId}
                      </span>
                      {topic.factHints.map((hint) => (
                        <span key={hint} className="badge is-warning">
                          {hint}
                        </span>
                      ))}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!frameworks.some((item) => item.id === topic.frameworkId)}
                      onClick={() =>
                        setComposeTopic({ title: topic.title, frameworkId: topic.frameworkId })
                      }
                    >
                      套推荐框架开写 →
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="page-creators"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="对标账号分析"
        subtitle="Chromium CDP 低频抓公开主页 + 单号量化 + 多账号横向对比与赛道蓝海"
        actions={
          <>
            <div className="view-toggle">
              <button
                type="button"
                className={mode === 'browse' ? 'is-active' : ''}
                onClick={() => setMode('browse')}
              >
                账号档案
              </button>
              <button
                type="button"
                data-testid="benchmark-mode"
                className={mode === 'compare' ? 'is-active' : ''}
                onClick={() => setMode('compare')}
              >
                横向对比矩阵
              </button>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setShowManual(true)}>
              手动添加
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="creators-add-url"
              onClick={() => setShowUrl(true)}
            >
              CDP 抓取主页
            </Button>
          </>
        }
      />
      {mode === 'browse' ? (
        <div
          className="page-canvas"
          style={{ display: 'flex', minHeight: 0, padding: '4px 24px 24px' }}
        >
          <aside className="creator-list">
            <div className="discover-tabs" style={{ padding: '6px 0 10px' }}>
              <button
                type="button"
                className={`chip${platform === 'all' ? ' is-on' : ''}`}
                onClick={() => setPlatform('all')}
              >
                全部
              </button>
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`chip${platform === p ? ' is-on' : ''}`}
                  onClick={() => setPlatform(p)}
                >
                  {CHANNEL_PLATFORM_LABELS[p] ?? p}
                </button>
              ))}
            </div>
            {creators.length === 0 ? (
              <div className="text-xs muted">还没有跟踪博主。</div>
            ) : (
              creators.map((creator) => (
                <button
                  key={creator.id}
                  type="button"
                  className={`creator-item${creator.id === selectedId ? ' is-active' : ''}`}
                  onClick={() => setSelectedId(creator.id)}
                >
                  <span className="creator-avatar">{creator.name.slice(0, 1)}</span>
                  <span className="creator-item-main">
                    <span className="creator-name">{creator.name}</span>
                    <span className="creator-meta">
                      {CHANNEL_PLATFORM_LABELS[creator.platform] ?? creator.platform} · 粉丝{' '}
                      {num(creator.followers)}
                    </span>
                  </span>
                </button>
              ))
            )}
          </aside>
          <section className="creator-detail">
            {detail === null ? (
              <EmptyState
                icon="users"
                title="选择或添加对标博主"
                description="支持 B 站/YouTube 主页链接解析与手动录入；作品可用 CSV 导入，缺失指标显示 —。"
              />
            ) : (
              <>
                <div className="creator-head-card">
                  <div className="creator-avatar is-large">{detail.creator.name.slice(0, 1)}</div>
                  <div className="creator-head-main">
                    <div className="creator-name is-large">{detail.creator.name}</div>
                    <div className="creator-meta">
                      {CHANNEL_PLATFORM_LABELS[detail.creator.platform] ?? detail.creator.platform}{' '}
                      · 粉丝 {num(detail.creator.followers)} · 总赞 {num(detail.creator.totalLikes)}{' '}
                      · 作品 {num(detail.creator.totalWorks)}
                    </div>
                    {detail.creator.bio.length > 0 ? (
                      <div className="text-xs muted">{detail.creator.bio}</div>
                    ) : null}
                  </div>
                  <div className="row">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy === 'sync'}
                      onClick={() => void syncWorks()}
                    >
                      {busy === 'sync' ? '同步中…' : '同步作品'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy === 'import'}
                      onClick={() => void importWorks()}
                    >
                      导入作品 CSV
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void (async () => {
                          try {
                            await unwrap(api.creators.delete(detail.creator.id));
                            await load();
                          } catch (error) {
                            toast.notify(errorMessage(error), 'error');
                          }
                        })();
                      }}
                    >
                      删除
                    </Button>
                  </div>
                </div>
                <div className="discover-tabs">
                  <button
                    type="button"
                    className={`chip${tab === 'works' ? ' is-on' : ''}`}
                    onClick={() => setTab('works')}
                  >
                    作品集合
                  </button>
                  <button
                    type="button"
                    className={`chip${tab === 'overview' ? ' is-on' : ''}`}
                    onClick={() => setTab('overview')}
                  >
                    数据概览
                  </button>
                  <div className="spacer" />
                  {tab === 'works' ? (
                    <div className="view-toggle">
                      <button
                        type="button"
                        className={view === 'cards' ? 'is-active' : ''}
                        onClick={() => setView('cards')}
                      >
                        卡片
                      </button>
                      <button
                        type="button"
                        className={view === 'table' ? 'is-active' : ''}
                        onClick={() => setView('table')}
                      >
                        表格
                      </button>
                    </div>
                  ) : (
                    <select
                      className="select"
                      style={{ width: 130, height: 28 }}
                      value={metric}
                      onChange={(e) => setMetric(e.target.value)}
                    >
                      <option value="views">播放</option>
                      <option value="likes">点赞</option>
                      <option value="collects">收藏</option>
                      <option value="comments">评论</option>
                    </select>
                  )}
                </div>
                {tab === 'works' ? (
                  works.length === 0 ? (
                    <EmptyState
                      icon="film"
                      title="暂无作品"
                      description="点「同步作品」或导入作品 CSV。"
                    />
                  ) : view === 'cards' ? (
                    <>
                      <div className="section-title">TOP 5 作品</div>
                      <div className="creator-top5">
                        {works.slice(0, 5).map((work) => (
                          <div key={work.id} className="creator-work-card">
                            <div className="material-title">{work.title}</div>
                            <div className="material-meta">
                              <span>播放 {num(work.views)}</span>
                              <span>赞 {num(work.likes)}</span>
                              <span>藏 {num(work.collects)}</span>
                            </div>
                            <div className="text-xs muted">
                              {work.publishedAt === null
                                ? '发布时间未知'
                                : formatDateTime(work.publishedAt)}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="section-title">全部作品 · {works.length}</div>
                      <div className="creator-table">
                        {[...works].slice(0, 30).map((work) => (
                          <div key={work.id} className="creator-table-row">
                            <span className="material-title">{work.title}</span>
                            <span>{num(work.views)}</span>
                            <span>{num(work.likes)}</span>
                            <span>{num(work.collects)}</span>
                            <span>{num(work.comments)}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <table className="cue-table">
                      <thead>
                        <tr>
                          <th>标题</th>
                          <th>播放</th>
                          <th>点赞</th>
                          <th>收藏</th>
                          <th>评论</th>
                          <th>发布时间</th>
                        </tr>
                      </thead>
                      <tbody>
                        {works.map((work) => (
                          <tr key={work.id}>
                            <td>{work.title}</td>
                            <td>{num(work.views)}</td>
                            <td>{num(work.likes)}</td>
                            <td>{num(work.collects)}</td>
                            <td>{num(work.comments)}</td>
                            <td>
                              {work.publishedAt === null ? '—' : formatDateTime(work.publishedAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : overview === null ? (
                  <div className="text-xs muted">暂无数据</div>
                ) : (
                  <>
                    <div className="kpi-grid">
                      <div className="kpi-card">
                        <span className="kpi-label">近 30 天发片</span>
                        <span className="kpi-value">{overview.last30Count}</span>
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
                          {overview.hitCount} /{' '}
                          {overview.commentLikeRatio === null
                            ? '—'
                            : `${overview.commentLikeRatio}%`}
                        </span>
                      </div>
                    </div>
                    <div className="section-title">作品 {metric} 与 2× 阈值（绿色为爆款）</div>
                    <div className="bar-chart">
                      {works.map((work) => {
                        const value = work[metric as 'views'] ?? 0;
                        const hit =
                          overview.hitThreshold !== null && value >= overview.hitThreshold;
                        return (
                          <div key={work.id} className="bar-row">
                            <span className="bar-label">{work.title.slice(0, 22)}</span>
                            <span
                              className={`bar-fill${hit ? ' is-hit' : ''}`}
                              style={{ width: `${Math.max(2, (value / maxBar) * 100)}%` }}
                            />
                            <span className="bar-value tabular-nums">{num(value)}</span>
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
        </div>
      ) : (
        <div className="page-canvas" style={{ padding: '4px 24px 24px', overflow: 'auto' }}>
          {renderComparePanel()}
        </div>
      )}

      {showUrl ? (
        <Modal
          title="主页链接解析"
          onClose={() => setShowUrl(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowUrl(false)}>
                取消
              </Button>
              <Button variant="primary" disabled={busy === 'url'} onClick={() => void addFromUrl()}>
                {busy === 'url' ? '解析中…' : '解析并添加'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label className="field-label">
              抖音 / 小红书 / B 站 / YouTube 主页链接（或分享口令）
            </label>
            <input
              className="input"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://space.bilibili.com/..."
            />
          </div>
          <div className="field-hint">
            使用隔离专用 Chromium 低频读取公开主页；遇到登录墙/验证码会返回
            needs_human_action，绝不绕过。采集失败可用作品 CSV 补录。
          </div>
        </Modal>
      ) : null}

      {showManual ? (
        <Modal
          title="手动添加对标博主"
          onClose={() => setShowManual(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowManual(false)}>
                取消
              </Button>
              <Button variant="primary" onClick={() => void addManual()}>
                添加
              </Button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field">
              <label className="field-label">平台</label>
              <select
                className="select"
                value={manualPlatform}
                onChange={(e) => setManualPlatform(e.target.value)}
              >
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {CHANNEL_PLATFORM_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label">名称</label>
              <input
                className="input"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label className="field-label">粉丝（可选，未知留空 → —）</label>
            <input
              className="input"
              value={manualFollowers}
              onChange={(e) => setManualFollowers(e.target.value)}
            />
          </div>
        </Modal>
      ) : null}

      {composeTopic === null ? null : (
        <FrameworkComposer
          frameworks={frameworks}
          initialFrameworkId={composeTopic.frameworkId}
          projectTitle={composeTopic.title}
          onClose={() => setComposeTopic(null)}
          onDone={(projectId) => {
            setComposeTopic(null);
            openShortCopy(projectId);
          }}
        />
      )}
    </div>
  );
}
