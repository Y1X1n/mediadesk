import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  PlaybookProductDto,
  PlaybookReviewDto,
  PlaybookReviewListDto,
  PlaybookScriptDto,
} from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';

const VERDICT_META: Record<string, { label: string; tone: 'ok' | 'warn' | 'muted' }> = {
  approved: { label: '审片通过 · 准予发布', tone: 'ok' },
  changes_requested: { label: '需修改重剪', tone: 'warn' },
  pending: { label: '待审片', tone: 'muted' },
};

export function VideoReviewPage(): ReactNode {
  const toast = useToast();
  const { setPage } = useApp();
  const [products, setProducts] = useState<PlaybookProductDto[]>([]);
  const [productId, setProductId] = useState('');
  const [scripts, setScripts] = useState<PlaybookScriptDto[]>([]);
  const [scriptId, setScriptId] = useState('');
  const [data, setData] = useState<PlaybookReviewListDto>({
    items: [],
    analysisTarget: null,
    analysisHint: '',
  });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [videoPath, setVideoPath] = useState('');
  const [cutNotes, setCutNotes] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(
    async (pid: string, preferReviewId?: string) => {
      try {
        const [revRes, scRes] = await Promise.all([
          unwrap(window.mediadesk.playbook.listReviews({ productId: pid || undefined })),
          unwrap(window.mediadesk.playbook.listScripts({ productId: pid || undefined })),
        ]);
        setData(revRes);
        setScripts(scRes.items);
        if (!scriptId && scRes.items[0]) setScriptId(scRes.items[0].id);
        const chosen =
          revRes.items.find((x) => x.id === preferReviewId) ??
          revRes.items.find((x) => x.id === activeId) ??
          revRes.items[0] ??
          null;
        setActiveId(chosen?.id ?? null);
        setManualNotes(chosen?.manualNotes ?? '');
      } catch (err) {
        toast.notify(errorMessage(err), 'error');
      }
    },
    [activeId, scriptId, toast],
  );

  useEffect(() => {
    void unwrap(window.mediadesk.playbook.list()).then((list) => {
      setProducts(list);
      const first = list[0]?.id ?? '';
      setProductId(first);
      void loadAll(first);
    });
  }, []);

  const active = data.items.find((x) => x.id === activeId) ?? null;

  const createReview = async (): Promise<void> => {
    if (!scriptId) {
      toast.notify('请先选择对应的定稿分镜脚本', 'error');
      return;
    }
    setBusy(true);
    try {
      const created = await unwrap(
        window.mediadesk.playbook.createReview(scriptId, { videoPath, cutNotes }),
      );
      setVideoPath('');
      setCutNotes('');
      await loadAll(productId, created.id);
      toast.notify(`已提交 ${created.scriptCode} ${created.cutVersion} 待审`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runAIReview = async (): Promise<void> => {
    if (!active) return;
    if (!data.analysisTarget) {
      setPage('settings');
      return;
    }
    setBusy(true);
    try {
      const next = await unwrap(
        window.mediadesk.playbook.aiRunReview(active.id, { destination: data.analysisTarget.proof }),
      );
      setData((cur) => ({ ...cur, items: cur.items.map((x) => (x.id === next.id ? next : x)) }));
      toast.notify(
        next.verdict === 'approved' ? 'AI 审片通过' : 'AI 已标出需修改项，可复制修改单发给剪辑',
        next.verdict === 'approved' ? 'success' : 'info',
      );
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (verdict: 'approved' | 'changes_requested'): Promise<void> => {
    if (!active) return;
    setBusy(true);
    try {
      const next = await unwrap(
        window.mediadesk.playbook.decideReview(active.id, { verdict, manualNotes }),
      );
      setData((cur) => ({ ...cur, items: cur.items.map((x) => (x.id === next.id ? next : x)) }));
      toast.notify(verdict === 'approved' ? '已签发准予发布，可前往绑定发布记录' : '已打回剪辑修改', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const copyHandback = async (item: PlaybookReviewDto): Promise<void> => {
    const text = item.handbackText || `${item.scriptCode} ${item.cutVersion}：${item.manualNotes}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.notify('已复制《审片修改意见单》', 'success');
    } catch {
      toast.notify('复制失败，请手动选中复制', 'error');
    }
  };

  return (
    <div className="pb-page" data-testid="page-review">
      <PageHeader
        title="AI 审片验收台"
        subtitle="剪辑交回初剪成片后，由多模态 AI 对照定稿脚本与商品事实档案逐项核验，生成带时间点的《审片修改意见单》。"
        count={data.items.length}
        actions={
          <div className="pb-head-actions">
            <select
              className="pb-select-inline"
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                void loadAll(e.target.value);
              }}
            >
              <option value="">全部商品档案</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Button size="sm" variant="secondary" onClick={() => setPage('performance')}>
              去绑定发布与复盘 →
            </Button>
          </div>
        }
      />

      <section className="pb-section" style={{ marginBottom: 14 }} data-testid="review-submit-form">
        <div className="pb-form-grid">
          <label>
            <span>对应定稿分镜脚本</span>
            <select value={scriptId} onChange={(e) => setScriptId(e.target.value)}>
              <option value="">请选择分镜脚本</option>
              {scripts.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.code} · {sc.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>初剪视频路径（可选，≤18MB 直传多模态 AI 审片）</span>
            <input
              value={videoPath}
              placeholder="/path/to/cut-v1.mp4"
              onChange={(e) => setVideoPath(e.target.value)}
            />
          </label>
        </div>
        <div className="pb-audience-input-row" style={{ marginTop: 10 }}>
          <textarea
            rows={2}
            value={cutNotes}
            placeholder="剪辑交付备注 / 实际成片字幕与改动说明（无视频文件时亦可对照脚本核查）"
            onChange={(e) => setCutNotes(e.target.value)}
          />
          <Button variant="primary" size="sm" disabled={busy || !scriptId} data-testid="review-create-btn" onClick={() => void createReview()}>
            提交初剪待审
          </Button>
        </div>
      </section>

      <div className="sc-layout">
        <aside className="sc-rail">
          <div className="sc-rail-title">审片队列（{data.items.length}）</div>
          {data.items.length === 0 ? (
            <div className="pb-empty-val" style={{ padding: 12 }}>
              暂无待审成片，先在上方提交初剪版本。
            </div>
          ) : (
            data.items.map((rv) => {
              const vm = VERDICT_META[rv.verdict] ?? VERDICT_META.pending;
              return (
                <button
                  key={rv.id}
                  type="button"
                  data-testid={`review-item-${rv.cutVersion}`}
                  className={`sc-rail-item${rv.id === activeId ? ' is-on' : ''}`}
                  onClick={() => {
                    setActiveId(rv.id);
                    setManualNotes(rv.manualNotes);
                  }}
                >
                  <div className="sc-rail-top">
                    <span className="pb-code tabular-nums">
                      {rv.scriptCode} · {rv.cutVersion}
                    </span>
                    <span className={`pb-badge tone-${vm.tone}`}>{vm.label}</span>
                  </div>
                  <div className="sc-rail-name">{rv.scriptTitle}</div>
                  <div className="sc-rail-meta">{rv.videoPath ? '已附本地视频' : rv.cutNotes.slice(0, 28) || '纯备注核验'}</div>
                </button>
              );
            })
          )}
        </aside>

        <div className="sc-main">
          {!active ? (
            <EmptyState
              icon="film"
              title="选择一条审片记录开始核验"
              description="AI 对照原定分镜脚本、逐镜时间表与商品事实档案给出精确修改指令，不靠本地硬拆。"
            />
          ) : (
            <section className="pb-section">
              <div className="pb-section-head">
                <div>
                  <h2 className="pb-h2">
                    {active.scriptCode} · {active.scriptTitle}
                    <span className="pb-rev">{active.cutVersion}</span>
                  </h2>
                  <p className="pb-hint">{active.videoPath || active.cutNotes}</p>
                </div>
                <span className={`pb-badge tone-${(VERDICT_META[active.verdict] ?? VERDICT_META.pending).tone}`}>
                  {(VERDICT_META[active.verdict] ?? VERDICT_META.pending).label}
                </span>
              </div>

              <div className="pb-ai-bar">
                {data.analysisTarget ? (
                  <div className="pb-ai-controls">
                    <span className="pb-ai-meta" style={{ marginBottom: 0 }}>
                      AI 审片接收方：<strong>{data.analysisTarget.name} · {data.analysisTarget.model}</strong>
                      {active.videoPath ? '（附初剪视频多模态对账）' : '（脚本与备注文本核验）'}
                    </span>
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => void runAIReview()}>
                      {busy ? 'AI 审片中…' : active.report ? '重新让 AI 审片' : '确认发送 · AI 对照脚本审片'}
                    </Button>
                  </div>
                ) : (
                  <div className="pb-ai-controls">
                    <span>{data.analysisHint || '请先配置在线模型（推荐多模态视频理解模型）。'}</span>
                    <Button variant="primary" size="sm" onClick={() => setPage('settings')}>
                      前往模型设置
                    </Button>
                  </div>
                )}
              </div>

              {active.report && (
                <div style={{ marginBottom: 14 }}>
                  <div className="sr-bd-summary" style={{ marginBottom: 10 }}>
                    <strong>AI 总评：</strong>
                    {active.report.summary}
                  </div>
                  <div className="pb-overview-grid">
                    <div className="sr-kv"><span>前 3 秒钩子</span><b>{active.report.hookCheck || '—'}</b></div>
                    <div className="sr-kv"><span>商品事实与不含配件</span><b>{active.report.factCheck || '—'}</b></div>
                    <div className="sr-kv"><span>节奏与视觉证明</span><b>{active.report.pacingCheck || '—'}</b></div>
                  </div>
                  {active.report.items.length > 0 && (
                    <div className="pb-table-wrap" style={{ marginTop: 10 }}>
                      <table className="pb-table">
                        <thead>
                          <tr>
                            <th>时间点</th>
                            <th>级别</th>
                            <th>维度</th>
                            <th>问题描述</th>
                            <th>给剪辑师的修改指令</th>
                          </tr>
                        </thead>
                        <tbody>
                          {active.report.items.map((it, idx) => (
                            <tr key={idx}>
                              <td className="pb-td-code tabular-nums">{it.timecode || '全片'}</td>
                              <td>
                                <span className={`pb-badge tone-${it.severity === 'blocker' ? 'err' : it.severity === 'warn' ? 'warn' : 'muted'}`}>
                                  {it.severity}
                                </span>
                              </td>
                              <td>{it.category}</td>
                              <td>{it.issue}</td>
                              <td><strong>{it.fix}</strong></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="pb-audience-input-row" style={{ marginBottom: 12 }}>
                <textarea
                  rows={2}
                  value={manualNotes}
                  placeholder="编导补充审片批注（通过或打回重剪时一并保存）"
                  onChange={(e) => setManualNotes(e.target.value)}
                />
              </div>

              <div className="pb-head-actions">
                <Button variant="primary" size="sm" disabled={busy} data-testid="review-approve-btn" onClick={() => void decide('approved')}>
                  审片通过 · 准予发布
                </Button>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => void decide('changes_requested')}>
                  打回剪辑修改
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void copyHandback(active)}>
                  复制《审片修改意见单》
                </Button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
