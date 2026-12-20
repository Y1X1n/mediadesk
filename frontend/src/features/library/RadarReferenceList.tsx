import { Icon } from '../../components/Icons';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { pctText } from '../../lib/api';
import type { ReferenceDto, ReferenceSourceDto } from '../../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../../shared/types';

interface RadarReferenceListModel {
  source: "all" | ReferenceSourceDto | "archive";
  loading: boolean;
  references: ReferenceDto[];
  radarHasMore: boolean;
  listError: string;
  refreshList: () => Promise<void>;
  keyword: string;
  starredOnly: boolean;
  lowFansOnly: boolean;
  filterActive: boolean;
  clearFilters: () => void;
  setShowText: React.Dispatch<React.SetStateAction<boolean>>;
  selected: ReferenceDto | null;
  selectReference: (reference: ReferenceDto | null, pinned?: boolean) => void;
  pendingStars: string[];
  toggleStar: (reference: ReferenceDto) => Promise<void>;
  sourceName: (item: ReferenceDto) => string;
  metric: (value: number) => string;
  loadMoreRadar: () => Promise<void>;
}

export function RadarReferenceList({ model }: { model: RadarReferenceListModel }) {
  const { source, loading, references, radarHasMore, listError, refreshList, keyword, starredOnly, lowFansOnly, filterActive, clearFilters, setShowText, selected, selectReference, pendingStars, toggleStar, sourceName, metric, loadMoreRadar } = model;
  return (
    <div className="page-canvas radar-library">
        <div className="radar-library-head">
          <h2>{source === 'archive' ? '旧素材归档' : '参考作品'}</h2>
          <span>{loading ? '载入中…' : references.length + (radarHasMore ? '+' : '') + ' 条'}</span>
        </div>
        {listError ? (
          <EmptyState icon="radar" title="参考库载入失败" description={listError}
            action={<Button variant="secondary" onClick={() => void refreshList()}>重试载入</Button>} />
        ) : loading && references.length === 0 ? (
          <EmptyState icon="clock" title="正在载入参考库…" />
        ) : references.length === 0 ? (
          <EmptyState
            icon="radar"
            title={keyword || source !== 'all' || starredOnly || lowFansOnly ? '没有符合条件的参考' : '参考库还是空的'}
            description={filterActive ? '试试减少筛选条件，或返回全部参考。' : '粘贴文案或导入素材，选一条参考就可以手动写角度。'}
            action={filterActive ? (
              <Button variant="secondary" onClick={clearFilters}>查看全部参考</Button>
            ) : (
              <Button variant="primary" onClick={() => setShowText(true)}>粘贴第一条参考</Button>
            )}
          />
        ) : (
          <div className="radar-list">
            {references.map((reference) => (
              <div
                key={reference.id}
                className={`radar-row${reference.isStarred ? ' is-starred' : ''}`}
                data-testid={`radar-row-${reference.id}`}
                data-selected={selected?.id === reference.id}
                onClick={() => selectReference(reference)}
              >
                <span className="radar-monogram" aria-hidden="true">{(CHANNEL_PLATFORM_LABELS[reference.platform] ?? reference.platform ?? '文').slice(0, 1).toUpperCase()}</span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  title={reference.isStarred ? '取消收藏' : '收藏'}
                  disabled={pendingStars.includes(reference.id)}
                  aria-pressed={reference.isStarred}
                  aria-label={`${reference.isStarred ? '取消收藏' : '收藏'}：${reference.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    void toggleStar(reference);
                  }}
                >
                  <Icon name="star" size={14} />
                </button>
                <div className="radar-row-main">
                  <button type="button" className="radar-row-title" aria-pressed={selected?.id === reference.id} aria-label={`查看参考：${reference.title}`}
                    onClick={(event) => { event.stopPropagation(); selectReference(reference); }}>{reference.title}</button>
                  <div className="radar-row-meta">
                    <span className="badge is-accent">{sourceName(reference)}</span>
                    {reference.author.length > 0 ? <span>{reference.author}</span> : null}
                    {reference.views !== null && <span>播放 {metric(reference.views)}</span>}
                    {reference.likes !== null && <span>点赞 {metric(reference.likes)}</span>}
                    {reference.lowFanScore !== null && reference.lowFanScore >= 10 ? (
                      <span className="badge is-accent">低粉分 {Math.round(reference.lowFanScore)}</span>
                    ) : null}
                    {reference.engageRate !== null ? <span>互动 {pctText(reference.engageRate)}</span> : null}
                    <span>{reference.publishedAt ? '发布 ' + reference.publishedAt : '入库 ' + formatDateTime(reference.observedAt)}</span>
                  </div>
                </div>
                <div className="radar-row-tags">
                  {reference.duplicateCount && reference.duplicateCount > 1 ? (
                    <span
                      className="badge is-warning"
                      title={'疑似重复：与本库其他 ' + (reference.duplicateCount - 1) + ' 条同' +
                        (reference.duplicateReason === 'content' ? '正文' : reference.duplicateReason === 'both' ? '标题与正文' : '标题') +
                        '，仅标记不删除'}
                    >
                      疑似重复 ×{reference.duplicateCount}
                    </span>
                  ) : null}
                  {reference.deconstruct === null && reference.deepBreakdown === null ? null : (
                    <span className="badge is-success">已拆解</span>
                  )}
                </div>
              </div>
            ))}
            {radarHasMore ? (
              <div className="row" style={{ justifyContent: 'center', padding: 12 }}>
                <Button variant="secondary" size="sm" disabled={loading} onClick={() => void loadMoreRadar()}>
                  {loading ? '加载中…' : '加载更多'}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
  );
}
