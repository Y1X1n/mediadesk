import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  PlaybookProductDto,
  PlaybookPubDto,
  PlaybookPubListDto,
  PlaybookScriptDto,
} from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { PLATFORM_OPTIONS, platformLabel } from '../features/playbook/labels';

const DIAG_TONE: Record<string, 'ok' | 'warn' | 'err' | 'muted'> = {
  mother_ready: 'ok',
  hook_fix: 'warn',
  proof_fix: 'warn',
  interaction_fix: 'warn',
  small_sample: 'muted',
  tracking: 'muted',
};

export function PerformancePage(): ReactNode {
  const toast = useToast();
  const { setPage } = useApp();
  const [products, setProducts] = useState<PlaybookProductDto[]>([]);
  const [productId, setProductId] = useState('');
  const [scripts, setScripts] = useState<PlaybookScriptDto[]>([]);
  const [data, setData] = useState<PlaybookPubListDto>({
    items: [],
    analysisTarget: null,
    analysisHint: '',
  });
  const [mode, setMode] = useState<'none' | 'bind' | 'csv'>('none');
  const [selected, setSelected] = useState<PlaybookPubDto | null>(null);
  const [busy, setBusy] = useState(false);

  // Bind form
  const [bindScriptId, setBindScriptId] = useState('');
  const [bindPlatform, setBindPlatform] = useState('tiktok');
  const [bindItemId, setBindItemId] = useState('');
  const [bindUrl, setBindUrl] = useState('');
  const [csvText, setCsvText] = useState('');
  const [retroComments, setRetroComments] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);

  const loadAll = useCallback(
    async (pid: string) => {
      try {
        const [pubRes, scRes] = await Promise.all([
          unwrap(window.mediadesk.playbook.listPublications({ productId: pid || undefined })),
          unwrap(window.mediadesk.playbook.listScripts({ productId: pid || undefined })),
        ]);
        setData(pubRes);
        setScripts(scRes.items);
        if (!bindScriptId && scRes.items[0]) setBindScriptId(scRes.items[0].id);
      } catch (err) {
        toast.notify(errorMessage(err), 'error');
      }
    },
    [bindScriptId, toast],
  );

  useEffect(() => {
    void unwrap(window.mediadesk.playbook.list()).then((list) => {
      setProducts(list);
      const first = list[0]?.id ?? '';
      setProductId(first);
      void loadAll(first);
    });
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (selected && el && !el.open) el.showModal();
  }, [selected]);

  const summary = useMemo(() => {
    let mothers = 0;
    let totalInteractions = 0;
    let totalViews = 0;
    for (const it of data.items) {
      if (it.diagnosis.stage === 'mother_ready' || it.status === 'promoted_mother') mothers++;
      totalInteractions += (it.metrics.likes ?? 0) + (it.metrics.comments ?? 0) + (it.metrics.shares ?? 0);
      totalViews += it.metrics.views ?? 0;
    }
    return { mothers, totalInteractions, totalViews };
  }, [data.items]);

  const submitBind = async (): Promise<void> => {
    if (!bindScriptId) return;
    setBusy(true);
    try {
      await unwrap(
        window.mediadesk.playbook.bindPublication(bindScriptId, {
          platform: bindPlatform,
          platformItemId: bindItemId,
          publishedUrl: bindUrl,
        }),
      );
      setBindItemId('');
      setBindUrl('');
      setMode('none');
      await loadAll(productId);
      toast.notify('已绑定发布作品与脚本族谱', 'success');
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
        window.mediadesk.playbook.importMetricsCSV({ productId: productId || undefined, csvText }),
      );
      setCsvText('');
      setMode('none');
      await loadAll(productId);
      toast.notify(`已合并更新 ${res.updated} 条脚本回收指标`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const syncChannels = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.syncChannelMetrics(productId));
      await loadAll(productId);
      toast.notify(`已从后台采集作品库同步 ${res.synced} 条最新播放与互动指标`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runRetro = async (): Promise<void> => {
    if (!selected) return;
    if (!data.analysisTarget) {
      setPage('settings');
      return;
    }
    setBusy(true);
    try {
      const next = await unwrap(
        window.mediadesk.playbook.aiAnalyzePublication(selected.id, {
          destination: data.analysisTarget.proof,
          comments: retroComments.trim(),
        }),
      );
      setSelected(next);
      setData((cur) => ({ ...cur, items: cur.items.map((x) => (x.id === next.id ? next : x)) }));
      toast.notify('AI 三层商业复盘已完成', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const promoteMother = async (): Promise<void> => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.promoteMother(selected.id));
      setSelected(res.publication);
      setData((cur) => ({
        ...cur,
        items: cur.items.map((x) => (x.id === res.publication.id ? res.publication : x)),
      }));
      toast.notify('已晋升为「① 自营起量母片」，已自动加入次日裂变池', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-page" data-testid="page-performance">
      <PageHeader
        title="数据回收与三层复盘"
        subtitle="发布绑定脚本族谱 → 自动合并后台采集与经营/电商 CSV 指标 → 按注意力/兴趣/转化三层归因，达标一键晋升自营母片。"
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
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void syncChannels()}>
              同步后台采集指标
            </Button>
            <Button size="sm" variant="secondary" data-testid="perf-open-csv" onClick={() => setMode(mode === 'csv' ? 'none' : 'csv')}>
              导入经营/电商 CSV
            </Button>
            <Button size="sm" variant="primary" data-testid="perf-open-bind" onClick={() => setMode(mode === 'bind' ? 'none' : 'bind')}>
              ＋ 绑定已发作品
            </Button>
          </div>
        }
      />

      <section className="pb-overview-card">
        <div className="pb-overview-grid" style={{ marginBottom: 0 }}>
          <div className="pb-kpi">
            <span>已绑定脚本作品</span>
            <strong className="tabular-nums">{data.items.length}</strong>
            <small>全链路可回查至具体分镜</small>
          </div>
          <div className="pb-kpi">
            <span>起量 / 爆款母片</span>
            <strong className="tabular-nums">{summary.mothers}</strong>
            <small>达标可直接推入明日裂变</small>
          </div>
          <div className="pb-kpi">
            <span>累计互动（赞评转）</span>
            <strong className="tabular-nums">{summary.totalInteractions.toLocaleString()}</strong>
            <small>来自导入内容表现表</small>
          </div>
          <div className="pb-kpi">
            <span>累计回收播放</span>
            <strong className="tabular-nums">{summary.totalViews.toLocaleString()}</strong>
            <small>抖音 / 视频号 / TikTok / X</small>
          </div>
        </div>
      </section>

      {mode === 'bind' && (
        <section className="pb-section" style={{ marginBottom: 14 }} data-testid="perf-bind-form">
          <div className="pb-form-grid">
            <label>
              <span>绑定分镜脚本</span>
              <select value={bindScriptId} onChange={(e) => setBindScriptId(e.target.value)}>
                <option value="">选择脚本</option>
                {scripts.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.code} · {sc.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>发布平台</span>
              <select value={bindPlatform} onChange={(e) => setBindPlatform(e.target.value)}>
                {PLATFORM_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>平台作品 ID（用于自动匹配后台 6h 采集快照）</span>
              <input value={bindItemId} placeholder="如：7412345678901234567" onChange={(e) => setBindItemId(e.target.value)} />
            </label>
            <label>
              <span>已发作品链接</span>
              <input value={bindUrl} placeholder="https://www.tiktok.com/..." onChange={(e) => setBindUrl(e.target.value)} />
            </label>
          </div>
          <div className="pb-fact-actions" style={{ marginTop: 10 }}>
            <Button variant="primary" size="sm" disabled={busy || !bindScriptId} data-testid="perf-bind-submit" onClick={() => void submitBind()}>
              确认绑定
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setMode('none')}>
              取消
            </Button>
          </div>
        </section>
      )}

      {mode === 'csv' && (
        <section className="pb-section" style={{ marginBottom: 14 }} data-testid="perf-csv-form">
          <p className="pb-hint" style={{ marginTop: 0, marginBottom: 8 }}>
            粘贴内容表现 CSV（按「脚本编号 / 作品ID / 链接」自动合并：播放、点赞、评论、转发、3秒留存、完播率、平均观看、内容兴趣点击率）。
          </p>
          <textarea
            rows={4}
            style={{ width: '100%' }}
            className="sr-textarea"
            value={csvText}
            placeholder={'脚本编号,播放,点赞,评论,转发,3秒留存,完播率,点击率\nS01,42000,2800,310,160,46,25,3.1'}
            onChange={(e) => setCsvText(e.target.value)}
          />
          <div className="pb-fact-actions" style={{ marginTop: 10 }}>
            <Button variant="primary" size="sm" disabled={busy || !csvText.trim()} data-testid="perf-csv-submit" onClick={() => void submitCSV()}>
              合并导入指标
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setMode('none')}>
              取消
            </Button>
          </div>
        </section>
      )}

      <section className="pb-section">
        {data.items.length === 0 ? (
          <EmptyState
            icon="chart"
            title="还没有绑定已发布脚本"
            description="审片通过并发布后，点击「绑定已发作品」挂接脚本编号，即可汇聚后台互动与留存指标做纯内容三层复盘。"
          />
        ) : (
          <div className="pb-table-wrap">
            <table className="pb-table">
              <thead>
                <tr>
                  <th>脚本族谱</th>
                  <th>平台</th>
                  <th>注意力（播放 / 3秒 / 完播）</th>
                  <th>内容兴趣点击</th>
                  <th>内容体验（点赞 / 评论 / 转发）</th>
                  <th>漏斗诊断</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.id} data-testid={`perf-row-${row.scriptCode}`} onClick={() => setSelected(row)}>
                    <td>
                      <strong className="pb-td-code tabular-nums">{row.scriptCode}</strong>{' '}
                      <span>{row.scriptTitle}</span>
                    </td>
                    <td><span className="pb-chip">{platformLabel(row.platform)}</span></td>
                    <td className="tabular-nums">
                      {row.metrics.views != null ? row.metrics.views.toLocaleString() : '—'}
                      {row.metrics.hold3sRate != null ? ` · 3s ${row.metrics.hold3sRate}%` : ''}
                      {row.metrics.completionRate != null ? ` · 完播 ${row.metrics.completionRate}%` : ''}
                    </td>
                    <td className="tabular-nums">{row.metrics.ctr != null ? `${row.metrics.ctr}%` : '—'}</td>
                    <td className="tabular-nums">
                      {row.metrics.likes != null ? `赞 ${row.metrics.likes.toLocaleString()}` : '—'}
                      {row.metrics.comments != null ? ` · 评 ${row.metrics.comments.toLocaleString()}` : ''}
                      {row.metrics.shares != null ? ` · 转 ${row.metrics.shares.toLocaleString()}` : ''}
                    </td>
                    <td>
                      <span className={`pb-badge tone-${DIAG_TONE[row.diagnosis.stage] ?? 'muted'}`}>
                        {row.status === 'promoted_mother' ? '★ 已晋升自营母片' : row.diagnosis.label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && (
        <dialog
          ref={dialogRef}
          className="pb-dialog"
          data-testid="perf-retro-dialog"
          onCancel={(e) => {
            e.preventDefault();
            setSelected(null);
          }}
          onClick={(e) => {
            if (e.target === dialogRef.current) setSelected(null);
          }}
        >
          <div className="pb-dialog-head">
            <div>
              <h3>{selected.scriptCode} · {selected.scriptTitle}</h3>
              <div className="pb-dialog-badges">
                <span className={`pb-badge tone-${DIAG_TONE[selected.diagnosis.stage] ?? 'muted'}`}>
                  {selected.diagnosis.label}
                </span>
                <span className="pb-chip">{platformLabel(selected.platform)}</span>
              </div>
            </div>
            <button type="button" className="pb-close-btn" aria-label="关闭" onClick={() => setSelected(null)}>
              ✕
            </button>
          </div>
          <div className="pb-dialog-body">
            {selected.diagnosis.reasons.length > 0 && (
              <div className="sr-bd-summary" style={{ marginBottom: 12 }}>
                {selected.diagnosis.reasons.join('；')}
              </div>
            )}
            <div className="pb-ai-bar">
              {data.analysisTarget ? (
                <>
                  <div className="pb-ai-meta">
                    AI 控制变量复盘接收方：<strong>{data.analysisTarget.name} · {data.analysisTarget.model}</strong>（自动带上同母片变体数据与商品事实档案）
                  </div>
                  <div className="pb-ai-controls">
                    <input
                      value={retroComments}
                      placeholder="可选：贴入评论区真实用户提问或退货原因"
                      onChange={(e) => setRetroComments(e.target.value)}
                    />
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => void runRetro()}>
                      {busy ? 'AI 复盘中…' : '确认发送 · AI 三层复盘'}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="pb-ai-controls">
                  <span>{data.analysisHint || '请先配置在线模型。'}</span>
                  <Button variant="primary" size="sm" onClick={() => setPage('settings')}>
                    前往模型设置
                  </Button>
                </div>
              )}
            </div>

            {selected.retro && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="sr-kv"><span>表现概括（{selected.retro.problemLocation}）</span><b>{selected.retro.performanceSummary}</b></div>
                <div className="sr-kv"><span>下一轮单变量测试假设</span><b>{selected.retro.nextTestHypothesis}</b></div>
                {selected.retro.actions.length > 0 && (
                  <div className="pb-table-wrap">
                    <table className="pb-table">
                      <thead>
                        <tr><th>决策</th><th>对象</th><th>理由</th></tr>
                      </thead>
                      <tbody>
                        {selected.retro.actions.map((a, idx) => (
                          <tr key={idx}>
                            <td><span className="pb-chip">{a.decision}</span></td>
                            <td>{a.target}</td>
                            <td>{a.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="pb-dialog-foot">
            <Button variant="secondary" size="sm" onClick={() => { setSelected(null); setPage('playbook'); }}>
              去更新商品事实档案
            </Button>
            <div className="pb-dialog-foot-right">
              <Button variant="primary" size="sm" disabled={busy} data-testid="perf-promote-mother" onClick={() => void promoteMother()}>
                晋升为自营母片 → 进明日裂变
              </Button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
