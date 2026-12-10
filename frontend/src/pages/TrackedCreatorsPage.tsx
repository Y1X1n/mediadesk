import { CollectionDialog } from '../components/CollectionDialog';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  BenchmarkComparisonDto,
  ComparisonMatrixDto,
  ComparisonReportDto,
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
import { errorMessage, unwrap } from '../lib/api';

function num(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

const PLATFORMS = ['douyin', 'xiaohongshu', 'bilibili', 'youtube'];

export function TrackedCreatorsPage(): ReactNode {
  const toast = useToast();
  const [collect, setCollect] = useState<{ id: string; name: string } | null>(null);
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
  const [manualProfile, setManualProfile] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPlatform, setManualPlatform] = useState('douyin');
  const [manualFollowers, setManualFollowers] = useState('');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareMatrix, setCompareMatrix] = useState<ComparisonMatrixDto | null>(null);
  const [compareReport, setCompareReport] = useState<ComparisonReportDto | null>(null);
  const [comparisons, setComparisons] = useState<BenchmarkComparisonDto[]>([]);

  const load = useCallback(async () => {
    try {
      const list = await unwrap(
        window.mediadesk.creators.list(platform === 'all' ? undefined : platform),
      );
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
    if (selectedId === null) {
      setDetail(null);
      return;
    }
    void (async () => {
      try {
        setDetail(await unwrap(window.mediadesk.creators.detail(selectedId, metric)));
      } catch (error) {
        toast.notify(errorMessage(error), 'error');
      }
    })();
  }, [selectedId, metric, toast]);

  const addFromUrl = async (): Promise<void> => {
    setBusy('url');
    try {
      const result = await unwrap(window.mediadesk.creators.addFromUrl(urlInput.trim()));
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
        window.mediadesk.creators.addManual({
          platform: manualPlatform,
          name: manualName,
          ...(manualPlatform === 'douyin' && manualProfile.trim()
            ? { profileUrl: manualProfile.trim() }
            : {}),
          ...(manualFollowers.trim().length === 0 ? {} : { followers: Number(manualFollowers) }),
        }),
      );
      setShowManual(false);
      setManualName('');
      setManualProfile('');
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
      const result = await unwrap(window.mediadesk.creators.syncWorks(selectedId));
      setDetail(await unwrap(window.mediadesk.creators.detail(selectedId, metric)));
      toast.notify(`同步 ${result.synced} 条作品，新增 ${result.inserted} 条。`, 'success');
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
      const result = await unwrap(window.mediadesk.creators.importWorksCsv(selectedId));
      if (result === null) return;
      setDetail(await unwrap(window.mediadesk.creators.detail(selectedId, metric)));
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

  const toggleCompare = (creatorID: string): void => {
    setCompareIds((prev) =>
      prev.includes(creatorID) ? prev.filter((id) => id !== creatorID) : [...prev, creatorID],
    );
  };

  const openCompare = async (): Promise<void> => {
    setCompareOpen(true);
    setCompareReport(null);
    try {
      const [matrix, history] = await Promise.all([
        unwrap(window.mediadesk.benchmark.matrix(compareIds)),
        unwrap(window.mediadesk.benchmark.comparisons()),
      ]);
      setCompareMatrix(matrix);
      setComparisons(history);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const runCompare = async (): Promise<void> => {
    setBusy('compare');
    try {
      const result = await unwrap(window.mediadesk.benchmark.compare({ creatorIds: compareIds }));
      setCompareMatrix(result.matrix);
      setCompareReport(result.report);
      setComparisons(await unwrap(window.mediadesk.benchmark.comparisons()));
      toast.notify('横向对比报告已生成并保存。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const overview = detail?.overview ?? null;
  const works = detail?.works ?? [];
  const maxBar = Math.max(1, ...works.map((w) => w[metric as 'views'] ?? 0));

  return (
    <div
      data-testid="page-creators"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      {collect && (
        <CollectionDialog
          {...collect}
          benchmark={true}
          onClose={() => setCollect(null)}
          onSaved={() => {
            if (selectedId)
              void unwrap(window.mediadesk.creators.detail(selectedId, metric))
                .then(setDetail)
                .catch((e) => toast.notify(errorMessage(e), 'error'));
          }}
        />
      )}
      <PageHeader
        title="跟踪对标博主"
        subtitle="Master-Detail 作品集合、2× 爆款判定与评赞比"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowManual(true)}>
              手动添加
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="creators-compare"
              disabled={compareIds.length < 2}
              onClick={() => void openCompare()}
            >
              横向对比（{compareIds.length}/5）
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="creators-add-url"
              onClick={() => setShowUrl(true)}
            >
              主页链接解析
            </Button>
          </>
        }
      />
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
                <input
                  type="checkbox"
                  aria-label={`勾选 ${creator.name} 参与横向对比`}
                  checked={compareIds.includes(creator.id)}
                  onChange={() => toggleCompare(creator.id)}
                  onClick={(event) => event.stopPropagation()}
                />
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
                    {CHANNEL_PLATFORM_LABELS[detail.creator.platform] ?? detail.creator.platform} ·
                    粉丝 {num(detail.creator.followers)} · 总赞 {num(detail.creator.totalLikes)} ·
                    作品 {num(detail.creator.totalWorks)}
                  </div>
                  {detail.creator.bio.length > 0 ? (
                    <div className="text-xs muted">{detail.creator.bio}</div>
                  ) : null}
                </div>
                <div className="row">
                  {detail.creator.platform === 'douyin' && (
                    <Button
                      size="sm"
                      onClick={() =>
                        setCollect({ id: detail.creator.id, name: detail.creator.name })
                      }
                    >
                      采集主页作品
                    </Button>
                  )}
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
                          await unwrap(window.mediadesk.creators.delete(detail.creator.id));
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
                        {overview.commentLikeRatio === null ? '—' : `${overview.commentLikeRatio}%`}
                      </span>
                    </div>
                  </div>
                  <div className="section-title">作品 {metric} 与 2× 阈值（绿色为爆款）</div>
                  <div className="bar-chart">
                    {works.map((work) => {
                      const value = work[metric as 'views'] ?? 0;
                      const hit = overview.hitThreshold !== null && value >= overview.hitThreshold;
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
            <label className="field-label">B 站 / YouTube 主页链接（或分享口令）</label>
            <input
              className="input"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://space.bilibili.com/..."
            />
          </div>
          <div className="field-hint">
            抖音/小红书主页解析需 TikHub/自定义端点；未配置时会诚实提示并保留基础信息。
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
            {manualPlatform === 'douyin' && (
              <label className="field-label">
                公开主页链接（采集作品时使用）
                <input
                  className="input"
                  value={manualProfile}
                  onChange={(e) => setManualProfile(e.target.value)}
                  placeholder="https://www.douyin.com/user/…"
                />
              </label>
            )}
            <label className="field-label">粉丝（可选，未知留空 → —）</label>
            <input
              className="input"
              value={manualFollowers}
              onChange={(e) => setManualFollowers(e.target.value)}
            />
          </div>
        </Modal>
      ) : null}

      {compareOpen ? (
        <Modal
          title="对标横向对比"
          onClose={() => setCompareOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCompareOpen(false)}>
                关闭
              </Button>
              <Button variant="primary" disabled={busy === 'compare'} onClick={() => void runCompare()}>
                {busy === 'compare' ? '生成中（调模型）…' : '生成 AI 对比报告'}
              </Button>
            </>
          }
        >
          <p className="text-xs muted">
            左侧列表勾选 2–5 个博主参与对比。矩阵为确定性计算（缺失指标显示 —）；报告只用矩阵与真实标题判断。
          </p>
          {comparisons.length > 0 ? (
            <div className="field">
              <label className="field-label">历史对比报告</label>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {comparisons.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="chip"
                    onClick={() => {
                      setCompareMatrix(item.matrix);
                      setCompareReport(item.report);
                    }}
                  >
                    {item.title} · {item.createdAt.slice(0, 10)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {compareMatrix === null ? (
            <p className="text-sm muted">矩阵加载中…</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>账号</th><th>粉丝</th><th>样本</th><th>近30天</th>
                  <th>中位点赞</th><th>爆款数</th><th>爆款率</th><th>评赞比</th><th>最高作</th>
                </tr>
              </thead>
              <tbody>
                {compareMatrix.rows.map((row) => (
                  <tr key={row.creatorId}>
                    <td>
                      {row.name}
                      {Object.values(compareMatrix.best).includes(row.creatorId) ? ' ★' : ''}
                    </td>
                    <td>{num(row.followers)}</td>
                    <td>{row.sampleSize}</td>
                    <td>{row.monthlyCount ?? '—'}</td>
                    <td>{num(row.medianLikes)}</td>
                    <td>{row.hitCount}</td>
                    <td>{row.hitRate === null ? '—' : `${row.hitRate}%`}</td>
                    <td>{row.commentLikeRatio === null ? '—' : `${row.commentLikeRatio}%`}</td>
                    <td>{row.topHitTitle ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {compareReport ? (
            <div>
              <h3>共性爆款规律</h3>
              <ul>
                {compareReport.commonPatterns.map((pattern) => (
                  <li key={pattern} className="text-sm">{pattern}</li>
                ))}
              </ul>
              <h3>各号护城河</h3>
              {compareReport.eachCreatorEdge.map((edge) => (
                <div key={edge.creatorId} className="text-sm">
                  <strong>{edge.name}</strong>：{edge.moat}
                  <div className="text-xs muted">
                    可抄：{edge.copyable.join('；')} · 不可抄：{edge.notCopyable.join('；')}
                  </div>
                </div>
              ))}
              <h3>蓝海空白</h3>
              <ul>
                {compareReport.blueOceanGaps.map((gap) => (
                  <li key={gap.gap} className="text-sm">
                    {gap.gap}（证据：{gap.evidence}；切口：{gap.angle}）
                  </li>
                ))}
              </ul>
              <h3>可直接开拍的选题（5 条）</h3>
              {compareReport.actionableTopics.map((topic) => (
                <div key={topic.title} className="text-sm">
                  <strong>{topic.title}</strong> — {topic.angle}
                  <div className="text-xs muted">
                    为何成立：{topic.whyItWorks} · 框架：{topic.frameworkId} · 必补事实：
                    {topic.factHints.join('、')}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}
