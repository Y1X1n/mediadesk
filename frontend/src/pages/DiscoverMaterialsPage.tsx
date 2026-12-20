import '../styles/workflows.css';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  DiscoverColumnDto,
  DiscoverCreatorWorkDto,
  MaterialFilterDto,
  ReferenceDto,
  ResolvedContentItemDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { useMaterialFiles, useMaterialExport } from '../components/MaterialFiles';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { useApp } from '../state/AppContext';
import { DouyinResult, isDouyinInput } from '../components/DouyinResult';
import { PAGE_SIZE, errorMessage, unwrap, pctText } from '../lib/api';
import { readMaterialWindow } from '../lib/materialWindow';
import { DiscoverSignals } from '../features/discover/DiscoverSignals';
import '../styles/dashboard-kit.css';

type BrowseView = { filter: MaterialFilterDto; rows: ReferenceDto[]; request: number };
type RowChange = { id: string; kind: 'star' | 'status'; response: Promise<ReferenceDto> };
// A page switch must not unlock an outstanding toggle. The response is only
// held for the current window and discarded as soon as the write settles.
let pendingChange: RowChange | null = null;

function metricText(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

export function DiscoverMaterialsPage(): ReactNode {
  const toast = useToast();
  const { navigateToBreakdown, openRadarReference, setPage } = useApp();
  const [columns, setColumns] = useState<DiscoverColumnDto[]>([]);
  const [column, setColumn] = useState('douyin');
  const [items, setItems] = useState<ReferenceDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<'latest' | 'likes' | 'collects' | 'fans' | 'lowfan' | 'engage' | 'collectRate'>('latest');
  const [starredOnly, setStarredOnly] = useState(false);
  const [lowFansOnly, setLowFansOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [sourceView, setSourceView] = useState<'references' | 'creatorWorks'>('references');
  const [cwWorks, setCwWorks] = useState<DiscoverCreatorWorkDto[]>([]);
  const [cwKeyword, setCwKeyword] = useState('');
  const [cwBusy, setCwBusy] = useState(false);
  const [cwError, setCwError] = useState('');

  const [status, setListStatus] = useState<'active' | 'hidden' | 'junk'>('active');
  const view = useRef<BrowseView | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const [changing, setChanging] = useState<string | null>(pendingChange?.id ?? null);
  const [readFailure, setReadFailure] = useState<{ message: string; append: boolean } | null>(null);
  const [shareInput, setShareInput] = useState('');
  const [resolved, setResolved] = useState<ResolvedContentItemDto | null>(null);
  const [transcriptInput, setTranscriptInput] = useState('');
  const [materialTitle, setMaterialTitle] = useState('');
  const [savedDouyin, setSavedDouyin] = useState<ReferenceDto | null>(null);
  const [viewingDouyin, setViewingDouyin] = useState<ReferenceDto | null>(null);
  const savedInList = savedDouyin && items.some(item => item.id === savedDouyin.id);
  const clearFilters = () => {
    setKeyword('');
    setStarredOnly(false);
    setLowFansOnly(false);
    setListStatus('active');
    setSort('latest');
  };
  const direct = resolved?.sourceLayer === 'douyin_public';
  const isDouyin = isDouyinInput(shareInput);
  const closeResult = () => {
    if (busy === 'save') return;
    if (direct && resolved && (transcriptInput !== (resolved.transcript ?? '') ||
        materialTitle !== (resolved.title || (resolved.itemId ? '抖音作品 ' + resolved.itemId : ''))) &&
        !window.confirm('关闭后将丢弃本次补录的内容，继续吗？')) return;
    setResolved(null);
  };

  const filter = useMemo<MaterialFilterDto>(
    () => ({
      column, status,
      ...(keyword.trim().length === 0 ? {} : { keyword: keyword.trim() }),
      ...(starredOnly ? { starredOnly: true } : {}),
      ...(lowFansOnly ? { lowFansOnly: true } : {}),
      sort,
    }),
    [column, keyword, sort, starredOnly, lowFansOnly, status],
  );

  const load = useCallback(async (append = false): Promise<void> => {
    const current = view.current;
    if (!current) return;
    const request = ++current.request;
    const stale = () => view.current !== current || request !== current.request;
    setLoading(true);
    setReadFailure(null);
    try {
      const [page, tabs] = await Promise.allSettled([
        readMaterialWindow(current.rows, append, PAGE_SIZE, (offset, limit) =>
          unwrap(window.mediadesk.discover.list({ ...current.filter, offset, limit })),
        ),
        unwrap(window.mediadesk.discover.columns()),
      ]);
      if (stale()) return;
      if (tabs.status === 'fulfilled') setColumns(tabs.value);
      if (page.status === 'rejected') {
        setReadFailure({ message: '素材列表读取失败：' + errorMessage(page.reason), append });
        return;
      }
      current.rows = page.value.rows;
      setItems(current.rows);
      setHasMore(page.value.more);
      if (tabs.status === 'rejected') {
        setReadFailure({ message: '栏目计数未能刷新：' + errorMessage(tabs.reason), append: false });
      }
    } finally {
      if (!stale()) setLoading(false);
    }
  }, []);

  useLayoutEffect(() => {
    // Clear the old list before painting new row actions (e.g. 恢复 vs 隐藏).
    // A late save always reloads this active filter, never the previous one.
    view.current = { filter, rows: [], request: 0 };
    setItems([]);
    setHasMore(false);
    setReadFailure(null);
    setLoading(true);
    const timer = window.setTimeout(() => void load(), filter.keyword ? 250 : 0);
    return () => {
      view.current = null;
      window.clearTimeout(timer);
    };
  }, [filter, load]);

  const parseShare = async (): Promise<void> => {
    if (shareInput.trim().length === 0) {
      toast.notify('请粘贴分享口令或链接。', 'error');
      return;
    }
    setSavedDouyin(null);
    setBusy('resolve');
    try {
      const result = await unwrap(isDouyin
        ? window.mediadesk.resolver.resolve(shareInput.trim(), true, 'douyin_public')
        : window.mediadesk.resolver.resolve(shareInput.trim(), true));
      setResolved(result);
      setMaterialTitle(result.title || (result.itemId ? '抖音作品 ' + result.itemId : ''));
      setTranscriptInput(result.transcript ?? '');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveResolved = async (): Promise<void> => {
    if (resolved === null) {
      return;
    }
    setBusy('save');
    const payload = {
      ...resolved, ...resolved.metrics, url: resolved.canonicalUrl,
      sourceItemId: resolved.itemId, contentText: transcriptInput.trim() || resolved.description,
      transcript: transcriptInput.trim() || resolved.transcript,
      ...(direct ? {
        title: materialTitle.trim(), source: 'url_fetch', contentText: transcriptInput.trim(),
        transcript: transcriptInput.trim() || null,
        transcriptSource: transcriptInput === resolved.transcript ? resolved.transcriptSource : null,
      } : {}),
    };
    try {
      const saved = await unwrap(window.mediadesk.discover.importResolved(payload));
      setResolved(null);
      // Keep the reader's filters intact. The receipt is independent of the current list.
      if (direct) setSavedDouyin(saved);
      setShareInput('');
      await load();
      if (!direct) toast.notify('已保存到选题素材库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const trackChange = useCallback(async (change: RowChange): Promise<void> => {
    setChanging(change.id);
    try {
      const updated = await change.response;
      const current = view.current;
      if (!current) return;
      // Keep the confirmed write visible even if refreshing the list fails.
      const hidden = updated.status !== current.filter.status ||
        (current.filter.starredOnly && !updated.isStarred);
      current.rows = hidden
        ? current.rows.filter((row) => row.id !== updated.id)
        : current.rows.map((row) => row.id === updated.id ? updated : row);
      setItems(current.rows);
      if (change.kind === 'status') {
        setSavedDouyin((saved) => saved?.id === updated.id ? null : saved);
        toast.notify(updated.status === 'active' ? '已恢复到正常素材。' :
          updated.status === 'hidden' ? '已隐藏，可在“已隐藏”中恢复。' : '已标为不合适，可在“不合适”中恢复。', 'success');
      }
    } catch (error) {
      if (view.current) toast.notify('操作未确认，正在核对列表：' + errorMessage(error), 'error');
    } finally {
      if (pendingChange === change) pendingChange = null;
      if (view.current) {
        setChanging(null);
        void load();
      }
    }
  }, [load, toast]);

  useEffect(() => {
    if (pendingChange) void trackChange(pendingChange);
  }, [trackChange]);

  const changeRow = (item: ReferenceDto, action: 'star' | 'active' | 'hidden' | 'junk'): void => {
    if (pendingChange) return;
    const response = action === 'star'
      ? unwrap(window.mediadesk.radar.toggleStar(item.id))
      : unwrap(window.mediadesk.discover.setStatus(item.id, action));
    pendingChange = { id: item.id, kind: action === 'star' ? 'star' : 'status', response };
    void trackChange(pendingChange);
  };

  const listIssue = readFailure && (
    <div
      className="workflow-note is-warning"
      role="alert"
      style={readFailure.append ? undefined : { position: 'sticky', top: 0, zIndex: 1 }}
    >
      <span>{readFailure.message}</span>
      <Button size="sm" disabled={loading} onClick={() => void load(readFailure.append)}>
        {readFailure.append ? '重试加载更多' : '重新读取素材'}
      </Button>
    </div>
  );

  const countOf = (key: string): number => {
    return columns.find((entry) => entry.key === key)?.count ?? 0;
  };

  const loadCreatorWorks = useCallback(async (kw: string): Promise<void> => {
    setCwBusy(true);
    setCwError('');
    try {
      const rows = await unwrap(
        window.mediadesk.discover.creatorWorks({ keyword: kw || undefined, limit: 200 }),
      );
      setCwWorks(rows ?? []);
    } catch (error) {
      setCwError(errorMessage(error));
    } finally {
      setCwBusy(false);
    }
  }, []);

  const openCreatorWork = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy('open-work');
    try {
      const ref = await unwrap(
        window.mediadesk.topics.useTodayPick({ kind: 'work', id, toPool: false }),
      );
      openRadarReference(ref.referenceId);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const switchSource = (next: 'references' | 'creatorWorks'): void => {
    setSourceView(next);
    if (next === 'creatorWorks') void loadCreatorWorks(cwKeyword.trim());
  };

  const fileRef = useRef<HTMLInputElement>(null);
  const fileImport = useMaterialFiles('discover', busy !== null, load, fileRef);
  const fileExport = useMaterialExport(
    filter, items, loading || busy !== null || changing !== null || fileImport.working,
  );

  return (
    <div
      data-testid="page-discover"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="作品发现"
        actions={
          <>
            {fileImport.controls}
            {fileExport.controls}
            <Button variant="primary" size="sm" onClick={() => setPage('creators')}>
              选择采集账号
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="discover-source-tabs" role="tablist" aria-label="作品来源">
          <button
            type="button"
            role="tab"
            aria-selected={sourceView === 'references'}
            className={'chip' + (sourceView === 'references' ? ' is-on' : '')}
            onClick={() => switchSource('references')}
          >
            参考素材（链接/导入）
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceView === 'creatorWorks'}
            className={'chip' + (sourceView === 'creatorWorks' ? ' is-on' : '')}
            onClick={() => switchSource('creatorWorks')}
          >
            对标达人作品{cwWorks.length > 0 ? `（${cwWorks.length}）` : ''}
          </button>
        </div>
        {sourceView === 'creatorWorks' ? (
          <div className="creator-works-view" data-testid="discover-creator-works">
            <div className="radar-toolbar" style={{ paddingLeft: 0, paddingRight: 0 }}>
              <input
                className="input"
                style={{ maxWidth: 260 }}
                type="search"
                aria-label="搜索对标作品标题或达人"
                placeholder="搜索标题或达人…"
                value={cwKeyword}
                onChange={(event) => setCwKeyword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && !cwBusy) {
                    event.preventDefault();
                    void loadCreatorWorks(cwKeyword.trim());
                  }
                }}
              />
              <Button size="sm" disabled={cwBusy} onClick={() => void loadCreatorWorks(cwKeyword.trim())}>
                {cwBusy ? '加载中…' : '搜索'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={cwBusy}
                onClick={() => {
                  setCwKeyword('');
                  void loadCreatorWorks('');
                }}
              >
                刷新列表
              </Button>
              <div className="spacer" />
              <span className="text-xs muted">{cwBusy ? '读取中…' : `共 ${cwWorks.length} 条`}</span>
            </div>
            {cwError ? (
              <div className="workflow-note is-warning" role="alert">
                {cwError}
              </div>
            ) : cwBusy && cwWorks.length === 0 ? (
              <div className="trend-empty">正在读取对标作品…</div>
            ) : cwWorks.length === 0 ? (
              <EmptyState
                icon="users"
                title="还没有抓取到对标达人作品"
                description="去『达人库』添加对标博主，然后在右侧详情点「同步作品」（需本机 Chrome 已登录）或「导入作品 CSV」；抓到的作品会出现在这里。"
                action={
                  <Button variant="primary" size="sm" onClick={() => setPage('creators')}>
                    去达人库抓取
                  </Button>
                }
              />
            ) : (
              <div className="material-list" data-testid="creator-works-list">
                {cwWorks.map((work, index) => (
                  <div key={work.id} className="material-row">
                    <span className="material-rank tabular-nums">{String(index + 1).padStart(2, '0')}</span>
                    {work.coverUrl ? (
                      <img
                        className="material-cover"
                        src={work.coverUrl}
                        alt=""
                        loading="lazy"
                        style={{ width: 88, height: 64, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                      />
                    ) : null}
                    <div className="material-main">
                      <div className="material-title">{work.title}</div>
                      <div className="material-meta">
                        <span className="badge is-accent">
                          {CHANNEL_PLATFORM_LABELS[work.platform] ?? work.platform}
                        </span>
                        <span>{work.creatorName || '未关联达人'}</span>
                        <span>播放 {metricText(work.views)}</span>
                        <span>赞 {metricText(work.likes)}</span>
                        <span>藏 {metricText(work.collects)}</span>
                        {work.publishedAt ? <span>发布 {work.publishedAt.slice(0, 10)}</span> : null}
                        {work.hasTranscript ? <span className="badge is-success">含逐字稿</span> : null}
                      </div>
                    </div>
                    <div className="material-actions">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy === 'open-work'}
                        onClick={() => void openCreatorWork(work.id)}
                      >
                        {busy === 'open-work' ? '打开中…' : '选题拆解'}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
        {fileImport.notice}
        <div className="share-box">
          <input
            className="input"
            data-testid="discover-share-input" aria-label="分享口令或链接" disabled={busy === 'resolve'}
            value={shareInput}
            placeholder="粘贴抖音分享口令、短链或作品链接，也支持小红书、B 站、YouTube 等"
            onChange={(event) => setShareInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat && !busy) {
                event.preventDefault();
                void parseShare();
              }
            }}
          />
          <Button
            variant="primary"
            size="sm"
            data-testid="discover-parse"
            disabled={busy !== null || !shareInput.trim()}
            onClick={() => void parseShare()}
          >
            {busy === 'resolve' ? '解析中…' : isDouyin ? '抖音直连解析' : '解析'}
          </Button>
        </div>

        {isDouyin && <p className="field-hint" role="status">
          {busy === 'resolve' ? '正在解析抖音公开链接…' : '抖音公开链接直连，无需密钥。'}
        </p>}
        {savedDouyin && (
          <div className="workflow-note" data-testid="douyin-saved">
            <span role="status" style={{ flex: '1 1 220px', overflowWrap: 'anywhere' }}>
              已保存到抖音素材库：<strong>{savedDouyin.title}</strong>
              {!loading && !savedInList && <small style={{ display: 'block' }}>当前列表未显示这条素材，原有筛选已保留。</small>}
            </span>
            <Button variant="secondary" size="sm" onClick={() => setViewingDouyin(savedDouyin)}>
              查看已存内容
            </Button>
            {!loading && !savedInList && (
              <Button size="sm" variant="ghost" onClick={() => { setColumn('douyin'); clearFilters(); }}>
                清除筛选并切到抖音
              </Button>
            )}
            <button type="button" className="icon-btn" aria-label="关闭保存回执" onClick={() => setSavedDouyin(null)}>
              <Icon name="x" size={16} />
            </button>
          </div>
        )}

        {(items.length > 0 || columns.some((entry) => (entry.count ?? 0) > 0)) && (
          <details className="discover-signals-fold" data-testid="discover-signals">
            <summary>样本概览 · 本页排行与栏目分布</summary>
            <DiscoverSignals
              columns={columns}
              items={items}
              sort={sort}
              loading={loading}
              activeColumn={column}
              onColumn={setColumn}
            />
          </details>
        )}

        <div className="discover-tabs">
          {columns
            .map((entry) => (
            <button
              key={entry.key}
              type="button"
              className={`chip${column === entry.key ? ' is-on' : ''}`}
              aria-pressed={column === entry.key} onClick={() => setColumn(entry.key)}
            >
              {entry.label}
              {status === 'active' ? <span className="chip-count">{countOf(entry.key)}</span> : null}
            </button>
          ))}
        </div>

        <div className="radar-toolbar" style={{ paddingLeft: 0, paddingRight: 0 }}>
          <input
            className="input"
            style={{ maxWidth: 220 }}
            ref={searchField}
            type="search" aria-label="搜索标题或作者" value={keyword}
            placeholder="标题、作者或正文"
            onChange={(event) => setKeyword(event.target.value)}
          />
          <select
            className="select"
            style={{ width: 130, height: 30 }}
            aria-label="素材排序" value={sort}
            onChange={(event) => setSort(event.target.value as typeof sort)}
          >
            <option value="latest">最新入库</option>
            <option value="likes">点赞最多</option>
            <option value="collects">收藏最多</option>
            <option value="fans">粉丝最多</option>
            <option value="lowfan">低粉爆款</option>
            <option value="engage">互动率最高</option>
            <option value="collectRate">收藏率最高</option>
          </select>
          <select className="select" aria-label="素材状态" style={{width:110}} value={status} onChange={(e) => setListStatus(e.target.value as typeof status)}>
            <option value="active">正常素材</option>
            <option value="hidden">已隐藏</option>
            <option value="junk">不合适</option>
          </select>
          <button
            type="button"
            className={`chip${starredOnly ? ' is-on' : ''}`}
            aria-pressed={starredOnly} onClick={() => setStarredOnly((value) => !value)}
          >
            收藏
          </button>
          <button
            type="button"
            className={`chip${lowFansOnly ? ' is-on' : ''}`}
            aria-pressed={lowFansOnly} onClick={() => setLowFansOnly((value) => !value)}
          >
            低粉账号
          </button>
          {keyword || starredOnly || lowFansOnly || status !== 'active' || sort !== 'latest' ? (
            <Button variant="ghost" size="sm" onClick={clearFilters}>清除筛选</Button>
          ) : null}
          <div className="spacer" />
          <span className="text-xs muted">{loading ? '读取中…' : `已显示 ${items.length} 条`}</span>
        </div>

        {fileExport.selection}
        {!readFailure?.append && listIssue}
        {loading && items.length === 0 ? (
          <div className="trend-empty">正在载入素材…</div>
        ) : readFailure && items.length === 0 ? null : items.length === 0 ? (
          <EmptyState
            icon="radar"
            title={keyword || starredOnly || lowFansOnly || status !== 'active' ? '当前筛选没有匹配的素材' : '当前栏目暂无素材'}
            description={keyword || starredOnly || lowFansOnly || status !== 'active' ? '调整筛选或切换栏目查看其他素材。' : '点击「拉取最新」，或粘贴分享链接，再确认入库。'}
          />
        ) : (
          <div className="material-list" data-testid="discover-list">
            {items.map((item, index) => (
              <div key={item.id} className="material-row" aria-busy={changing === item.id}>
                {fileExport.checkbox(item)}
                <span className="material-rank tabular-nums">
                  {String(index + 1).padStart(2, '0')}
                </span>
                {item.coverUrl ? (
                  <img
                    className="material-cover"
                    src={item.coverUrl}
                    alt=""
                    loading="lazy"
                    style={{
                      width: 88,
                      height: 64,
                      objectFit: 'cover',
                      borderRadius: 6,
                      flexShrink: 0,
                    }}
                  />
                ) : null}
                <div className="material-main">
                  <div className="material-title">{item.title}</div>
                  <div className="material-meta">
                    <span className="badge is-accent">
                      {CHANNEL_PLATFORM_LABELS[item.platform] ?? item.platform}
                    </span>
                    <span>{item.category}</span>
                    {item.author.length > 0 ? <span>{item.author}</span> : null}
                    <span>播放 {metricText(item.views)}</span>
                    <span>赞 {metricText(item.likes)}</span>
                    <span>藏 {metricText(item.collects)}</span>
                    <span>粉 {metricText(item.fans)}</span>
                    {item.lowFanScore !== null && item.lowFanScore >= 10 ? (
                      <span className="badge is-accent">低粉分 {Math.round(item.lowFanScore)}</span>
                    ) : null}
                    {item.duplicateCount && item.duplicateCount > 1 ? (
                      <span className="badge is-warning">疑似重复 ×{item.duplicateCount}</span>
                    ) : null}
                    {item.engageRate !== null ? <span>互动 {pctText(item.engageRate)}</span> : null}
                    <span>入库 {formatDateTime(item.observedAt)}</span>
                  </div>
                </div>
                <div className="material-actions">
                  <button
                    type="button"
                    className={`icon-btn${item.isStarred ? ' is-active' : ''}`}
                    style={{ width: 26, height: 26 }}
                    disabled={changing !== null}
                    aria-label={(item.isStarred ? '取消收藏：' : '收藏：') + item.title}
                    onClick={() => changeRow(item, 'star')}
                    aria-pressed={item.isStarred} title={item.isStarred ? '取消收藏' : '收藏'}
                  >
                    <Icon name="star" size={13} />
                  </button>
                  {item.platform === 'douyin' && item.source === 'url_fetch' && (
                    <Button variant="secondary" size="sm" onClick={() => setViewingDouyin(item)}>
                      查看素材
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => navigateToBreakdown(item.id)}>
                    视频拆解
                  </Button>
                  {status !== 'active' ? <Button variant="secondary" size="sm" disabled={changing !== null} onClick={() => changeRow(item, 'active')}>恢复</Button> : <>
                  <Button variant="ghost" size="sm" disabled={changing !== null} onClick={() => changeRow(item, 'hidden')}>
                    隐藏
                  </Button>
                  <Button variant="ghost" size="sm" disabled={changing !== null} onClick={() => changeRow(item, 'junk')}>
                    不合适
                  </Button></>}
                </div>
              </div>
            ))}
            {readFailure?.append ? listIssue : (hasMore || items.length >= PAGE_SIZE) && (
              <div className="row" style={{ justifyContent: 'center', padding: 12 }}>
                {hasMore ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={loading || changing !== null}
                    onClick={() => void load(true)}
                  >
                    {loading ? '加载中…' : '加载更多'}
                  </Button>
                ) : (
                  <span className="text-xs muted">已显示全部 {items.length} 条</span>
                )}
                <Button variant="ghost" size="sm" onClick={() => {
                  searchField.current?.focus({ preventScroll: true });
                  searchField.current?.scrollIntoView({ block: 'center' });
                }}>
                  返回筛选
                </Button>
              </div>
            )}
          </div>
        )}
          </>
        )}
      </div>

      {viewingDouyin && (
        <Modal
          title="已存抖音素材"
          testId="douyin-saved-detail"
          onClose={() => setViewingDouyin(null)}
          footer={<Button variant="secondary" onClick={() => setViewingDouyin(null)}>返回素材库</Button>}
        >
          <section className="dy-result" style={{ userSelect: 'text' }}>
            <p className="dy-title">{viewingDouyin.title}</p>
            <small>{viewingDouyin.author && viewingDouyin.author + ' · '}入库 {formatDateTime(viewingDouyin.observedAt)}</small>
            {viewingDouyin.url && <div className="dy-url"><span>{viewingDouyin.url}</span></div>}
            <div>
              <small>保存的逐字稿 · 只读</small>
              {viewingDouyin.contentText.trim() ? (
                <p data-testid="douyin-saved-text">{viewingDouyin.contentText}</p>
              ) : <p>这条素材只保存了基础信息，没有逐字稿。</p>}
            </div>
          </section>
        </Modal>
      )}
      {resolved === null ? null : (
        <Modal
          title={direct ? '核对抖音作品' : '解析结果确认与接续'}
          testId="resolve-confirm-modal"
          onClose={closeResult}
          footer={
            <>
              <Button variant="ghost" disabled={busy === 'save'} onClick={closeResult}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'save' || (direct && (!resolved.itemId || !materialTitle.trim()))}
                onClick={() => void saveResolved()}
              >
                {busy === 'save' ? '保存中…' : direct ? '保存到素材库' : '保存基础信息入库'}
              </Button>
            </>
          }
        >
          {direct ? (
            <>
              <DouyinResult item={resolved} />
              {resolved.itemId && <div className="field">
                <label className="field-label" htmlFor="douyin-label">本地素材名称 · 可修改</label>
                <input className="input" id="douyin-label" value={materialTitle}
                  disabled={busy === 'save'} onChange={e => setMaterialTitle(e.target.value)} />
                {resolved.shareTitle && <Button size="sm" variant="ghost" disabled={busy === 'save'}
                  onClick={() => setMaterialTitle(resolved.shareTitle || '')}>用分享文案命名</Button>}
              </div>}
            </>
          ) : <>
          <div className="row-between">
            <span className="badge is-accent">
              {CHANNEL_PLATFORM_LABELS[resolved.platform] ?? resolved.platform}
            </span>
            <span className={`badge${resolved.status === 'ok' ? ' is-success' : ' is-warning'}`}>
              {resolved.status === 'ok' ? '解析完整' : '信息不完整'}
            </span>
          </div>
          <div className="text-sm" style={{ fontWeight: 600 }}>
            {resolved.title}
          </div>
          <div className="text-xs muted">
            {resolved.author} · {resolved.canonicalUrl}
          </div>
          <div className="material-meta">
            <span>播放 {metricText(resolved.metrics.views)}</span>
            <span>赞 {metricText(resolved.metrics.likes)}</span>
            <span>藏 {metricText(resolved.metrics.collects)}</span>
            <span>粉 {metricText(resolved.metrics.fans)}</span>
          </div>
          {resolved.missingHints.length > 0 ? (
            <div className="deconstruct-block" style={{ color: 'var(--md-warn)' }}>
              {resolved.missingHints.map((hint) => (
                <div key={hint} className="text-xs">
                  · {hint}
                </div>
              ))}
            </div>
          ) : null}
          </>}
          {(!direct || resolved.itemId) && <div className="field">
            <label className="field-label" htmlFor="resolved-copy">
              {direct ? (resolved.transcript ? '公开字幕 · 入库前可校对' : '手动补录逐字稿（可选）') : '口播/正文补录（可选，缺失时保存基础信息）'}
            </label>
            <textarea
              className="textarea"
              rows={5}
              id="resolved-copy" aria-label="口播或正文补录" disabled={busy === 'save'} value={transcriptInput}
              onChange={(event) => setTranscriptInput(event.target.value)}
              placeholder="可粘贴口播文案或文章正文，后续拆解将直接使用。"
            />
            {direct && <p className="field-hint">只保存已确认的名称与文字，不下载视频，不覆盖已有作品。</p>}
          </div>}
        </Modal>
      )}
    </div>
  );
}
