import type { ReactNode } from 'react';
import type { IconName } from '../../components/Icons';
import { Icon } from '../../components/Icons';
import { BarList } from '../../components/charts/BarList';
import { Button } from '../../components/ui/Button';
import { useApp } from '../../state/AppContext';
import type { ResearchOverviewDto } from '../../shared/types';
import { CHANNEL_PLATFORM_LABELS, formatDateTime } from '../../shared/types';

interface ResearchPanelsProps {
  data: ResearchOverviewDto | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}

const JOB_STATE_TEXT: Record<string, string> = {
  queued: '排队中',
  running: '运行中',
  done: '已完成',
  partial: '部分完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
};

function fmt(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toLocaleString('zh-CN');
}

function platformLabel(id: string): string {
  return CHANNEL_PLATFORM_LABELS[id as keyof typeof CHANNEL_PLATFORM_LABELS] ?? id;
}

function PanelHead({
  icon,
  title,
  note,
  action,
}: {
  icon: IconName;
  title: string;
  note?: string;
  action?: ReactNode;
}): ReactNode {
  return (
    <div className="research-panel-head">
      <div className="research-panel-title">
        <span className="stat-tile-icon" aria-hidden="true">
          <Icon name={icon} size={14} />
        </span>
        {title}
        {note ? <span className="research-panel-note">{note}</span> : null}
      </div>
      {action}
    </div>
  );
}

export function ResearchPanels({ data, loading, error, onRetry }: ResearchPanelsProps): ReactNode {
  const { setPage, navigateToBreakdown } = useApp();

  if (error && !data) {
    return (
      <section className="research-panel research-error" role="alert">
        <div className="research-panel-head">
          <div className="research-panel-title">
            <span className="stat-tile-icon" aria-hidden="true">
              <Icon name="radar" size={14} />
            </span>
            研究一览
          </div>
          <Button size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
        <div className="research-empty">研究一览读取失败，请重试。</div>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="research-panel" role="status">
        <div className="research-empty">{loading ? '正在汇总研究数据…' : '暂无研究数据。'}</div>
      </section>
    );
  }

  const { counts, keyCreators, topWorks, pendingMaterials, recentWorks, categories, recentJobs, sources } =
    data;

  return (
    <div className="research-grid">
      <section className="research-panel">
        <PanelHead
          icon="users"
          title="重点达人"
          note={`${counts.creators} 位`}
          action={
            <Button variant="ghost" size="sm" onClick={() => setPage('creators')}>
              达人库 <Icon name="arrow-right" size={13} />
            </Button>
          }
        />
        {keyCreators.length === 0 ? (
          <div className="research-empty">还没有对标达人，去「达人库」手动添加或导入 CSV。</div>
        ) : (
          <div className="research-list">
            {keyCreators.map((creator) => (
              <button
                key={creator.id}
                type="button"
                className="research-row"
                onClick={() => setPage('creators')}
              >
                <span className="research-row-main">
                  <span className="research-row-title">
                    {creator.starred ? '★ ' : ''}
                    {creator.name}
                  </span>
                  <span className="research-row-meta">
                    {platformLabel(creator.platform)}
                    {creator.category ? ' · ' + creator.category : ''}
                  </span>
                </span>
                <span className="research-row-side">
                  <span className="tabular-nums">{fmt(creator.followers)} 粉丝</span>
                  <span>{creator.worksCount} 作品</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="research-panel">
        <PanelHead
          icon="chart"
          title="高播放作品榜"
          note="样本内排序"
          action={
            <Button variant="ghost" size="sm" onClick={() => setPage('discover')}>
              作品发现 <Icon name="arrow-right" size={13} />
            </Button>
          }
        />
        <BarList
          ariaLabel="高播放作品榜"
          unit=" 播放"
          emptyText="还没有带播放数据的作品。"
          items={topWorks.map((work) => ({
            key: work.id,
            label: work.title,
            value: work.views,
            hint:
              (work.creatorName ? work.creatorName + ' · ' : '') +
              '赞 ' +
              fmt(work.likes) +
              ' · 藏 ' +
              fmt(work.collects),
          }))}
        />
      </section>

      <section className="research-panel">
        <PanelHead
          icon="spark"
          title="待分析素材"
          note={`${counts.pending} 条`}
          action={
            <Button variant="ghost" size="sm" onClick={() => setPage('breakdown')}>
              去拆解 <Icon name="arrow-right" size={13} />
            </Button>
          }
        />
        {pendingMaterials.length === 0 ? (
          <div className="research-empty">
            {counts.references === 0 ? '还没有参考素材。' : '参考素材都已拆解。'}
          </div>
        ) : (
          <div className="research-list">
            {pendingMaterials.map((material) => (
              <button
                key={material.id}
                type="button"
                className="research-row"
                onClick={() => navigateToBreakdown(material.id)}
              >
                <span className="research-row-main">
                  <span className="research-row-title">{material.title}</span>
                  <span className="research-row-meta">
                    {material.source} · {platformLabel(material.platform)} · 赞 {fmt(material.likes)}
                  </span>
                </span>
                <span className="research-row-side">
                  <span className="tabular-nums">播放 {fmt(material.views)}</span>
                  <Icon name="chevron-right" size={13} />
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="research-panel">
        <PanelHead
          icon="film"
          title="最近采集作品"
          note={`达人作品 ${counts.creatorWorks} · 渠道 ${counts.channelWorks}`}
          action={
            <Button variant="ghost" size="sm" onClick={() => setPage('discover')}>
              全部 <Icon name="arrow-right" size={13} />
            </Button>
          }
        />
        {recentWorks.length === 0 ? (
          <div className="research-empty">还没有采集作品；可在「作品发现」或浏览器扩展里采集。</div>
        ) : (
          <div className="research-list">
            {recentWorks.map((work) => (
              <div key={work.id} className="research-row">
                <span className="research-row-main">
                  <span className="research-row-title">{work.title}</span>
                  <span className="research-row-meta">
                    {work.creatorName || '未关联达人'}
                    {work.platform ? ' · ' + platformLabel(work.platform) : ''}
                    {work.collectedAt ? ' · 采集 ' + formatDateTime(work.collectedAt) : ''}
                  </span>
                </span>
                <span className="research-row-side">
                  <span className="tabular-nums">播放 {fmt(work.views)}</span>
                  <span>赞 {fmt(work.likes)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="research-panel">
        <PanelHead
          icon="grid"
          title="达人分类分布"
          note={categories.length ? `${categories.length} 个分类` : undefined}
        />
        <BarList
          ariaLabel="达人分类分布"
          unit=" 位"
          emptyText="给达人设置分类后，这里会显示分布。"
          items={categories.map((cat) => ({ key: cat.name, label: cat.name, value: cat.count }))}
        />
      </section>

      <section className="research-panel">
        <PanelHead
          icon="tasks"
          title="任务与数据源"
          note={`数据源 ${counts.sourcesReady}/${counts.sourcesTotal} 可用`}
          action={
            <Button variant="ghost" size="sm" onClick={() => setPage('tasks')}>
              任务中心 <Icon name="arrow-right" size={13} />
            </Button>
          }
        />
        <div className="research-summary-line">
          <span>进行中 {counts.jobsRunning}</span>
          <span>失败 {counts.jobsFailed}</span>
          <span>已完成 {counts.jobsDone}</span>
          <Button variant="ghost" size="sm" onClick={() => setPage('sources')}>
            数据源设置
          </Button>
        </div>
        {recentJobs.length === 0 ? (
          <div className="research-empty">暂无任务；采集与同步任务会在这里显示。</div>
        ) : (
          <div className="research-list">
            {recentJobs.map((job) => (
              <button
                key={job.id}
                type="button"
                className="research-row"
                onClick={() => setPage('tasks')}
              >
                <span className="research-row-main">
                  <span className="research-row-title">{job.type}</span>
                  <span className="research-row-meta">
                    {job.errorText || formatDateTime(job.updatedAt)}
                  </span>
                </span>
                <span className="research-row-side">
                  <span>{JOB_STATE_TEXT[job.state] ?? job.state}</span>
                  <span className="tabular-nums">
                    {job.done}/{job.total}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
        {sources.length > 0 && (
          <div className="research-summary-line">
            {sources.map((source) => (
              <span key={source.id}>
                {platformLabel(source.platform)} · {source.provider}：
                {source.healthOk ? '可用' : '待就绪'}
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
