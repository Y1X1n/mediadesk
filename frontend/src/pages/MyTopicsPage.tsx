import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  TopicAnalysisFilterDto,
  TopicCollectionDto,
  TopicItemDto,
} from '../shared/types';
import { formatDateTime } from '../shared/types';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { Icon } from '../components/Icons';
import { useToast } from '../components/ui/Toast';
import { errorMessage, unwrap } from '../lib/api';

function num(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('zh-CN');
}

const ANALYSIS_OPTIONS: Array<{ value: TopicAnalysisFilterDto; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'both', label: '双项完成' },
  { value: 'comments', label: '仅评论分析' },
  { value: 'breakdown', label: '仅深度拆解' },
  { value: 'pending', label: '待分析' },
];

export function MyTopicsPage(): ReactNode {
  const { navigateToBreakdown } = useApp();
  const toast = useToast();
  const [collections, setCollections] = useState<TopicCollectionDto[]>([]);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<TopicAnalysisFilterDto>('all');
  const [topicSort, setTopicSort] = useState<'latest' | 'topicscore'>('latest');
  const [keyword, setKeyword] = useState('');
  const [items, setItems] = useState<TopicItemDto[]>([]);
  const [newName, setNewName] = useState('');
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TopicCollectionDto | null>(null);
  const [deletingCollection, setDeletingCollection] = useState(false);

  const loadCollections = useCallback(async () => {
    try {
      setCollections(await unwrap(window.mediadesk.topics.collections()));
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  }, [toast]);

  const togglePicked = (id: string): void => {
    setPicked((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
  };

  const runBatch = async (): Promise<void> => {
    if (picked.length === 0) return;
    setBatchBusy(true);
    try {
      const result = await unwrap(window.mediadesk.breakdown.runBatch({ referenceIds: picked }));
      toast.notify(
        `批量拆解完成：成功 ${result.succeeded} 条，失败 ${result.failed} 条。`,
        result.failed > 0 ? 'info' : 'success',
      );
      setPicked([]);
      await loadItems();
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  const removeCollection = async (): Promise<void> => {
    if (deleteTarget === null) return;
    setDeletingCollection(true);
    try {
      await unwrap(window.mediadesk.topics.deleteCollection(deleteTarget.id));
      setDeleteTarget(null);
      setCollectionId(null);
      await loadCollections();
      toast.notify('分组已删除，其中的素材仍保留在全部选题中。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setDeletingCollection(false);
    }
  };

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await unwrap(
        window.mediadesk.topics.list({
          ...(collectionId === null ? {} : { collectionId }),
          analysis,
          ...(keyword.trim().length === 0 ? {} : { keyword: keyword.trim() }),
          ...(topicSort === 'latest' ? {} : { sort: topicSort }),
        }),
      );
      setItems(rows);
      setPicked([]);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [analysis, collectionId, keyword, toast, topicSort]);

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadItems(), 250);
    return () => window.clearTimeout(timer);
  }, [loadItems]);

  const createCollection = async (): Promise<void> => {
    if (newName.trim().length === 0) return;
    try {
      const created = await unwrap(
        window.mediadesk.topics.createCollection({ name: newName.trim() }),
      );
      setNewName('');
      await loadCollections();
      setCollectionId(created.id);
      toast.notify('分组已创建。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const assign = async (referenceId: string, target: string): Promise<void> => {
    if (target.length === 0) return;
    try {
      await unwrap(window.mediadesk.topics.assign(referenceId, target));
      await Promise.all([loadCollections(), loadItems()]);
      toast.notify('已加入分组。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  const remove = async (referenceId: string): Promise<void> => {
    if (collectionId === null) return;
    try {
      await unwrap(window.mediadesk.topics.remove(referenceId, collectionId));
      await Promise.all([loadCollections(), loadItems()]);
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    }
  };

  return (
    <div
      data-testid="page-topics"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="我的选题"
        subtitle="自定义分组目录与双维分析筛选"
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => void loadItems()}>
              <Icon name="refresh" size={13} />
              刷新
            </Button>
          </>
        }
      />
      <div
        className="page-canvas"
        style={{ display: 'flex', minHeight: 0, padding: '4px 24px 24px' }}
      >
        <aside className="creator-list" style={{ width: 240 }}>
          <div className="section-title">分组目录</div>
          <div className="row" style={{ marginBottom: 10 }}>
            <input
              className="input"
              style={{ height: 28 }}
              value={newName}
              placeholder="新分组名称"
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void createCollection();
              }}
            />
            <Button variant="secondary" size="sm" onClick={() => void createCollection()}>
              新建
            </Button>
          </div>
          <button
            type="button"
            className={`creator-item${collectionId === null ? ' is-active' : ''}`}
            onClick={() => setCollectionId(null)}
          >
            <span className="creator-item-main">
              <span className="creator-name">全部选题</span>
              <span className="creator-meta">{items.length} 条</span>
            </span>
          </button>
          {collections.map((collection) => (
            <button
              key={collection.id}
              type="button"
              className={`creator-item${collectionId === collection.id ? ' is-active' : ''}`}
              onClick={() => setCollectionId(collection.id)}
            >
              <span className="creator-item-main">
                <span className="creator-name">{collection.name}</span>
                <span className="creator-meta">{collection.itemCount} 条</span>
              </span>
            </button>
          ))}
        </aside>
        <section className="creator-detail">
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
              style={{ width: 150, height: 30 }}
              value={analysis}
              onChange={(event) => setAnalysis(event.target.value as TopicAnalysisFilterDto)}
            >
              {ANALYSIS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ width: 130, height: 30 }}
              value={topicSort}
              data-testid="topics-sort"
              aria-label="选题排序"
              onChange={(event) => setTopicSort(event.target.value as 'latest' | 'topicscore')}
            >
              <option value="latest">最新入库</option>
              <option value="topicscore">选题评分最高</option>
            </select>
            <span className="text-xs muted">共 {items.length} 条 · 缺失指标显示 —
            </span>
            <Button
              variant="secondary"
              size="sm"
              data-testid="topics-batch-breakdown"
              disabled={picked.length === 0 || batchBusy}
              onClick={() => void runBatch()}
            >
              {batchBusy ? '拆解中…' : `批量拆解（${picked.length}）`}
            </Button>
            {collectionId !== null ? (
              <Button
                variant="ghost"
                size="sm"
                data-testid="topics-delete-collection"
                onClick={() => {
                  const found = collections.find((c) => c.id === collectionId);
                  if (found) setDeleteTarget(found);
                }}
              >
                删除当前分组
              </Button>
            ) : null}
          </div>
          {deleteTarget !== null ? (
            <Modal
              title="删除选题分组"
              onClose={() => setDeleteTarget(null)}
              footer={
                <>
                  <Button variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Button>
                  <Button variant="primary" disabled={deletingCollection} onClick={() => void removeCollection()}>
                    {deletingCollection ? '删除中…' : '确认删除'}
                  </Button>
                </>
              }
            >
              <p className="text-sm">
                将删除分组「{deleteTarget.name}」。分组内的素材不会被删除，仍可在「全部选题」中查看。
              </p>
            </Modal>
          ) : null}
          {loading && items.length === 0 ? (
            <div className="trend-empty">正在载入选题…</div>
          ) : items.length === 0 ? (
            <EmptyState
              icon="star"
              title="当前筛选下没有选题"
              description="先在超爆选题/热门资讯把素材加入选题库，再按分组与双维状态筛选。"
            />
          ) : (
            <div className="topic-grid">
              {items.map((item) => (
                <div key={item.id} className="topic-card">
                  <div className="topic-card-title">
                    <input
                      type="checkbox"
                      data-testid={`topic-pick-${item.id}`}
                      checked={picked.includes(item.id)}
                      onChange={() => togglePicked(item.id)}
                      aria-label="选择批量拆解"
                    />{' '}
                    {item.title}
                  </div>
                  <div className="topic-card-meta">
                    <span className="badge is-accent">{item.platform}</span>
                    {item.collectionIds.map((id) => {
                      const found = collections.find((collection) => collection.id === id);
                      return found === undefined ? null : (
                        <span key={id} className="badge">
                          {found.name}
                        </span>
                      );
                    })}
                  </div>
                  {item.topicScore !== null ? (
                    <div className="text-xs muted" data-testid={`topic-score-${item.id}`}>
                      <span className={`badge${item.topicScore >= 70 ? ' is-accent' : ''}`}>
                        选题分 {Math.round(item.topicScore)}
                      </span>{' '}
                      需求 {item.topicDemand === null ? '—' : Math.round(item.topicDemand)} · 时效{' '}
                      {item.topicTimeliness === null ? '—' : Math.round(item.topicTimeliness)} · 传播{' '}
                      {item.topicSpread === null ? '—' : Math.round(item.topicSpread)} · 匹配{' '}
                      {item.topicMatch === null ? '—' : Math.round(item.topicMatch)} · 成本{' '}
                      {item.topicCost === null ? '—' : Math.round(item.topicCost)}
                    </div>
                  ) : null}
                  <div className="topic-stats">
                    <div>
                      <span>粉</span>
                      <b className="tabular-nums">{num(item.fans)}</b>
                    </div>
                    <div>
                      <span>赞</span>
                      <b className="tabular-nums">{num(item.likes)}</b>
                    </div>
                    <div>
                      <span>藏</span>
                      <b className="tabular-nums">{num(item.collects)}</b>
                    </div>
                    <div>
                      <span>藏赞比</span>
                      <b className="tabular-nums">
                        {item.collects === null || item.likes === null || item.likes === 0
                          ? '—'
                          : (item.collects / item.likes).toFixed(2)}
                      </b>
                    </div>
                  </div>
                  <div className="topic-slots">
                    <span className={`slot${item.commentAnalysis !== null ? ' is-done' : ''}`}>
                      评论分析 {item.commentAnalysis !== null ? '✓' : '—'}
                    </span>
                    <span className={`slot${item.deepBreakdown !== null ? ' is-done' : ''}`}>
                      深度拆解 {item.deepBreakdown !== null ? '✓' : '—'}
                    </span>
                  </div>
                  <div className="text-xs muted">入库 {formatDateTime(item.observedAt)}</div>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => navigateToBreakdown(item.id)}
                    >
                      视频拆解 →
                    </Button>
                    <select
                      className="select"
                      style={{ width: 120, height: 27 }}
                      value={collectionId ?? ''}
                      onChange={(event) => void assign(item.id, event.target.value)}
                    >
                      <option value="">加入分组</option>
                      {collections.map((collection) => (
                        <option key={collection.id} value={collection.id}>
                          {collection.name}
                        </option>
                      ))}
                    </select>
                    {collectionId === null ? null : (
                      <Button variant="ghost" size="sm" onClick={() => void remove(item.id)}>
                        移出当前组
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
