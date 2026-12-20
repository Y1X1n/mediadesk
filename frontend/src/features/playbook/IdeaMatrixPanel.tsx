import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type { PlaybookDetailDto, PlaybookIdeaDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { useToast } from '../../components/ui/Toast';
import { IDEA_STATE_LABELS, PRIORITY_META } from './labels';
import { IdeaDetailDialog } from './IdeaDetailDialog';

type ViewMode = 'reading' | 'cards' | 'table';
type FilterMode = 'all' | 'P1' | 'P2' | 'stale' | 'promoted' | 'vetoed';

interface Props {
  detail: PlaybookDetailDto;
  onUpdated: (next: PlaybookDetailDto) => void;
  onPromoted: (projectId: string, next: PlaybookDetailDto) => void;
  onOpenSettings: () => void;
}

export function IdeaMatrixPanel({ detail, onUpdated, onPromoted, onOpenSettings }: Props): ReactNode {
  const toast = useToast();
  const [view, setView] = useState<ViewMode>('reading');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState('');
  const [generating, setGenerating] = useState(false);
  const [confirmGen, setConfirmGen] = useState(false);
  const [selected, setSelected] = useState<{ item: PlaybookIdeaDto | null; isNew: boolean } | null>(null);

  const counts = useMemo(() => {
    const out = { all: detail.ideas.length, P1: 0, P2: 0, stale: 0, promoted: 0, vetoed: 0 };
    for (const row of detail.ideas) {
      if (row.verdict.priority === 'P1') out.P1++;
      if (row.verdict.priority === 'P2') out.P2++;
      if (row.verdict.priority === 'vetoed' || row.verdict.priority === 'redo') out.vetoed++;
      if (row.affectedBy.length > 0) out.stale++;
      if (row.state === 'promoted' || row.projectId) out.promoted++;
    }
    return out;
  }, [detail.ideas]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return detail.ideas.filter((row) => {
      if (filter === 'P1' && row.verdict.priority !== 'P1') return false;
      if (filter === 'P2' && row.verdict.priority !== 'P2') return false;
      if (filter === 'stale' && row.affectedBy.length === 0) return false;
      if (filter === 'promoted' && row.state !== 'promoted' && !row.projectId) return false;
      if (filter === 'vetoed' && row.verdict.priority !== 'vetoed' && row.verdict.priority !== 'redo') return false;
      if (!q) return true;
      const hay = [
        row.code,
        row.idea.audience,
        row.idea.scene,
        row.idea.angle,
        row.idea.hookType,
        row.idea.firstFrame,
        row.idea.format,
        row.idea.sellingPoint,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [detail.ideas, filter, query]);

  const runGenerate = async (): Promise<void> => {
    if (!detail.analysisTarget) {
      onOpenSettings();
      return;
    }
    setGenerating(true);
    try {
      const res = await unwrap(
        window.mediadesk.playbook.generateMatrix(detail.product.id, {
          destination: detail.analysisTarget.proof,
          count: 8,
          focus: focus.trim(),
        }),
      );
      onUpdated(res.detail);
      setConfirmGen(false);
      setFocus('');
      toast.notify(
        `AI 已生成 ${res.created} 条矩阵创意${res.dropped > 0 ? `（已过滤 ${res.dropped} 条不完整项）` : ''}`,
        'success',
      );
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <section className="pb-section" aria-label="内容创意矩阵">
      <div className="pb-section-head">
        <div>
          <h2 className="pb-h2">
            内容创意矩阵 <span className="pb-rev tabular-nums">{detail.ideas.length} 条</span>
          </h2>
          <p className="pb-hint">
            先完成矩阵筛选与 5 维打分（8–10 分 P1 优先测试），再挑选单条创意立项展开脚本；绝不拿商品直接批量写稿。
          </p>
        </div>
        <div className="pb-head-actions">
          <Button
            variant="secondary"
            size="sm"
            data-testid="playbook-new-idea"
            onClick={() => setSelected({ item: null, isNew: true })}
          >
            ＋ 手工录入创意
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-testid="playbook-ai-matrix-trigger"
            onClick={() => setConfirmGen((v) => !v)}
          >
            AI 生成创意矩阵
          </Button>
        </div>
      </div>

      {confirmGen && (
        <div className="pb-ai-bar" data-testid="playbook-ai-confirm">
          {detail.analysisTarget ? (
            <>
              <div className="pb-ai-meta">
                将只发送当前商品的事实档案与人群备注至：
                <strong>
                  {detail.analysisTarget.name} · {detail.analysisTarget.model}
                </strong>
                <span className="pb-ai-host">（{detail.analysisTarget.host}）</span>
              </div>
              <div className="pb-ai-controls">
                <input
                  type="text"
                  value={focus}
                  placeholder="可选聚焦方向（如：重点围绕「可独立站立」拆解 6 条差异化场景）"
                  onChange={(e) => setFocus(e.target.value)}
                />
                <Button variant="primary" size="sm" disabled={generating} onClick={() => void runGenerate()}>
                  {generating ? '生成中…' : '确认发送生成'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmGen(false)}>
                  取消
                </Button>
              </div>
            </>
          ) : (
            <div className="pb-ai-controls">
              <span>{detail.analysisHint || '请先在设置中配置并授权在线模型。'}</span>
              <Button variant="primary" size="sm" onClick={onOpenSettings}>
                前往模型设置
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="pb-toolbar">
        <div className="pb-pill-wrap" role="tablist" aria-label="矩阵筛选">
          {(
            [
              ['all', `全部 ${counts.all}`],
              ['P1', `P1 优先 ${counts.P1}`],
              ['P2', `P2 补充 ${counts.P2}`],
              ['stale', `需复核 ${counts.stale}`],
              ['promoted', `已立项 ${counts.promoted}`],
              ['vetoed', `否决/重做 ${counts.vetoed}`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`pb-pill tabular-nums${filter === key ? ' is-on' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="pb-toolbar-right">
          <input
            type="search"
            className="pb-search"
            value={query}
            placeholder="搜索人群、角度、首帧或形式…"
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="pb-seg" role="group" aria-label="切换视图">
            {(
              [
                ['reading', '阅读流'],
                ['cards', '卡片'],
                ['table', '表格'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={view === key ? 'is-on' : ''}
                onClick={() => setView(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon="spark"
          title={detail.ideas.length === 0 ? '还没有内容创意矩阵' : '当前筛选下没有匹配创意'}
          description={
            detail.ideas.length === 0
              ? '先完善上方商品事实档案，再点击「AI 生成创意矩阵」或手工录入第一条测试创意。'
              : '切换筛选胶囊或清空搜索词查看全部矩阵条目。'
          }
        />
      ) : view === 'reading' ? (
        <div className="pb-reading-list">
          {visible.map((row) => {
            const pMeta = PRIORITY_META[row.verdict.priority];
            return (
              <article
                key={row.id}
                className="pb-reading-item"
                data-testid={`playbook-idea-${row.code}`}
                onClick={() => setSelected({ item: row, isNew: false })}
              >
                <div className="pb-reading-rank">
                  <span className="pb-code tabular-nums">{row.code}</span>
                  <span className={`pb-badge tone-${pMeta.tone}`}>
                    {row.verdict.total !== null ? `${row.verdict.total}分` : pMeta.label}
                  </span>
                </div>
                <div className="pb-reading-main">
                  <div className="pb-reading-title">
                    <strong>{row.idea.angle || '未命名切入角度'}</strong>
                    <span className="pb-chip">{row.idea.hookType || '未标钩子'}</span>
                    <span className="pb-chip">{row.idea.format || '未标形式'}</span>
                    <span className="pb-chip">{IDEA_STATE_LABELS[row.state]}</span>
                    {row.affectedBy.length > 0 && <span className="pb-badge tone-warn">事实变动待复核</span>}
                  </div>
                  <div className="pb-reading-line">
                    <b>首帧：</b>
                    {row.idea.firstFrame || '待补第一镜画面'} · <b>证明：</b>
                    {row.idea.proof || '待补价值证明'}
                  </div>
                  <div className="pb-reading-meta">
                    <span>人群：{row.idea.audience || '—'}</span>
                    <span>场景：{row.idea.scene || '—'}</span>
                    <span>关联事实：{row.idea.factKeys.length} 项</span>
                    {row.verdict.issues.length > 0 && (
                      <span className="pb-meta-warn">{row.verdict.issues[0]}</span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : view === 'cards' ? (
        <div className="pb-card-grid">
          {visible.map((row) => {
            const pMeta = PRIORITY_META[row.verdict.priority];
            return (
              <article
                key={row.id}
                className="pb-idea-card"
                onClick={() => setSelected({ item: row, isNew: false })}
              >
                <div className="pb-idea-card-head">
                  <span className="pb-code tabular-nums">{row.code}</span>
                  <span className={`pb-badge tone-${pMeta.tone}`}>
                    {pMeta.label}
                    {row.verdict.total !== null ? ` · ${row.verdict.total}` : ''}
                  </span>
                </div>
                <h4>{row.idea.angle || '未命名角度'}</h4>
                <p className="pb-card-desc">{row.idea.firstFrame || '待补第一镜画面'}</p>
                <div className="pb-card-chips">
                  <span className="pb-chip">{row.idea.hookType || '钩子'}</span>
                  <span className="pb-chip">{row.idea.format || '形式'}</span>
                  {row.affectedBy.length > 0 && <span className="pb-badge tone-warn">待复核</span>}
                </div>
                <div className="pb-card-foot">
                  <span>{row.idea.audience || '未指定人群'}</span>
                  <span>{IDEA_STATE_LABELS[row.state]}</span>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="pb-table-wrap">
          <table className="pb-table">
            <thead>
              <tr>
                <th>编号</th>
                <th>优先级 / 分</th>
                <th>切入角度</th>
                <th>目标人群 & 场景</th>
                <th>首帧钩子</th>
                <th>价值证明</th>
                <th>形式</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const pMeta = PRIORITY_META[row.verdict.priority];
                return (
                  <tr key={row.id} onClick={() => setSelected({ item: row, isNew: false })}>
                    <td className="tabular-nums pb-td-code">{row.code}</td>
                    <td>
                      <span className={`pb-badge tone-${pMeta.tone} tabular-nums`}>
                        {pMeta.label}
                        {row.verdict.total !== null ? ` ${row.verdict.total}` : ''}
                      </span>
                    </td>
                    <td>
                      <strong>{row.idea.angle || '—'}</strong>
                    </td>
                    <td>
                      {row.idea.audience}
                      {row.idea.scene ? ` · ${row.idea.scene}` : ''}
                    </td>
                    <td>{row.idea.firstFrame || '—'}</td>
                    <td>{row.idea.proof || '—'}</td>
                    <td>{row.idea.format || '—'}</td>
                    <td>
                      {IDEA_STATE_LABELS[row.state]}
                      {row.affectedBy.length > 0 ? ' · 待复核' : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <IdeaDetailDialog
          detail={detail}
          editing={selected.item}
          isNew={selected.isNew}
          onClose={() => setSelected(null)}
          onUpdated={onUpdated}
          onPromoted={onPromoted}
        />
      )}
    </section>
  );
}
