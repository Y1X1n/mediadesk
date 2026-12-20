import type { ReactNode } from 'react';
import type { DiscoverColumnDto, ReferenceDto } from '../../shared/types';
import { CHANNEL_PLATFORM_LABELS } from '../../shared/types';
import { BarList } from '../../components/charts/BarList';
import { Icon } from '../../components/Icons';

export type DiscoverSortKey =
  | 'latest'
  | 'likes'
  | 'collects'
  | 'fans'
  | 'lowfan'
  | 'engage'
  | 'collectRate';

const RANK: Record<
  DiscoverSortKey,
  { field: keyof ReferenceDto; label: string; unit: string; pct?: boolean }
> = {
  latest: { field: 'likes', label: '点赞', unit: ' 赞' },
  likes: { field: 'likes', label: '点赞', unit: ' 赞' },
  collects: { field: 'collects', label: '收藏', unit: ' 藏' },
  fans: { field: 'fans', label: '粉丝', unit: ' 粉' },
  lowfan: { field: 'lowFanScore', label: '低粉分', unit: ' 分' },
  engage: { field: 'engageRate', label: '互动率', unit: '%', pct: true },
  collectRate: { field: 'collectRate', label: '收藏率', unit: '%', pct: true },
};

function numeric(item: ReferenceDto, field: keyof ReferenceDto, pct?: boolean): number | null {
  const value = item[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return pct ? Math.round(value * 1000) / 10 : value;
}

export function DiscoverSignals({
  columns,
  items,
  sort,
  loading,
  activeColumn,
  onColumn,
}: {
  columns: DiscoverColumnDto[];
  items: ReferenceDto[];
  sort: DiscoverSortKey;
  loading: boolean;
  activeColumn: string;
  onColumn: (key: string) => void;
}): ReactNode {
  const spec = RANK[sort];
  const ranked = items
    .map((item) => ({ item, value: numeric(item, spec.field, spec.pct) }))
    .filter((row): row is { item: ReferenceDto; value: number } => row.value !== null)
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);
  return (
    <div className="research-grid discover-signals">
      <section className="research-panel">
        <div className="research-panel-head">
          <div className="research-panel-title">
            <span className="stat-tile-icon" aria-hidden="true">
              <Icon name="pulse" size={14} />
            </span>
            本页样本榜
            <span className="research-panel-note">按{spec.label}</span>
          </div>
          <span className="research-panel-note">{loading ? '读取中…' : `${items.length} 条样本`}</span>
        </div>
        <BarList
          ariaLabel="本页样本榜"
          unit={spec.unit}
          emptyText={loading ? '正在载入样本…' : '本页暂无可排序样本。'}
          items={ranked.map(({ item, value }) => ({
            key: item.id,
            label: item.title,
            value,
            hint: [item.author, CHANNEL_PLATFORM_LABELS[item.platform] ?? item.platform]
              .filter(Boolean)
              .join(' · '),
          }))}
        />
        <div className="research-footnote">只基于当前已加载的样本，不代表平台全量。</div>
      </section>
      <section className="research-panel">
        <div className="research-panel-head">
          <div className="research-panel-title">
            <span className="stat-tile-icon" aria-hidden="true">
              <Icon name="grid" size={14} />
            </span>
            栏目分布
            <span className="research-panel-note">{columns.length} 个栏目</span>
          </div>
        </div>
        <BarList
          ariaLabel="栏目分布"
          unit=" 条"
          emptyText="暂无栏目数据。"
          items={columns.map((col) => ({
            key: col.key,
            label: col.label,
            value: col.count ?? null,
            hint: col.key === activeColumn ? '当前栏目' : undefined,
            onClick: () => onColumn(col.key),
          }))}
        />
      </section>
    </div>
  );
}
