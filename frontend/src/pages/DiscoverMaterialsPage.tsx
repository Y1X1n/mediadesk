import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DiscoverColumnDto,
  MaterialFilterDto,
  ReferenceDto,
  ResolvedContentItemDto,
} from '../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../shared/types';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { useApp } from '../state/AppContext';
import { PAGE_SIZE, appendDedup, errorMessage, unwrap, pctText } from '../lib/api';

function metricText(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

export function DiscoverMaterialsPage(): ReactNode {
  const toast = useToast();
  const { navigateToBreakdown } = useApp();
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
  const [materialsStatus, setMaterialsStatus] = useState('');

  const [shareInput, setShareInput] = useState('');
  const [resolved, setResolved] = useState<ResolvedContentItemDto | null>(null);
  const [transcriptInput, setTranscriptInput] = useState('');

  const filter = useMemo<MaterialFilterDto>(
    () => ({
      column,
      ...(keyword.trim().length === 0 ? {} : { keyword: keyword.trim() }),
      ...(starredOnly ? { starredOnly: true } : {}),
      ...(lowFansOnly ? { lowFansOnly: true } : {}),
      sort,
    }),
    [column, keyword, sort, starredOnly, lowFansOnly],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, freshColumns] = await Promise.all([
        unwrap(window.mediadesk.discover.list({ ...filter, limit: PAGE_SIZE, offset: 0 })),
        unwrap(window.mediadesk.discover.columns()),
      ]);
      setItems(list);
      setColumns(freshColumns);
      setHasMore(list.length >= PAGE_SIZE);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [filter, toast]);

  const loadMore = async (): Promise<void> => {
    setLoading(true);
    try {
      const next = await unwrap(
        window.mediadesk.discover.list({ ...filter, limit: PAGE_SIZE, offset: items.length }),
      );
      setItems((prev) => appendDedup(prev, next));
      setHasMore(next.length >= PAGE_SIZE);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const status = (await unwrap(window.mediadesk.materials.status())) as {
          referencesByPlatform?: Record<string, number>;
          trackedCreators?: number;
          aihotNewsItems?: number;
        };
        const byPlatform = status.referencesByPlatform ?? {};
        const parts = Object.entries(byPlatform).filter(([, n]) => n > 0);
        const extra: string[] = [];
        if (status.trackedCreators) extra.push(`追踪创作者 ${status.trackedCreators}`);
        if (status.aihotNewsItems) extra.push(`AI 热点 ${status.aihotNewsItems}`);
        if (parts.length > 0 || extra.length > 0) {
          const totalRefs = parts.reduce((sum, [, n]) => sum + n, 0);
          setMaterialsStatus(
            `本地素材 ${totalRefs} 条${extra.length > 0 ? ` · ${extra.join(' · ')}` : ''}`,
          );
        }
      } catch {
        // 状态行仅作提示，失败不打扰。
      }
    })();
    void (async () => {
      try {
        setColumns(await unwrap(window.mediadesk.discover.columns()));
      } catch {
        setColumns([]);
      }
    })();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  const importLaowangba = async (): Promise<void> => {
    setBusy('lw-import');
    try {
      const result = await unwrap(
        window.mediadesk.materials.importLaowangba({
          dir: '/Users/mima0000/laowangba-learner/data',
        }),
      );
      const materials = (result.materials ?? {}) as Record<
        string,
        { inserted?: number; updated?: number }
      >;
      const part = (name: string): string => {
        const stats = materials[name];
        return stats ? `新增 ${stats.inserted ?? 0}、更新 ${stats.updated ?? 0}` : '';
      };
      toast.notify(
        `明日之星导入完成：抖音 ${part('douyin')}；小红书 ${part('xiaohongshu')}。`,
        'success',
      );
      await load();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const sync = async (): Promise<void> => {
    setBusy('sync');
    try {
      const result = await unwrap(window.mediadesk.discover.sync(column));
      toast.notify(
        `${result.note}：新增 ${result.inserted}，更新 ${result.updated}`,
        result.fetched > 0 ? 'success' : 'info',
      );
      await load();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const parseShare = async (): Promise<void> => {
    if (shareInput.trim().length === 0) {
      toast.notify('请粘贴分享口令或链接。', 'error');
      return;
    }
    setBusy('resolve');
    try {
      const result = await unwrap(window.mediadesk.resolver.resolve(shareInput.trim(), true));
      setResolved(result);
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
    try {
      await unwrap(
        window.mediadesk.discover.importResolved({
          ...resolved,
          transcript:
            transcriptInput.trim().length > 0 ? transcriptInput.trim() : resolved.transcript,
        }),
      );
      setResolved(null);
      setShareInput('');
      await load();
      toast.notify('已保存到选题素材库。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const setStatus = async (item: ReferenceDto, status: string): Promise<void> => {
    try {
      await unwrap(window.mediadesk.discover.setStatus(item.id, status));
      await load();
      toast.notify(status === 'junk' ? '已标记为不合适。' : '已隐藏该素材。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const toggleStar = async (item: ReferenceDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.radar.toggleStar(item.id));
      await load();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const countOf = (key: string): number => {
    return columns.find((entry) => entry.key === key)?.count ?? 0;
  };

  return (
    <div
      data-testid="page-discover"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="超爆选题"
        subtitle="8 大栏目自动拉新、口令解析与高密阅读流"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void (async () => {
                  try {
                    await unwrap(window.mediadesk.discover.exportCsv(filter));
                    toast.notify('素材 CSV 已导出。', 'success');
                  } catch (error) {
                    toast.notify(errorMessage(error), 'error');
                  }
                })();
              }}
            >
              导出 CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="discover-import-laowangba"
              disabled={busy === 'lw-import'}
              onClick={() => void importLaowangba()}
            >
              {busy === 'lw-import' ? '导入中…' : '导入明日之星数据'}
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="discover-sync"
              disabled={busy === 'sync'}
              onClick={() => void sync()}
            >
              {busy === 'sync' ? '拉取中…' : '拉取最新'}
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="share-box">
          <input
            className="input"
            data-testid="discover-share-input"
            value={shareInput}
            placeholder="粘贴抖音/小红书/B站/YouTube/公众号分享口令或链接，自动四层解析"
            onChange={(event) => setShareInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void parseShare();
              }
            }}
          />
          <Button
            variant="primary"
            size="sm"
            data-testid="discover-parse"
            disabled={busy === 'resolve'}
            onClick={() => void parseShare()}
          >
            {busy === 'resolve' ? '解析中…' : '解析'}
          </Button>
        </div>

        {materialsStatus ? (
          <p className="text-xs muted" style={{ margin: '0 0 8px' }} data-testid="discover-materials-status">
            {materialsStatus}
          </p>
        ) : null}
        <div className="discover-tabs">
          {columns
            .filter((entry) => countOf(entry.key) > 0 || column === entry.key)
            .map((entry) => (
            <button
              key={entry.key}
              type="button"
              className={`chip${column === entry.key ? ' is-on' : ''}`}
              onClick={() => setColumn(entry.key)}
            >
              {entry.label}
              <span className="chip-count">{countOf(entry.key)}</span>
            </button>
          ))}
        </div>

        <div className="radar-toolbar" style={{ paddingLeft: 0, paddingRight: 0 }}>
          <input
            className="input"
            style={{ maxWidth: 220 }}
            value={keyword}
            placeholder="搜索标题/作者"
            onChange={(event) => setKeyword(event.target.value)}
          />
          <select
            className="select"
            style={{ width: 130, height: 30 }}
            value={sort}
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
          <button
            type="button"
            className={`chip${starredOnly ? ' is-on' : ''}`}
            onClick={() => setStarredOnly((value) => !value)}
          >
            收藏
          </button>
          <button
            type="button"
            className={`chip${lowFansOnly ? ' is-on' : ''}`}
            onClick={() => setLowFansOnly((value) => !value)}
          >
            低粉高赞
          </button>
          <div className="spacer" />
          <span className="text-xs muted">共 {items.length} 条 · 缺失指标显示 —</span>
        </div>

        {loading && items.length === 0 ? (
          <div className="trend-empty">正在载入素材…</div>
        ) : items.length === 0 ? (
          <EmptyState
            icon="radar"
            title="当前栏目暂无素材"
            description="点「拉取最新」真实拉新，或粘贴分享口令解析入库；缺失指标不会伪造为 0。"
          />
        ) : (
          <div className="material-list" data-testid="discover-list">
            {items.map((item, index) => (
              <div key={item.id} className="material-row">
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
                    {item.engageRate !== null ? <span>互动 {pctText(item.engageRate)}</span> : null}
                    <span>入库 {formatDateTime(item.observedAt)}</span>
                  </div>
                </div>
                <div className="material-actions">
                  <button
                    type="button"
                    className={`icon-btn${item.isStarred ? ' is-active' : ''}`}
                    style={{ width: 26, height: 26 }}
                    onClick={() => void toggleStar(item)}
                    title="收藏"
                  >
                    <Icon name="star" size={13} />
                  </button>
                  <Button variant="ghost" size="sm" onClick={() => navigateToBreakdown(item.id)}>
                    视频拆解
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void setStatus(item, 'hidden')}>
                    隐藏
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void setStatus(item, 'junk')}>
                    不合适
                  </Button>
                </div>
              </div>
            ))}
            {hasMore ? (
              <div className="row" style={{ justifyContent: 'center', padding: 12 }}>
                <Button variant="secondary" size="sm" disabled={loading} onClick={() => void loadMore()}>
                  {loading ? '加载中…' : '加载更多'}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {resolved === null ? null : (
        <Modal
          title="解析结果确认与接续"
          testId="resolve-confirm-modal"
          onClose={() => setResolved(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setResolved(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy === 'save'}
                onClick={() => void saveResolved()}
              >
                保存基础信息入库
              </Button>
            </>
          }
        >
          <div className="row-between">
            <span className="badge is-accent">
              {CHANNEL_PLATFORM_LABELS[resolved.platform] ?? resolved.platform}
            </span>
            <span className={`badge${resolved.status === 'ok' ? ' is-success' : ' is-warning'}`}>
              {resolved.status === 'ok' ? '解析完整' : '诚实降级 partial'}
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
          <div className="field">
            <label className="field-label">口播/正文补录（可选，缺失时保存基础信息）</label>
            <textarea
              className="textarea"
              rows={5}
              value={transcriptInput}
              onChange={(event) => setTranscriptInput(event.target.value)}
              placeholder="可粘贴口播文案或文章正文，后续拆解将直接使用。"
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
