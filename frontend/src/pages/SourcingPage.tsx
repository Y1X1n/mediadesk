import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  PlaybookProductDto,
  PlaybookRefDto,
  PlaybookRefListDto,
  RefTier,
  ShellStatus,
} from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { PLATFORM_OPTIONS, platformLabel } from '../features/playbook/labels';
import { ReferenceBreakdownDialog } from '../features/sourcing/ReferenceBreakdownDialog';

type ViewMode = 'reading' | 'cards' | 'table';

const TIERS: ReadonlyArray<{ id: RefTier | 'all'; label: string }> = [
  { id: 'all', label: '全部来源' },
  { id: 'own_mother', label: '① 自营起量母片' },
  { id: 'competitor', label: '② 核心竞品跑量' },
  { id: 'cross_category', label: '③ 跨类目刷感' },
];

const SHELL_BADGE: Record<ShellStatus, { label: string; tone: 'ok' | 'warn' | 'err' | 'muted' }> = {
  shootable: { label: '可拍', tone: 'ok' },
  adapt_hook: { label: '借前3秒', tone: 'warn' },
  blocked: { label: '不可拍', tone: 'err' },
  pending: { label: '待筛', tone: 'muted' },
};

export function SourcingPage(): ReactNode {
  const toast = useToast();
  const { setPage, setScriptSeed } = useApp();
  const [products, setProducts] = useState<PlaybookProductDto[]>([]);
  const [productId, setProductId] = useState<string>('');
  const [tier, setTier] = useState<RefTier | 'all'>('all');
  const [shellFilter, setShellFilter] = useState<ShellStatus | 'all'>('all');
  const [view, setView] = useState<ViewMode>('reading');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<PlaybookRefListDto>({
    items: [],
    counts: {},
    analysisTarget: null,
    analysisHint: '',
  });
  const [mode, setMode] = useState<'none' | 'add' | 'csv' | 'screen'>('none');
  const [selected, setSelected] = useState<PlaybookRefDto | null>(null);
  const [busy, setBusy] = useState(false);

  // Add form
  const [addTier, setAddTier] = useState<RefTier>('cross_category');
  const [addPlatform, setAddPlatform] = useState('tiktok');
  const [addTitle, setAddTitle] = useState('');
  const [addAuthor, setAddAuthor] = useState('');
  const [addUrl, setAddUrl] = useState('');
  const [addVideo, setAddVideo] = useState('');
  const [addTranscript, setAddTranscript] = useState('');
  const [addComments, setAddComments] = useState('');
  const [csvText, setCsvText] = useState('');

  const loadRefs = useCallback(
    async (pid: string, activeTier: RefTier | 'all') => {
      try {
        const res = await unwrap(
          window.mediadesk.playbook.listReferences({
            productId: pid || undefined,
            tier: activeTier === 'all' ? undefined : activeTier,
          }),
        );
        setData(res);
      } catch (err) {
        toast.notify(errorMessage(err), 'error');
      }
    },
    [toast],
  );

  useEffect(() => {
    void unwrap(window.mediadesk.playbook.list())
      .then((list) => {
        setProducts(list);
        const first = list[0]?.id ?? '';
        setProductId(first);
        return loadRefs(first, 'all');
      })
      .catch(() => void loadRefs('', 'all'));
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.items.filter((it) => {
      if (shellFilter !== 'all' && it.shellStatus !== shellFilter) return false;
      if (!q) return true;
      return `${it.title} ${it.author} ${it.transcript} ${it.shellReason}`.toLowerCase().includes(q);
    });
  }, [data.items, shellFilter, query]);

  const submitAdd = async (): Promise<void> => {
    setBusy(true);
    try {
      await unwrap(
        window.mediadesk.playbook.addReference({
          productId: productId || null,
          tier: addTier,
          platform: addPlatform,
          title: addTitle,
          author: addAuthor,
          url: addUrl,
          localMediaPath: addVideo,
          transcript: addTranscript,
          commentsText: addComments,
        }),
      );
      setAddTitle('');
      setAddAuthor('');
      setAddUrl('');
      setAddVideo('');
      setAddTranscript('');
      setAddComments('');
      setMode('none');
      await loadRefs(productId, tier);
      toast.notify('已入库待拆片', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitCSV = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await unwrap(
        window.mediadesk.playbook.importReferencesCSV({
          productId: productId || null,
          tier: tier === 'all' ? 'competitor' : tier,
          platform: addPlatform,
          csvText,
        }),
      );
      setCsvText('');
      setMode('none');
      await loadRefs(productId, tier);
      toast.notify(`已导入 ${res.imported} 条参考片`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runScreen = async (): Promise<void> => {
    if (!productId) {
      toast.notify('请先选择一个商品档案再按外壳黑名单筛选', 'error');
      return;
    }
    if (!data.analysisTarget) {
      setPage('settings');
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(
        window.mediadesk.playbook.aiScreenReferences(productId, {
          destination: data.analysisTarget.proof,
          tier: tier === 'all' ? undefined : tier,
        }),
      );
      setMode('none');
      await loadRefs(productId, tier);
      toast.notify(`AI 已完成 ${res.updated} 条参考片外壳与匹配度打分`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-page" data-testid="page-sourcing">
      <PageHeader
        title="三级找片与 AI 拆片"
        subtitle="自营母片自动放大、核心竞品 CSV 导入按 L0 外壳过滤、跨类目刷感随手投递；拆片交由多模态/文本 AI 完成。"
        count={data.counts.all ?? 0}
        actions={
          <div className="pb-head-actions">
            <select
              className="pb-select-inline"
              aria-label="绑定商品档案"
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                void loadRefs(e.target.value, tier);
              }}
            >
              <option value="">全部商品档案</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Button size="sm" variant="secondary" data-testid="sourcing-open-csv" onClick={() => setMode(mode === 'csv' ? 'none' : 'csv')}>
              导入竞品 CSV
            </Button>
            <Button size="sm" variant="secondary" data-testid="sourcing-open-screen" onClick={() => setMode(mode === 'screen' ? 'none' : 'screen')}>
              AI 外壳过滤打分
            </Button>
            <Button size="sm" variant="primary" data-testid="sourcing-open-add" onClick={() => setMode(mode === 'add' ? 'none' : 'add')}>
              ＋ 投递参考片
            </Button>
          </div>
        }
      />

      {mode === 'add' && (
        <section className="pb-section" style={{ marginBottom: 14 }} data-testid="sourcing-add-form">
          <div className="pb-form-grid">
            <label>
              <span>爆款层级</span>
              <select value={addTier} onChange={(e) => setAddTier(e.target.value as RefTier)}>
                <option value="own_mother">① 自营起量母片</option>
                <option value="competitor">② 核心竞品跑量</option>
                <option value="cross_category">③ 跨类目刷感雷达</option>
              </select>
            </label>
            <label>
              <span>平台</span>
              <select value={addPlatform} onChange={(e) => setAddPlatform(e.target.value)}>
                {PLATFORM_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>参考片标题</span>
              <input value={addTitle} placeholder="简述这条片子拍了什么" onChange={(e) => setAddTitle(e.target.value)} />
            </label>
            <label>
              <span>作者 / 竞品名</span>
              <input value={addAuthor} placeholder="可选" onChange={(e) => setAddAuthor(e.target.value)} />
            </label>
            <label>
              <span>分享链接</span>
              <input value={addUrl} placeholder="粘贴抖音 / TikTok / 视频号 / X 链接" onChange={(e) => setAddUrl(e.target.value)} />
            </label>
            <label>
              <span>本地视频路径（可选，直传多模态 AI 拆片）</span>
              <input value={addVideo} placeholder="/path/to/video.mp4（≤18MB）" onChange={(e) => setAddVideo(e.target.value)} />
            </label>
          </div>
          <div className="pb-form-grid" style={{ marginTop: 10 }}>
            <label>
              <span>口播逐字稿 / 画面笔记</span>
              <textarea rows={3} value={addTranscript} placeholder="贴入逐字稿或记录前 3 秒画面动作" onChange={(e) => setAddTranscript(e.target.value)} />
            </label>
            <label>
              <span>评论区热评 / 痛点样本</span>
              <textarea rows={3} value={addComments} placeholder="可选：贴入高赞评论供 AI 提炼顾虑" onChange={(e) => setAddComments(e.target.value)} />
            </label>
          </div>
          <div className="pb-fact-actions" style={{ marginTop: 10 }}>
            <Button variant="primary" size="sm" disabled={busy} data-testid="sourcing-add-submit" onClick={() => void submitAdd()}>
              入库待拆
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setMode('none')}>
              取消
            </Button>
          </div>
        </section>
      )}

      {mode === 'csv' && (
        <section className="pb-section" style={{ marginBottom: 14 }} data-testid="sourcing-csv-form">
          <p className="pb-hint" style={{ marginTop: 0, marginBottom: 8 }}>
            粘贴内容表现 CSV 文本（自动识别表头：标题、作者、链接、曝光、播放、点赞、评论、3秒留存、完播率、逐字稿）。
          </p>
          <textarea
            rows={5}
            style={{ width: '100%' }}
            className="sr-textarea"
            value={csvText}
            placeholder={'标题,作者,播放,点赞,3秒留存,逐字稿\n玄关装饰球实测,竞品A,120000,8600,42,别再只把圣诞球挂树上了...'}
            onChange={(e) => setCsvText(e.target.value)}
          />
          <div className="pb-fact-actions" style={{ marginTop: 10 }}>
            <Button variant="primary" size="sm" disabled={busy || !csvText.trim()} onClick={() => void submitCSV()}>
              批量导入
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setMode('none')}>
              取消
            </Button>
          </div>
        </section>
      )}

      {mode === 'screen' && (
        <div className="pb-ai-bar" style={{ marginBottom: 14 }}>
          {data.analysisTarget ? (
            <div className="pb-ai-controls">
              <span className="pb-ai-meta" style={{ marginBottom: 0 }}>
                将当前商品的事实与不可拍外壳黑名单 + 待筛参考片发给 <strong>{data.analysisTarget.name} · {data.analysisTarget.model}</strong> 进行过滤与匹配度打分。
              </span>
              <Button variant="primary" size="sm" disabled={busy} onClick={() => void runScreen()}>
                {busy ? 'AI 筛选中…' : '确认发送筛选'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setMode('none')}>
                取消
              </Button>
            </div>
          ) : (
            <div className="pb-ai-controls">
              <span>{data.analysisHint || '请先配置在线模型。'}</span>
              <Button variant="primary" size="sm" onClick={() => setPage('settings')}>
                前往模型设置
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="pb-tabs" role="tablist">
        {TIERS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tier === t.id}
            className={`tabular-nums${tier === t.id ? ' is-on' : ''}`}
            onClick={() => {
              setTier(t.id);
              void loadRefs(productId, t.id);
            }}
          >
            {t.label} ({data.counts[t.id] ?? 0})
          </button>
        ))}
      </div>

      <section className="pb-section">
        <div className="pb-toolbar">
          <div className="pb-pill-wrap">
            {(
              [
                ['all', '全部状态'],
                ['shootable', '外壳可拍'],
                ['adapt_hook', '仅借前3秒'],
                ['pending', '待筛'],
                ['blocked', '已过滤不可拍'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`pb-pill${shellFilter === k ? ' is-on' : ''}`}
                onClick={() => setShellFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="pb-toolbar-right">
            <input
              type="search"
              className="pb-search"
              value={query}
              placeholder="搜索标题、竞品或逐字稿…"
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="pb-seg" role="group" aria-label="视图切换">
              {(
                [
                  ['reading', '阅读流'],
                  ['cards', '卡片'],
                  ['table', '表格'],
                ] as const
              ).map(([k, lbl]) => (
                <button key={k} type="button" className={view === k ? 'is-on' : ''} onClick={() => setView(k)}>
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>

        {visible.length === 0 ? (
          <EmptyState
            icon="radar"
            title="当前层级还没有参考片"
            description="点击右上角「投递参考片」或「导入竞品 CSV」入库，再由 AI 自动过滤外壳并输出结构化拆片卡。"
          />
        ) : view === 'reading' ? (
          <div className="pb-reading-list">
            {visible.map((row) => {
              const sm = SHELL_BADGE[row.shellStatus];
              return (
                <article
                  key={row.id}
                  className="pb-reading-item"
                  data-testid="sourcing-item"
                  onClick={() => setSelected(row)}
                >
                  <div className="pb-reading-rank">
                    <span className={`pb-badge tone-${sm.tone}`}>{sm.label}</span>
                    {row.matchScore > 0 && <span className="pb-code tabular-nums">{row.matchScore}分</span>}
                  </div>
                  <div className="pb-reading-main">
                    <div className="pb-reading-title">
                      <strong>{row.title}</strong>
                      <span className="pb-chip">{platformLabel(row.platform)}</span>
                      {row.author && <span className="pb-chip">@{row.author}</span>}
                      {row.breakdown && <span className="pb-badge tone-ok">AI 已拆片</span>}
                    </div>
                    <div className="pb-reading-line">
                      {row.breakdown
                        ? row.breakdown.summary
                        : row.shellReason || row.transcript.slice(0, 110) || '点击打开详情让 AI 拆解'}
                    </div>
                    <div className="pb-reading-meta tabular-nums">
                      {row.metrics.views != null && <span>播放 {row.metrics.views.toLocaleString()}</span>}
                      {row.metrics.likes != null && <span>点赞 {row.metrics.likes.toLocaleString()}</span>}
                      {row.metrics.hold3sRate != null && <span>3秒留存 {row.metrics.hold3sRate}%</span>}
                      {row.localMediaPath && <span>已附本地视频</span>}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : view === 'cards' ? (
          <div className="pb-card-grid">
            {visible.map((row) => {
              const sm = SHELL_BADGE[row.shellStatus];
              return (
                <article key={row.id} className="pb-idea-card" onClick={() => setSelected(row)}>
                  <div className="pb-idea-card-head">
                    <span className={`pb-badge tone-${sm.tone}`}>{sm.label}</span>
                    <span className="pb-code tabular-nums">{row.matchScore > 0 ? `${row.matchScore}分` : platformLabel(row.platform)}</span>
                  </div>
                  <h4>{row.title}</h4>
                  <p className="pb-card-desc">
                    {row.breakdown ? row.breakdown.summary : row.transcript.slice(0, 80) || '点击打开 AI 拆片抽屉'}
                  </p>
                  <div className="pb-card-foot tabular-nums">
                    <span>{row.author || platformLabel(row.platform)}</span>
                    <span>{row.breakdown ? '已拆片' : '待拆片'}</span>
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
                  <th>状态</th>
                  <th>匹配分</th>
                  <th>标题 & 作者</th>
                  <th>互动与留存</th>
                  <th>AI 拆片摘要</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const sm = SHELL_BADGE[row.shellStatus];
                  return (
                    <tr key={row.id} onClick={() => setSelected(row)}>
                      <td><span className={`pb-badge tone-${sm.tone}`}>{sm.label}</span></td>
                      <td className="tabular-nums pb-td-code">{row.matchScore || '—'}</td>
                      <td><strong>{row.title}</strong> {row.author ? `· ${row.author}` : ''}</td>
                      <td className="tabular-nums">
                        {row.metrics.views != null ? `播放 ${row.metrics.views.toLocaleString()}` : '—'}
                        {row.metrics.likes != null ? ` · 赞 ${row.metrics.likes.toLocaleString()}` : ''}
                        {row.metrics.hold3sRate != null ? ` · 3s ${row.metrics.hold3sRate}%` : ''}
                      </td>
                      <td>{row.breakdown?.summary || row.shellReason || '待拆片'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && (
        <ReferenceBreakdownDialog
          item={selected}
          productId={productId || selected.productId}
          target={data.analysisTarget}
          targetHint={data.analysisHint}
          onClose={() => setSelected(null)}
          onUpdated={(next) => {
            setSelected(next);
            setData((cur) => ({ ...cur, items: cur.items.map((x) => (x.id === next.id ? next : x)) }));
          }}
          onDeleted={(id) => {
            setData((cur) => ({ ...cur, items: cur.items.filter((x) => x.id !== id) }));
          }}
          onWriteScript={(ref) => {
            setScriptSeed({ productId: productId || ref.productId || '', referenceId: ref.id });
            setPage('scripts');
          }}
          onOpenSettings={() => setPage('settings')}
        />
      )}
    </div>
  );
}
