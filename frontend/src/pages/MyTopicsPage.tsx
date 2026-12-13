import '../styles/workflows.css';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { topicJournal } from '../lib/topicBatch';
import type { TopicAnalysisFilterDto, TopicCollectionDto, TopicItemDto } from '../shared/types';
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
  const { navigateToBreakdown, setPage, info, loading: starting } = useApp();
  const toast = useToast();
  const [collections, setCollections] = useState<TopicCollectionDto[]>([]);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<TopicAnalysisFilterDto>('all');
  const [topicSort, setTopicSort] = useState<'latest' | 'topicscore'>('latest');
  const [keyword, setKeyword] = useState('');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TopicCollectionDto | null>(null);
  const [deletingCollection, setDeletingCollection] = useState(false);
  const [editingMembership, setEditingMembership] = useState(false);
  const [groupError, setGroupError] = useState('');
  const [listError, setListError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [checkingIssues, setCheckingIssues] = useState(false);
  const [selected, setPicked] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<{ key: string; rows: TopicItemDto[] }>({
    key: '',
    rows: [],
  });
  const journal = topicJournal(info?.engine.workspaceRoot ?? '');
  const receipt = useSyncExternalStore(journal.subscribe, journal.getSnapshot);
  const batchBusy = receipt.running;
  const groupBusy = creating || deletingCollection || editingMembership;
  const reviewing = checkingIssues && receipt.issues.length > 0;
  const filter = useMemo(
    () =>
      reviewing
        ? { referenceIds: receipt.issues.map((row) => row.referenceId) }
        : {
            collectionId: collectionId ?? undefined,
            keyword: keyword.trim(),
            analysis,
            sort: topicSort,
          },
    [analysis, collectionId, keyword, topicSort, reviewing, receipt],
  );
  const key = JSON.stringify(filter);
  const items = snapshot.key === key ? snapshot.rows : [];
  // Never submit hidden items from another group, search or selection.
  const picked = selected.filter((id) => items.some((item) => item.id === id));
  const reload = () => setRefresh((current) => current + 1);

  useEffect(() => {
    let current = true;
    void unwrap(window.mediadesk.topics.collections())
      .then((rows) => {
        if (!current) return;
        setCollections(rows);
        setGroupError('');
        setCollectionId((id) => (id && !rows.some((row) => row.id === id) ? null : id));
      })
      .catch((err) => {
        if (current) setGroupError(errorMessage(err));
      });
    return () => {
      current = false;
    };
  }, [refresh]);

  useEffect(() => {
    if (batchBusy) return;
    setPicked(receipt.issues.filter((row) => !row.unknown).map((row) => row.referenceId));
    if (!receipt.issues.length) setCheckingIssues(false);
  }, [receipt, batchBusy]);

  useEffect(() => {
    if (batchBusy) return;
    let current = true;
    setLoading(true);
    setListError('');
    const timer = window.setTimeout(
      () => {
        void unwrap(window.mediadesk.topics.list(filter))
          .then((rows) => {
            if (!current) return;
            setSnapshot({ key, rows });
            setPicked((existing) => existing.filter((id) => rows.some((item) => item.id === id)));
          })
          .catch((error) => {
            if (current) setListError(errorMessage(error));
          })
          .finally(() => {
            if (current) setLoading(false);
          });
      },
      !reviewing && keyword.trim() ? 180 : 0,
    );
    // A slow response (including reads triggered by a group mutation) may not
    // reinstate a previous search, overwrite a new selection, or dismiss a retry.
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [filter, key, refresh, batchBusy, reviewing, keyword]);

  const togglePicked = (id: string): void => {
    setPicked(
      picked.includes(id)
        ? picked.filter((x) => x !== id)
        : picked.length < 10
          ? [...picked, id]
          : picked,
    );
  };

  const runBatch = async (): Promise<void> => {
    if (starting || groupBusy || loading || !journal.begin(picked)) return;
    try {
      const result = await unwrap(window.mediadesk.breakdown.runBatch({ referenceIds: picked }));
      const problems = journal.finish(result.results);
      toast.notify(
        `批量拆解：已确认成功 ${picked.length - problems.length} 条${problems.length ? '，还有 ' + problems.length + ' 条需处理' : ''}。`,
        problems.length ? 'info' : 'success',
      );
    } catch (error) {
      journal.finish([]);
      toast.notify(errorMessage(error), 'error');
    }
  };

  const removeCollection = async (): Promise<void> => {
    if (deleteTarget === null || groupBusy || batchBusy) return;
    setDeletingCollection(true);
    try {
      await unwrap(window.mediadesk.topics.deleteCollection(deleteTarget.id));
      setCollections((rows) => rows.filter((row) => row.id !== deleteTarget.id));
      setDeleteTarget(null);
      setCollectionId(null);
      reload();
      toast.notify('分组已删除，其中的素材仍保留在全部选题中。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setDeletingCollection(false);
    }
  };

  const createCollection = async (): Promise<void> => {
    const name = newName.trim();
    if (!name || groupBusy || batchBusy || reviewing) return;
    if (collections.some((group) => group.name === name)) {
      toast.notify('已有同名分组，请换个名称或直接选择该分组。', 'info');
      return;
    }
    setCreating(true);
    try {
      const created = await unwrap(window.mediadesk.topics.createCollection({ name }));
      setNewName('');
      setCollections((rows) => [...rows.filter((row) => row.id !== created.id), created]);
      setCollectionId(created.id);
      reload();
      toast.notify('分组已创建。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setCreating(false);
    }
  };

  const membership = async (referenceId: string, target: string, join: boolean): Promise<void> => {
    if (!target || batchBusy || groupBusy) return;
    setEditingMembership(true);
    try {
      if (join) await unwrap(window.mediadesk.topics.assign(referenceId, target));
      else await unwrap(window.mediadesk.topics.remove(referenceId, target));
      // Re-read the current view, not the filter captured before this await.
      reload();
      toast.notify(join ? '已加入分组。' : '已移出分组，选题仍在全部选题中。', 'success');
    } catch (error) {
      toast.notify(errorMessage(error), 'error');
    } finally {
      setEditingMembership(false);
    }
  };

  return (
    <div
      data-testid="page-topics"
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <PageHeader
        title="我的选题"
        subtitle="按分组和分析进度整理选题。每次可批量拆解 1 至 10 条。"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={loading || batchBusy || groupBusy}
              onClick={reload}
            >
              <Icon name="refresh" size={13} />
              刷新
            </Button>
          </>
        }
      />
      <div className="page-canvas" style={{ padding: '4px 24px 24px', overflowY: 'auto' }}>
        <div className="row" style={{ flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <span className="section-title" style={{ margin: 0 }}>
            分组
          </span>
          <button
            type="button"
            className={`chip${collectionId === null ? ' is-on' : ''}`}
            data-testid="topics-group-all"
            disabled={batchBusy || creating || reviewing}
            aria-pressed={collectionId === null}
            onClick={() => setCollectionId(null)}
          >
            全部选题
          </button>
          {collections.map((collection) => (
            <button
              key={collection.id}
              type="button"
              className={`chip${collectionId === collection.id ? ' is-on' : ''}`}
              data-testid={`topics-group-${collection.id}`}
              disabled={batchBusy || creating || reviewing}
              aria-pressed={collectionId === collection.id}
              onClick={() => setCollectionId(collection.id)}
            >
              {collection.name}
              <span className="chip-count">{collection.itemCount}</span>
            </button>
          ))}
          <span style={{ flex: 1 }} />
          <input
            className="input"
            style={{ width: 160, height: 28 }}
            aria-label="新分组名称"
            disabled={batchBusy || groupBusy || reviewing}
            value={newName}
            placeholder="新分组名称"
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.repeat)
                void createCollection();
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={groupBusy || batchBusy || reviewing || !newName.trim()}
            onClick={() => void createCollection()}
          >
            新建分组
          </Button>
        </div>
        <section className="creator-detail">
          <div className="radar-toolbar" style={{ paddingLeft: 0, paddingRight: 0 }}>
            <input
              className="input"
              style={{ maxWidth: 220 }}
              type="search"
              aria-label="搜索选题标题或作者"
              disabled={batchBusy || reviewing}
              value={keyword}
              placeholder="搜索标题/作者"
              onChange={(event) => setKeyword(event.target.value)}
            />
            <select
              className="select"
              style={{ width: 150, height: 30 }}
              aria-label="分析进度"
              disabled={batchBusy || reviewing}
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
              disabled={batchBusy || reviewing}
              value={topicSort}
              data-testid="topics-sort"
              aria-label="选题排序"
              onChange={(event) => setTopicSort(event.target.value as 'latest' | 'topicscore')}
            >
              <option value="latest">最新入库</option>
              <option value="topicscore">选题评分最高</option>
            </select>
            {!reviewing && (keyword || analysis !== 'all' || topicSort !== 'latest') ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={batchBusy}
                onClick={() => {
                  setKeyword('');
                  setAnalysis('all');
                  setTopicSort('latest');
                }}
              >
                清除筛选
              </Button>
            ) : null}
            <span className="text-xs muted" role="status">
              {items.length >= 2000 ? '仅显示匹配的前 2000 条' : '共 ' + items.length + ' 条'} ·
              已选 {picked.length}/10
            </span>
            {picked.length > 0 && (
              <Button variant="ghost" size="sm" disabled={batchBusy} onClick={() => setPicked([])}>
                取消选择
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              data-testid="topics-batch-breakdown"
              disabled={starting || loading || picked.length === 0 || batchBusy || groupBusy}
              onClick={() => void runBatch()}
            >
              {batchBusy ? '拆解中…' : `批量拆解（${picked.length}）`}
            </Button>
            {collectionId !== null && !reviewing ? (
              <Button
                variant="ghost"
                size="sm"
                data-testid="topics-delete-collection"
                disabled={batchBusy || groupBusy}
                onClick={() => {
                  const found = collections.find((c) => c.id === collectionId);
                  if (found) setDeleteTarget(found);
                }}
              >
                删除当前分组
              </Button>
            ) : null}
          </div>
          {(groupError || listError) && (
            <div className="workflow-note is-warning" role="alert">
              {groupError && <span>分组未能刷新：{groupError}</span>}
              {listError && (
                <span>
                  选题未能刷新：{listError}
                  {items.length > 0 ? '。下方仍为上次成功加载的列表。' : ''}
                </span>
              )}
              <Button size="sm" disabled={loading || groupBusy || batchBusy} onClick={reload}>
                重新加载选题与分组
              </Button>
            </div>
          )}
          {batchBusy ? (
            <div className="workflow-note" role="status">
              正在拆解 {receipt.issues.length} 条选题。可切换页面，完成前不要刷新或重复提交。
            </div>
          ) : receipt.issues.length > 0 ? (
            <div className="workflow-note is-warning" data-testid="topics-retry" role="status">
              <strong>上次有 {receipt.issues.length} 条需处理</strong>
              {receipt.issues.some((row) => row.unknown) && (
                <span>部分结果未确认，可能已完成。请先核对深度拆解标记，避免重复调用。</span>
              )}
              {receipt.issues.map((row) => {
                const item = items.find((item) => item.id === row.referenceId);
                if (!item && !reviewing) return null;
                if (!item && (loading || listError)) return null;
                return (
                  <span key={row.referenceId}>
                    {item?.title ?? '该选题已不可用'}：
                    {row.unknown ? '结果未确认' : row.error || '拆解失败'}
                  </span>
                );
              })}
              {receipt.volatile && <span>本机存储不可用，刷新前请记下未完成项。</span>}
              <div className="row">
                <Button
                  size="sm"
                  onClick={() => {
                    setCheckingIssues(!reviewing);
                    setPicked(
                      receipt.issues.filter((row) => !row.unknown).map((row) => row.referenceId),
                    );
                  }}
                >
                  {reviewing ? '返回原筛选' : '查看未完成项'}
                </Button>
                <Button size="sm" variant="ghost" onClick={journal.dismiss}>
                  清除提醒
                </Button>
              </div>
            </div>
          ) : null}
          {deleteTarget !== null ? (
            <Modal
              title="删除选题分组"
              onClose={() => !deletingCollection && setDeleteTarget(null)}
              footer={
                <>
                  <Button
                    variant="ghost"
                    disabled={deletingCollection}
                    onClick={() => setDeleteTarget(null)}
                  >
                    取消
                  </Button>
                  <Button
                    variant="primary"
                    disabled={deletingCollection}
                    onClick={() => void removeCollection()}
                  >
                    {deletingCollection ? '删除中…' : '确认删除'}
                  </Button>
                </>
              }
            >
              <p className="text-sm">
                将删除分组「{deleteTarget.name}
                」。分组内的素材不会被删除，仍可在「全部选题」中查看。
              </p>
            </Modal>
          ) : null}
          {loading && items.length === 0 ? (
            <div className="trend-empty">正在载入选题…</div>
          ) : listError && items.length === 0 ? null : items.length === 0 ? (
            <EmptyState
              icon="star"
              title={reviewing ? '未完成项已不在选题库中' : '当前筛选下没有选题'}
              description={
                reviewing
                  ? '可返回原筛选或清除本次提醒。'
                  : '从热门资讯加入选题，或调整当前分组和分析进度。'
              }
              action={
                reviewing ? undefined : (
                  <Button variant="secondary" onClick={() => setPage('news')}>
                    浏览热门资讯
                  </Button>
                )
              }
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
                      disabled={
                        loading || batchBusy || (!picked.includes(item.id) && picked.length >= 10)
                      }
                      aria-label={`选择批量拆解：${item.title}`}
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
                      {item.topicTimeliness === null ? '—' : Math.round(item.topicTimeliness)} ·
                      传播 {item.topicSpread === null ? '—' : Math.round(item.topicSpread)} · 匹配{' '}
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
                      disabled={batchBusy}
                      onClick={() => navigateToBreakdown(item.id)}
                    >
                      视频拆解 →
                    </Button>
                    <select
                      className="select"
                      style={{ width: 120, height: 27 }}
                      aria-label={`加入分组：${item.title}`}
                      disabled={loading || batchBusy || groupBusy || !collections.length}
                      value=""
                      onChange={(event) => void membership(item.id, event.target.value, true)}
                    >
                      <option value="">加入分组</option>
                      {collections.map((collection) => (
                        <option
                          key={collection.id}
                          value={collection.id}
                          disabled={item.collectionIds.includes(collection.id)}
                        >
                          {collection.name}
                        </option>
                      ))}
                    </select>
                    {collectionId === null || reviewing ? null : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={loading || batchBusy || groupBusy}
                        onClick={() => void membership(item.id, collectionId, false)}
                      >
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
