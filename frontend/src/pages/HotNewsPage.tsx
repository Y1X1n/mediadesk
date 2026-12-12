import '../styles/workflows.css';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { HotspotSourceDto, NewsFeedDto, NewsItemDto } from '../shared/types';
import { formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

export function HotNewsPage(): ReactNode {
  const { refreshProjects, openStudio } = useApp();
  const toast = useToast();
  const [feeds, setFeeds] = useState<NewsFeedDto[]>([]);
  const [results, setResults] = useState<{ scope: string; items: NewsItemDto[] }>({ scope: '', items: [] });
  const [category, setCategory] = useState('all');
  const [bookmarked, setBookmarked] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [revision, reload] = useReducer((value: number) => value + 1, 0);
  const [openingCopy, setOpeningCopy] = useState('');
  const copying = useRef(false);
  const [createdCopies, setCreatedCopies] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showFeeds, setShowFeeds] = useState(false);
  const [showHot, setShowHot] = useState(false);
  const [showHotspot, setShowHotspot] = useState(false);
  const [hotspotSources, setHotspotSources] = useState<HotspotSourceDto[]>([]);
  const [hotspotItems, setHotspotItems] = useState<NewsItemDto[]>([]);
  const [feedName, setFeedName] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [feedError, setFeedError] = useState('');
  const [hotQuery, setHotQuery] = useState('');
  const [briefText, setBriefText] = useState<string | null>(null);
  const [briefBusy, setBriefBusy] = useState(false);
  const [briefAuto, setBriefAuto] = useState(false);
  const [hotResults, setHotResults] = useState<
    Array<{ title: string; url: string; snippet: string; siteName: string | null }>
  >([]);

  const keyword = search.trim();
  const scope = JSON.stringify([category, bookmarked, keyword]);

  // A mutation invalidates the current view; it never reloads a captured, older filter.
  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoadError('');
    const read = async (): Promise<void> => {
      try {
        const [feedList, items] = await Promise.all([
          unwrap(window.mediadesk.news.feeds()),
          unwrap(window.mediadesk.news.items({
            ...(category === 'all' ? {} : { category }),
            ...(bookmarked ? { bookmarkedOnly: true } : {}),
            ...(keyword ? { keyword } : {}),
          })),
        ]);
        if (!current) return;
        setFeeds(feedList);
        setResults({ scope, items });
      } catch (error) {
        if (current) setLoadError(errorMessage(error));
      } finally {
        if (current) setLoading(false);
      }
    };
    const timer = window.setTimeout(() => void read(), keyword ? 140 : 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [category, bookmarked, keyword, scope, revision]);

  useEffect(() => {
    void (async () => {
      try {
        const info = await unwrap(window.mediadesk.hotspot.briefInfo());
        setBriefAuto(info.enabled);
      } catch {
        // 简报开关仅作提示，失败不打扰
      }
    })();
  }, []);

  const generateBrief = async (push: boolean): Promise<void> => {
    setBriefBusy(true);
    try {
      const result = await unwrap(window.mediadesk.hotspot.dailyBrief({ push }));
      setBriefText(result.text);
      if (push) {
        toast.notify(
          result.pushed ? '今日简报已推送飞书。' : `简报已生成，但推送失败：${result.pushError}`,
          result.pushed ? 'success' : 'error',
        );
      }
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBriefBusy(false);
    }
  };

  const toggleBriefAuto = async (enabled: boolean): Promise<void> => {
    setBriefAuto(enabled);
    try {
      await unwrap(window.mediadesk.settings.saveHotspotBrief({ enabled }));
    } catch (error) {
      setBriefAuto(!enabled);
      toast.notify(errorMessage(error), 'error');
    }
  };

  const refresh = async (feedId?: string): Promise<void> => {
    if (busy) return;
    setBusy('refresh');
    try {
      const result = await unwrap(window.mediadesk.news.refresh(feedId ? [feedId] : undefined));
      reload();
      toast.notify(
        `刷新完成：${result.fetchedFeeds} 源成功，新增 ${result.newItems} 条${result.failed.length > 0 ? `，${result.failed.length} 源失败` : ''}。`,
        result.failed.length === 0 ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleBookmark = async (item: NewsItemDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.news.toggleBookmark(item.id));
      reload();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const sendToTopic = async (item: NewsItemDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.news.sendToTopic(item.id));
      toast.notify('已加入选题素材库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const sendToCopy = async (item: NewsItemDto): Promise<void> => {
    if (copying.current) return;
    copying.current = true;
    setOpeningCopy(item.id);
    let projectId = createdCopies[item.id];
    try {
      if (!projectId) {
        const result = await unwrap(window.mediadesk.news.sendToShortCopy(item.id));
        projectId = result.projectId;
        // Failure to reload the project list must not create a second draft on retry.
        setCreatedCopies((current) => ({ ...current, [item.id]: result.projectId }));
      }
      await refreshProjects();
      openStudio(projectId);
      toast.notify('已创建文案项目并打开创作室。', 'success');
    } catch (error) {
      toast.notify(projectId
        ? '文案项目已创建，但暂未打开。点击「打开文案」重试，或在工作台查看。'
        : errorMessage(error), 'error');
    } finally {
      copying.current = false;
      setOpeningCopy('');
    }
  };

  const closeFeeds = (): void => {
    setShowFeeds(false);
    setFeedError('');
  };

  const addFeed = async (): Promise<void> => {
    if (busy || !feedName.trim() || !feedUrl.trim()) return;
    setBusy('add');
    setFeedError('');
    try {
      await unwrap(window.mediadesk.news.upsertFeed({ name: feedName, url: feedUrl }));
      setFeedName('');
      setFeedUrl('');
      reload();
      toast.notify('订阅源已添加，刷新后可查看资讯。', 'success');
    } catch (error) {
      setFeedError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const searchHot = async (): Promise<void> => {
    if (hotQuery.trim().length === 0) return;
    setBusy('hot');
    try {
      const results = await unwrap(window.mediadesk.news.searchHot(hotQuery.trim()));
      setHotResults(
        results.map((r) => ({
          title: r.title,
          url: r.url,
          snippet: r.snippet,
          siteName: r.siteName,
        })),
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const loadHotspot = useCallback(async () => {
    try {
      const [sources, entries] = await Promise.all([
        unwrap(window.mediadesk.hotspot.sources()),
        unwrap(window.mediadesk.hotspot.items({ limit: 200 })),
      ]);
      setHotspotSources(sources);
      setHotspotItems(entries);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [toast]);

  const refreshHotspot = async (keys?: string[]): Promise<void> => {
    setBusy('hotspot-refresh');
    try {
      const result = await unwrap(
        window.mediadesk.hotspot.refresh(keys ? { keys } : undefined),
      );
      await loadHotspot();
      reload();
      toast.notify(
        `热点刷新完成：${result.fetchedSources} 源成功，新增 ${result.newItems} 条${result.failed.length > 0 ? `，${result.failed.length} 源失败` : ''}。`,
        result.failed.length === 0 ? 'success' : 'info',
      );
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleHotspotSource = async (source: HotspotSourceDto): Promise<void> => {
    try {
      await unwrap(
        window.mediadesk.hotspot.setEnabled({ id: source.id, enabled: !source.enabled }),
      );
      await loadHotspot();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const filteredItems = results.scope === scope && !loadError ? results.items : [];
  const failedFeeds = feeds.filter((feed) => feed.enabled && !feed.category.startsWith('hotspot-') && feed.lastError);
  const filtered = category !== 'all' || bookmarked || search.trim().length > 0;
  const clearFilters = (): void => { setCategory('all'); setBookmarked(false); setSearch(''); };
  const categories = [
    'all',
    ...new Set(
      feeds
        .filter((feed) => !feed.category.startsWith('hotspot-'))
        .map((feed) => feed.category),
    ),
  ];

  return (
    <div
      data-testid="page-news"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="热门资讯"
        subtitle="公开 RSS/Atom 订阅聚合与 DeepSeek 实时热点"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowFeeds(true)}>
              RSS 管理
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setShowHot(true)}>
              DeepSeek 热点
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="news-hotspot"
              onClick={() => {
                setShowHotspot(true);
                void loadHotspot();
              }}
            >
              全网热点（14 源）
            </Button>
            <label className="row text-xs" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="news-brief-auto"
                checked={briefAuto}
                onChange={(event) => void toggleBriefAuto(event.target.checked)}
              />
              每日9点推送简报
            </label>
            <Button
              variant="secondary"
              size="sm"
              data-testid="news-brief"
              disabled={briefBusy}
              onClick={() => void generateBrief(false)}
            >
              {briefBusy ? '生成中…' : '生成今日简报'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="news-refresh"
              disabled={busy !== null}
              onClick={() => void refresh()}
            >
              {busy === 'refresh' ? '刷新中…' : '刷新订阅'}
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="discover-tabs">
          {categories.map((entry) => (
            <button
              key={entry}
              type="button"
              className={`chip${category === entry ? ' is-on' : ''}`}
              aria-pressed={category === entry} onClick={() => setCategory(entry)}
            >
              {entry === 'all' ? '全部' : entry}
            </button>
          ))}
          <button
            type="button"
            className={`chip${bookmarked ? ' is-on' : ''}`}
            aria-pressed={bookmarked} onClick={() => setBookmarked((v) => !v)}
          >
            收藏
          </button>
          <input className="input" type="search" aria-label="搜索资讯标题、来源或摘要" placeholder="搜索标题、来源、摘要" value={search} onChange={(e) => setSearch(e.target.value)} style={{maxWidth:250}} />
          {filtered && <Button size="sm" variant="ghost" onClick={clearFilters}>清除筛选</Button>}
          <span className="text-xs muted" role="status">
            {loading ? '载入中…' : loadError ? '载入失败' :
              filteredItems.length === 200 ? '最近 200 条，可继续筛选' : `共 ${filteredItems.length} 条`}
          </span>
        </div>
        {loadError ? <div className="workflow-note is-warning" role="alert">{loadError}
          <Button size="sm" onClick={reload}>重试</Button></div> : null}
        {failedFeeds.length > 0 && !loadError ? (
          <div className="workflow-note is-warning" role="status" data-testid="news-source-warning">
            {failedFeeds.length} 个订阅源刷新失败，已保留之前的资讯。
            <Button size="sm" onClick={() => setShowFeeds(true)}>查看并重试</Button>
          </div>
        ) : null}
        {filteredItems.length === 0 ? (loading || loadError ? null :
          <EmptyState icon="file"
            title={filtered ? '没有匹配的资讯' : '还没有资讯'}
            description={filtered ? '换个关键词或恢复全部资讯。' : '从 RSS 或 Atom 订阅整理资讯，收藏感兴趣的内容。'}
            action={filtered ? <Button onClick={clearFilters}>查看全部资讯</Button>
              : <Button variant="secondary" onClick={() => setShowFeeds(true)}>管理订阅源</Button>}
          />
        ) : (
          <div className="news-timeline" data-testid="news-list">
            {filteredItems.map((item) => (
              <div key={item.id} className="news-row">
                <div className="news-date">
                  <span className="news-day tabular-nums">{item.publishedAt.slice(8, 10)}</span>
                  <span className="news-month">{item.publishedAt.slice(5, 7)}月</span>
                </div>
                <div className="news-main">
                  <div className="material-title">
                    {/^https?:\/\//i.test(item.url) ? <a href={item.url} target="_blank" rel="noreferrer">{item.title} ↗</a> : item.title}
                  </div>
                  <div className="material-meta">
                    <span className="badge is-accent">{item.sourceName}</span>
                    {item.firstSeenAt !== null &&
                    Date.now() - new Date(item.firstSeenAt).getTime() < 24 * 3600 * 1000 ? (
                      <span className="badge is-accent" data-testid="news-item-new">
                        🆕 新出现
                      </span>
                    ) : null}
                    <span>{item.category}</span>
                    <span>{formatDateTime(item.publishedAt)}</span>
                    {item.appearCount > 1 ? <span>出现 {item.appearCount} 次</span> : null}
                  </div>
                  {item.summary.length > 0 ? (
                    <div className="news-summary">{item.summary}</div>
                  ) : null}
                </div>
                <div className="material-actions">
                  <button
                    type="button"
                    className={`icon-btn${item.isBookmarked ? ' is-active' : ''}`}
                    style={{ width: 26, height: 26 }}
                    aria-pressed={item.isBookmarked} aria-label={`收藏资讯：${item.title}`}
                    onClick={() => void toggleBookmark(item)}
                  >
                    <Icon name="star" size={13} />
                  </button>
                  <Button variant="ghost" size="sm" onClick={() => void sendToTopic(item)}>
                    加入选题
                  </Button>
                  <Button variant="ghost" size="sm" disabled={!!openingCopy} onClick={() => void sendToCopy(item)}>
                    {openingCopy === item.id ? '打开中…' : createdCopies[item.id] ? '打开文案' : '去写稿'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {briefText !== null ? (
        <Modal
          title="今日热点简报"
          onClose={() => setBriefText(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setBriefText(null)}>
                关闭
              </Button>
              <Button
                variant="primary"
                data-testid="news-brief-push"
                disabled={briefBusy}
                onClick={() => { if (window.confirm('将今日简报发送到已配置的飞书会话？')) void generateBrief(true); }}
              >
                推送到飞书
              </Button>
            </>
          }
        >
          <pre
            className="text-sm"
            style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }}
            data-testid="news-brief-text"
          >
            {briefText}
          </pre>
        </Modal>
      ) : null}

      {showFeeds ? (
        <Modal
          title="RSS / Atom 订阅管理"
          onClose={closeFeeds}
          footer={
            <>
              <Button variant="ghost" onClick={closeFeeds}>
                关闭
              </Button>
              <Button variant="primary" disabled={busy !== null || !feedName.trim() || !feedUrl.trim()} onClick={() => void addFeed()}>
                添加订阅源
              </Button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field">
              <label className="field-label">名称</label>
              <input
                className="input"
                aria-label="订阅源名称" value={feedName}
                disabled={busy === 'add'}
                onChange={(e) => { setFeedName(e.target.value); setFeedError(''); }}
              />
            </div>
            <div className="field">
              <label className="field-label">URL</label>
              <input
                className="input"
                aria-label="订阅源 URL" value={feedUrl}
                disabled={busy === 'add'}
                onChange={(e) => { setFeedUrl(e.target.value); setFeedError(''); }}
              />
            </div>
          </div>
          {feedError ? <div className="workflow-note is-warning" role="alert">{feedError}</div> : null}
          <div className="activity-list">
            {feeds
              .filter((feed) => !feed.category.startsWith('hotspot-'))
              .map((feed) => (
              <div key={feed.id} className="activity-row is-static">
                <span className="activity-main" style={{ flex: 1, overflowWrap: 'anywhere' }}>
                  <span className="activity-title" title={feed.name}>{feed.name}</span>
                  <span className="activity-meta">
                    {feed.category} · {feed.lastError || (feed.lastFetchedAt ? '已刷新' : '未刷新')} ·{' '}
                    {feed.lastFetchedAt === null ? '从未抓取' : `上次成功：${formatDateTime(feed.lastFetchedAt)}`}
                  </span>
                </span>
                {feed.enabled ? (
                  <Button size="sm" variant={feed.lastError ? 'secondary' : 'ghost'} disabled={busy !== null}
                    aria-label={`${feed.lastError ? '重试' : '刷新'}订阅源：${feed.name}`} onClick={() => void refresh(feed.id)}>
                    {feed.lastError ? '重试' : '刷新'}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => {
                    void (async () => {
                      try {
                        if (!window.confirm(`确定移除订阅源「${feed.name}」？`)) return;
                        await unwrap(window.mediadesk.news.deleteFeed(feed.id));
                        reload();
                      } catch (error) {
                        toast.notify(errorMessage(error), 'error');
                      }
                    })();
                  }}
                >
                  删除
                </Button>
              </div>
            ))}
          </div>
        </Modal>
      ) : null}

      {showHot ? (
        <Modal
          title="DeepSeek 实时热点"
          onClose={() => setShowHot(false)}
          footer={
            <Button variant="ghost" onClick={() => setShowHot(false)}>
              关闭
            </Button>
          }
        >
          <div className="row">
            <input
              className="input"
              aria-label="热点关键词" value={hotQuery}
              placeholder="如：AI 视频 工具 新发布"
              onChange={(e) => setHotQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.repeat && !busy) void searchHot();
              }}
            />
            <Button variant="primary" disabled={busy === 'hot'} onClick={() => void searchHot()}>
              {busy === 'hot' ? '搜索中…' : '搜索'}
            </Button>
          </div>
          <div className="radar-search-results">
            {hotResults.map((result) => (
              <div key={result.url} className="radar-search-item">
                <span>
                  <span className="text-sm">{result.title}</span>
                  <span className="text-xs muted" style={{ display: 'block' }}>
                    {result.siteName ?? ''} · {result.snippet}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </Modal>
      ) : null}

      {showHotspot ? (
        <Modal
          title="全网实时热点（14 源）"
          onClose={() => setShowHotspot(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setShowHotspot(false)}>
                关闭
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'hotspot-refresh'}
                onClick={() => void refreshHotspot()}
              >
                {busy === 'hotspot-refresh' ? '刷新中…' : '刷新全部启用源'}
              </Button>
            </>
          }
        >
          <div className="activity-list">
            {hotspotSources.map((source) => (
              <div key={source.id} className="activity-row is-static">
                <span className="activity-main">
                  <span className="activity-title">
                    {source.name}
                    <span className="text-xs muted"> · {source.itemCount} 条</span>
                  </span>
                  <span className="activity-meta">
                    {source.enabled ? '已启用' : '已停用'} ·{' '}
                    {source.lastFetchedAt === null
                      ? '从未刷新'
                      : formatDateTime(source.lastFetchedAt)}
                    {source.lastError ? ` · ${source.lastError}` : ''}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy === 'hotspot-refresh'}
                  onClick={() => void refreshHotspot([source.key])}
                >
                  刷新本源
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void toggleHotspotSource(source)}
                >
                  {source.enabled ? '停用' : '启用'}
                </Button>
              </div>
            ))}
          </div>
          <h3>最新热点条目</h3>
          {hotspotItems.length === 0 ? (
            <p className="text-sm muted">暂无条目。点「刷新全部启用源」真实抓取 14 路公开接口。</p>
          ) : (
            <div className="radar-search-results">
              {hotspotItems.map((item) => (
                <div key={item.id} className="radar-search-item">
                  <span>
                    <a href={item.url} target="_blank" rel="noreferrer" className="text-sm">
                      {item.title}
                    </a>
                    <span className="text-xs muted" style={{ display: 'block' }}>
                      {item.sourceName} · {item.summary}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Modal>
      ) : null}
    </div>
  );
}
