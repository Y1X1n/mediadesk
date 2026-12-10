import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CopyFrameworkDto,
  HotspotAngleDto,
  HotspotConfigDto,
  HotspotItemDto,
  HotspotSourceDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { FrameworkComposer } from '../components/FrameworkComposer';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';
import { apiV6 } from '../lib/api-v6';
import { useApp } from '../state/AppContext';

const INTERVALS: Array<{ value: HotspotConfigDto['intervalMinutes']; label: string }> = [
  { value: 0, label: '关闭自动采集' },
  { value: 30, label: '每 30 分钟' },
  { value: 120, label: '每 2 小时' },
  { value: 360, label: '每 6 小时' },
];

function deltaView(item: HotspotItemDto): { text: string; tone: string } {
  if (item.rankDelta === null) {
    return { text: 'NEW', tone: 'is-new' };
  }
  if (item.rankDelta > 0) {
    return { text: `↑ ${item.rankDelta}`, tone: 'is-up' };
  }
  if (item.rankDelta < 0) {
    return { text: `↓ ${Math.abs(item.rankDelta)}`, tone: 'is-down' };
  }
  return { text: '—', tone: '' };
}

export function HotspotPage(): ReactNode {
  const { accounts, activeAccountId, openShortCopy } = useApp();
  const toast = useToast();
  const [sources, setSources] = useState<HotspotSourceDto[]>([]);
  const [items, setItems] = useState<HotspotItemDto[]>([]);
  const [frameworks, setFrameworks] = useState<CopyFrameworkDto[]>([]);
  const [config, setConfig] = useState<HotspotConfigDto | null>(null);
  const [sourceId, setSourceId] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [highOnly, setHighOnly] = useState(false);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState<HotspotConfigDto['intervalMinutes']>(0);
  const [keywordsText, setKeywordsText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [angles, setAngles] = useState<{
    hotspot: HotspotItemDto;
    angles: HotspotAngleDto[];
  } | null>(null);
  const [anglesBusy, setAnglesBusy] = useState<string | null>(null);
  const [compose, setCompose] = useState<{ title: string; frameworkId: string } | null>(null);

  const loadSources = useCallback(async () => {
    try {
      setSources(await unwrap(apiV6.hotspot.sources()));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [toast]);

  const loadItems = useCallback(async () => {
    try {
      setItems(
        await unwrap(
          apiV6.hotspot.items({
            ...(sourceId === 'all' ? {} : { sourceId }),
            ...(keyword.trim().length === 0 ? {} : { keyword: keyword.trim() }),
            ...(highOnly ? { minRelevance: 60 } : {}),
            ...(bookmarkedOnly ? { bookmarkedOnly: true } : {}),
            limit: 100,
          }),
        ),
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [sourceId, keyword, highOnly, bookmarkedOnly, toast]);

  const loadConfig = useCallback(async () => {
    try {
      const next = await unwrap(apiV6.hotspot.config());
      setConfig(next);
      setIntervalMinutes(next.intervalMinutes);
      setKeywordsText(next.keywords.join(', '));
    } catch {
      setConfig(null);
    }
  }, []);

  useEffect(() => {
    void loadSources();
    void loadConfig();
    void (async () => {
      try {
        setFrameworks(await unwrap(apiV6.frameworks.list()));
      } catch {
        setFrameworks([]);
      }
    })();
  }, [loadSources, loadConfig]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const refresh = async (ids?: string[]): Promise<void> => {
    setBusy(ids === undefined ? 'refresh-all' : `refresh-${ids[0] ?? 'one'}`);
    try {
      const results = await unwrap(apiV6.hotspot.refresh(ids));
      const ok = results.filter((result) => result.error === null);
      const failed = results.filter((result) => result.error !== null);
      await Promise.all([loadSources(), loadItems()]);
      toast.notify(
        `采集完成：${ok.length} 个源成功，${failed.length} 个源失败${failed.length > 0 ? `（${failed[0]?.name}：${failed[0]?.error ?? ''}）` : ''}`,
        failed.length === 0 ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveConfig = async (): Promise<void> => {
    setBusy('config');
    try {
      const keywords = keywordsText
        .split(/[,，、;；\n]+/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      const next = await unwrap(
        apiV6.hotspot.saveConfig({
          intervalMinutes,
          keywords,
        }),
      );
      setConfig(next);
      toast.notify(
        next.intervalMinutes === 0
          ? '赛道关键词已保存，自动采集已关闭。'
          : `赛道关键词已保存，自动采集间隔 ${next.intervalMinutes} 分钟。`,
        'success',
      );
      await loadItems();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleBookmark = async (id: string): Promise<void> => {
    try {
      await unwrap(apiV6.hotspot.toggleBookmark(id));
      await loadItems();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const generateAngles = async (item: HotspotItemDto): Promise<void> => {
    setAnglesBusy(item.id);
    try {
      const result = await unwrap(
        apiV6.hotspot.angles(item.id, activeAccountId === 'all' ? null : activeAccountId),
      );
      setAngles(result);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setAnglesBusy(null);
    }
  };

  const createDirectProject = async (item: HotspotItemDto): Promise<void> => {
    setBusy(`project-${item.id}`);
    try {
      const project = await unwrap(
        apiV6.hotspot.createProject(item.id, {
          accountId: activeAccountId === 'all' ? null : activeAccountId,
        }),
      );
      toast.notify('已创建借势项目，进入创作台。', 'success');
      openShortCopy(project.id);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const accountName =
    activeAccountId === 'all'
      ? '未指定人设'
      : (accounts.find((account) => account.id === activeAccountId)?.name ?? '未指定人设');

  return (
    <div
      data-testid="page-hotspots"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="全网自动热点"
        subtitle="12 源公开热榜 + HN/GitHub + 自定义 RSS，并发 5 路采集、单源失败隔离、赛道关键词确定性打分"
        actions={
          <Button
            variant="primary"
            data-testid="hotspot-refresh-all"
            disabled={busy !== null}
            onClick={() => void refresh()}
          >
            {busy === 'refresh-all' ? '采集中…' : '立即采集全部'}
          </Button>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflow: 'auto' }}>
        <div className="hotspot-config-card">
          <div className="hotspot-config-head">
            <div>
              <div className="section-title" style={{ marginTop: 0 }}>
                赛道关键词与自动采集
              </div>
              <div className="text-xs muted">
                当前人设：{accountName}。关键词命中 +35/个，人设分词命中 +8/个，封顶 100。
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              data-testid="hotspot-save-config"
              disabled={busy !== null}
              onClick={() => void saveConfig()}
            >
              {busy === 'config' ? '保存中…' : '保存设置'}
            </Button>
          </div>
          <div className="form-grid">
            <div className="field">
              <label className="field-label">我的赛道关键词（逗号分隔）</label>
              <input
                className="input"
                data-testid="hotspot-keywords"
                value={keywordsText}
                placeholder="AI, 短视频, 门店引流, 创业"
                onChange={(e) => setKeywordsText(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label">自动采集间隔</label>
              <select
                className="select"
                data-testid="hotspot-interval"
                value={intervalMinutes}
                onChange={(e) =>
                  setIntervalMinutes(Number(e.target.value) as HotspotConfigDto['intervalMinutes'])
                }
              >
                {INTERVALS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {config === null ? null : (
            <div className="text-xs muted">
              当前后端配置：关键词 {config.keywords.length} 个，间隔{' '}
              {config.intervalMinutes === 0 ? '关闭' : `${config.intervalMinutes} 分钟`}。
            </div>
          )}
        </div>

        <div className="hotspot-source-bar">
          <button
            type="button"
            className={`chip${sourceId === 'all' ? ' is-on' : ''}`}
            onClick={() => setSourceId('all')}
          >
            全部
          </button>
          {sources.map((source) => (
            <button
              key={source.id}
              type="button"
              className={`chip hotspot-source-chip${sourceId === source.id ? ' is-on' : ''}${source.lastError === null ? '' : ' is-error'}`}
              title={
                source.lastError === null
                  ? `${source.name}${source.lastFetchedAt === null ? '' : ` · ${formatDateTime(source.lastFetchedAt)}`}`
                  : `${source.name} 上次失败：${source.lastError}`
              }
              disabled={!source.enabled}
              onClick={() => setSourceId(source.id)}
            >
              <span
                className={`hotspot-source-dot ${source.lastError === null ? 'is-ok' : 'is-error'}`}
                title={source.lastError ?? '正常'}
              />
              {source.name}
              {source.kind === 'rss' ? ' · RSS' : ''}
            </button>
          ))}
          {sourceId === 'all' ? null : (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => void refresh([sourceId])}
            >
              {busy === `refresh-${sourceId}` ? '重抓中…' : '重抓此源'}
            </Button>
          )}
        </div>

        <div className="hotspot-filterbar">
          <input
            className="input"
            style={{ width: 260 }}
            placeholder="筛选标题 / 摘要"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={highOnly}
              onChange={(e) => setHighOnly(e.target.checked)}
            />
            只看高匹配（≥60）
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={bookmarkedOnly}
              onChange={(e) => setBookmarkedOnly(e.target.checked)}
            />
            只看已收藏
          </label>
          <span className="text-xs muted">共 {items.length} 条</span>
        </div>

        {items.length === 0 ? (
          <EmptyState
            icon="radar"
            title="还没有热点数据"
            description="点「立即采集全部」并发拉取 12 个公开热榜与自定义 RSS；某个源限流/改版只会在源标签上标记红点，绝不阻断其余源。"
          />
        ) : (
          <div className="hotspot-list" data-testid="hotspot-list">
            {items.map((item) => {
              const delta = deltaView(item);
              return (
                <article key={item.id} className="hotspot-row">
                  <div className="hotspot-rank">
                    <span className="hotspot-rank-no">{item.rankNow ?? '—'}</span>
                    <span className={`hotspot-delta ${delta.tone}`}>{delta.text}</span>
                  </div>
                  <div className="hotspot-main">
                    <div className="hotspot-title-row">
                      {item.url === null ? (
                        <span className="material-title">{item.title}</span>
                      ) : (
                        <a
                          className="material-title hotspot-link"
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {item.title}
                        </a>
                      )}
                      {item.relevanceScore >= 60 ? (
                        <span className="badge is-success">高匹配 {item.relevanceScore}</span>
                      ) : item.relevanceScore > 0 ? (
                        <span className="badge is-neutral">匹配 {item.relevanceScore}</span>
                      ) : null}
                      {item.isBookmarked ? <span className="badge is-warning">已收藏</span> : null}
                    </div>
                    {item.summary.length > 0 ? (
                      <div className="text-xs muted hotspot-summary">{item.summary}</div>
                    ) : null}
                    <div className="hotspot-meta">
                      <span>{item.sourceName}</span>
                      {item.hotScoreText.length > 0 ? <span>{item.hotScoreText}</span> : null}
                      <span>首次 {formatDateTime(item.firstSeenAt)}</span>
                      {item.matchedKeywords.length > 0 ? (
                        <span>命中：{item.matchedKeywords.join('、')}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="hotspot-actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid={`hotspot-bookmark-${item.id}`}
                      onClick={() => void toggleBookmark(item.id)}
                    >
                      {item.isBookmarked ? '★ 取消收藏' : '☆ 收藏'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid={`hotspot-angles-${item.id}`}
                      disabled={anglesBusy !== null}
                      onClick={() => void generateAngles(item)}
                    >
                      {anglesBusy === item.id ? 'pi 生成中…' : 'AI 3 个借势选题'}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid={`hotspot-project-${item.id}`}
                      disabled={busy !== null}
                      onClick={() => void createDirectProject(item)}
                    >
                      直接开写
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {angles === null ? null : (
        <Modal
          title={`AI 借势选题 · ${angles.hotspot.title}`}
          onClose={() => setAngles(null)}
          testId="hotspot-angles-modal"
          footer={
            <Button variant="ghost" onClick={() => setAngles(null)}>
              关闭
            </Button>
          }
        >
          <div className="compare-topics">
            {angles.angles.map((angle) => (
              <div key={angle.title} className="compare-topic">
                <div className="material-title">{angle.title}</div>
                <div className="text-xs muted">切入角：{angle.angle}</div>
                <div className="text-xs">{angle.whyItWorks}</div>
                <div className="framework-constraints">
                  <span className="badge is-neutral">
                    推荐框架：
                    {frameworks.find((framework) => framework.id === angle.frameworkId)?.name ??
                      angle.frameworkId}
                  </span>
                  {angle.factHints.map((hint) => (
                    <span key={hint} className="badge is-warning">
                      {hint}
                    </span>
                  ))}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setAngles(null);
                    setCompose({ title: angle.title, frameworkId: angle.frameworkId });
                  }}
                >
                  套推荐框架开写 →
                </Button>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {compose === null ? null : (
        <FrameworkComposer
          frameworks={frameworks}
          initialFrameworkId={compose.frameworkId}
          projectTitle={compose.title}
          onClose={() => setCompose(null)}
          onDone={(projectId) => {
            setCompose(null);
            openShortCopy(projectId);
          }}
        />
      )}
    </div>
  );
}
