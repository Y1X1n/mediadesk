import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentInboxDto,
  AgentRunDto,
  DropzoneEventDto,
  PlaybookProductDto,
  PlaybookRefDto,
  PlaybookReviewDto,
  PlaybookScriptDto,
  PlaybookTargetDto,
  WatcherStatusDto,
} from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { FactExtractDialog } from '../features/playbook/FactExtractDialog';
import { OnboardingGuide } from '../features/playbook/OnboardingGuide';
import { addToBasket } from '../features/scripts/citationBasketStore';

const EMPTY_INBOX: AgentInboxDto = {
  toApproveRefs: [], topCandidates: [], crossMigrations: [], pendingIdeas: [],
  draftScripts: [], toFinalizeScripts: [], toSignOffReviews: [], toScaleMothers: [],
  pendingRefCount: 0, runs: [], hotDirs: {}, analysisTarget: null, analysisHint: '',
};

function targetOf(inbox: AgentInboxDto): PlaybookTargetDto | null {
  return inbox.analysisTarget ?? null;
}

function stepTone(status: string): string {
  if (status === 'done') return 'is-done';
  if (status === 'failed') return 'is-failed';
  if (status === 'warn' || status === 'running') return 'is-warn';
  return '';
}

export function InboxPage(): ReactNode {
  const toast = useToast();
  const { setPage, setScriptSeed, refreshProjects } = useApp();
  const [products, setProducts] = useState<PlaybookProductDto[]>([]);
  const [productId, setProductId] = useState('');
  const [inbox, setInbox] = useState<AgentInboxDto>(EMPTY_INBOX);
  const [watcher, setWatcher] = useState<WatcherStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);
  const [liveRun, setLiveRun] = useState<AgentRunDto | null>(null);
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const [lastDrop, setLastDrop] = useState<string>('');
  const [hookByScript, setHookByScript] = useState<Record<string, string>>({});
  const refreshTimer = useRef<number | null>(null);

  const loadWatcher = useCallback(async () => {
    try {
      setWatcher(await unwrap(window.mediadesk.watcher.status()));
    } catch {
      setWatcher(null);
    }
  }, []);

  const loadInbox = useCallback(async (pid: string) => {
    try {
      const data = await unwrap(window.mediadesk.agent.inbox(pid ? { productId: pid } : undefined));
      setInbox(data);
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void (async () => {
      try {
        const list = await unwrap(window.mediadesk.playbook.list());
        setProducts(list);
        const pid = productId || list[0]?.id || '';
        setProductId(pid);
        await Promise.all([loadInbox(pid), loadWatcher()]);
      } catch (err) {
        toast.notify(errorMessage(err), 'error');
        setLoading(false);
      }
    })();
  }, []);

  const scheduleRefresh = useCallback((pid: string) => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      void loadInbox(pid);
      void loadWatcher();
      void refreshProjects();
    }, 280);
  }, [loadInbox, loadWatcher, refreshProjects]);

  useEffect(() => {
    const offRun = window.mediadesk.agent.onRun((run) => {
      setLiveRun(run);
      if (run.status !== 'running') scheduleRefresh(productId);
    });
    const offDrop = window.mediadesk.watcher.onDropzoneEvent((evt) => {
      setLastDrop(`${evt.action}${evt.file ? ' · ' + evt.file : ''}${evt.deduped ? '（已去重）' : ''}`);
      scheduleRefresh(productId);
    });
    if (productId) void loadInbox(productId);
    return () => {
      offRun?.();
      offDrop?.();
    };
  }, [productId, loadInbox, scheduleRefresh]);

  const target = targetOf(inbox);
  const topCandidates = (inbox.topCandidates ?? []) as unknown as PlaybookRefDto[];
  const crossMigrations = (inbox.crossMigrations ?? []) as unknown as PlaybookRefDto[];
  const draftScripts = ((inbox.draftScripts?.length ? inbox.draftScripts : inbox.toFinalizeScripts) ?? []) as unknown as PlaybookScriptDto[];
  const reviews = (inbox.toSignOffReviews ?? []) as unknown as PlaybookReviewDto[];
  const mothers = (inbox.toScaleMothers ?? []) as Array<Record<string, unknown>>;
  const pendingIdeas = (inbox.pendingIdeas ?? []) as Array<Record<string, unknown>>;
  const runs = inbox.runs ?? [];

  const runSource = liveRun ?? runs[0] ?? null;
  const progressPct = useMemo(() => {
    if (!runSource) return 0;
    if (runSource.status === 'done') return 100;
    if (runSource.status === 'failed') return 100;
    const stepDone = runSource.steps.filter((s) => s.status === 'done' || s.status === 'failed').length;
    return Math.min(90, 18 + stepDone * 24);
  }, [runSource]);

  const requireProduct = (): string | null => {
    if (!productId) {
      toast.notify('请先创建或选择一个商品档案', 'error');
      return null;
    }
    return productId;
  };

  const requireTarget = (): PlaybookTargetDto | null => {
    if (!target) {
      toast.notify('尚未配置在线模型，正在前往设置', 'info');
      setPage('settings');
      return null;
    }
    return target;
  };

  const runSourcing = async (): Promise<void> => {
    const pid = requireProduct();
    const tgt = requireTarget();
    if (!pid || !tgt) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.agent.runSourcing(pid, { destination: tgt.proof, maxBreakdown: 4 }));
      setLiveRun(res.run);
      await loadInbox(pid);
      toast.notify(`早班筛选完成：评估 ${res.screened} 条，并发拆片 ${res.brokenDown} 条`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const breakdownRef = async (ref: PlaybookRefDto): Promise<void> => {
    const tgt = requireTarget();
    if (!tgt) return;
    setBusy(true);
    try {
      await unwrap(window.mediadesk.playbook.aiBreakdownReference(ref.id, { destination: tgt.proof, productId: productId || undefined }));
      await loadInbox(productId);
      toast.notify(`已完成 5 层骨相拆片：${ref.title}`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const migrateRef = async (ref: PlaybookRefDto): Promise<void> => {
    const pid = requireProduct();
    const tgt = requireTarget();
    if (!pid || !tgt) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.agent.runCrossMigrate(ref.id, { destination: tgt.proof, productId: pid }));
      setLiveRun(res.run);
      await loadInbox(pid);
      toast.notify(`跨类目迁移完成：收入 ${res.corpusCreated} 条语料，脚本草稿已推入收件箱`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const autoScriptIdea = async (idea: Record<string, unknown>): Promise<void> => {
    const pid = requireProduct();
    const tgt = requireTarget();
    if (!pid || !tgt) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.agent.runAutoScript(pid, {
        destination: tgt.proof, ideaId: String(idea.id ?? ''),
        structureType: 'A_fast_proof', hookCategory: 'visual_contrast',
      }));
      setLiveRun(res.run);
      await loadInbox(pid);
      toast.notify(`AI 已按选题生成脚本草稿（自修 ${res.repairRounds} 轮）`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveFinal = async (sc: PlaybookScriptDto): Promise<void> => {
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.saveFinalScript(sc.id));
      await loadInbox(productId);
      toast.notify(`已保存定稿并导出：${res.exportPath}`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const forkVariants = async (scriptId: string): Promise<void> => {
    const tgt = requireTarget();
    if (!tgt) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.aiForkHookVariants(scriptId, {
        destination: tgt.proof, count: 5, hookCategory: hookByScript[scriptId] || undefined,
      }));
      await loadInbox(productId);
      toast.notify(`已锁死后段生成 ${res.created.length} 版 V1–V5 控制变量变体`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteDraft = async (sc: PlaybookScriptDto): Promise<void> => {
    try {
      await unwrap(window.mediadesk.playbook.deleteScript(sc.id));
      await loadInbox(productId);
      toast.notify('草稿已移入 30 天回收站', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const clearDrafts = async (): Promise<void> => {
    try {
      const res = await unwrap(window.mediadesk.playbook.clearDraftScripts({ productId: productId || undefined }));
      await loadInbox(productId);
      toast.notify(`已清空 ${res.cleared} 条未保存草稿到回收站`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const decide = async (rv: PlaybookReviewDto, verdict: 'approved' | 'changes_requested'): Promise<void> => {
    try {
      await unwrap(window.mediadesk.playbook.decideReview(rv.id, { verdict, manualNotes: verdict === 'approved' ? '收件箱签发通过' : '退回修改' }));
      await loadInbox(productId);
      toast.notify(verdict === 'approved' ? `审片 ${rv.scriptCode || ''} ${rv.cutVersion} 已签发通过` : '已退回修改', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    }
  };

  const openInScripts = (sc: PlaybookScriptDto): void => {
    setScriptSeed({ productId: sc.productId, scriptId: sc.id });
    setPage('scripts');
  };

  const hot = (inbox.hotDirs ?? {}) as Record<string, unknown>;
  const hotOk = Boolean(watcher?.status?.running || watcher?.dirs?.radarExists || hot.radarExists);
  const extOk = Boolean(watcher?.dirs?.cutsExists !== undefined ? true : lastDrop || hot.radarExists);
  const radarPending = watcher?.status?.radarFiles ?? Number(hot.radarPending ?? 0);

  return (
    <div className="pb-page" data-testid="page-inbox">
      <PageHeader
        title="每日决策收件箱"
        subtitle="10 分钟批完 AI 已完成的工作：勾选拆片、迁移跨类目创意、定稿脚本与 V1–V5 变体、签发审片与优胜母片。"
        count={topCandidates.length + crossMigrations.length + draftScripts.length + reviews.length + mothers.length}
        actions={
          <div className="pb-head-actions">
            <select
              className="pb-select-inline"
              aria-label="收件箱商品档案"
              data-testid="inbox-product-select"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
            >
              {products.length === 0 && <option value="">请先建立商品档案</option>}
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <Button variant="ghost" size="sm" disabled={busy} data-testid="inbox-refresh" onClick={() => { void loadInbox(productId); void loadWatcher(); }}>
              刷新
            </Button>
          </div>
        }
      />

      <section className="pb-section v21-inbox-console">
        <Button variant="primary" size="sm" data-testid="inbox-extract-facts" onClick={() => setExtractOpen(true)}>
          丢资料一键建商品事实
        </Button>
        <Button variant="secondary" size="sm" disabled={busy || !productId} data-testid="inbox-run-sourcing" onClick={() => void runSourcing()}>
          {busy ? '流水线执行中…' : '运行早班竞品筛选'}
        </Button>
        <span className={`v21-light${hotOk ? ' is-ok' : ' is-warn'}`} data-testid="inbox-hot-light">
          热目录监听 {hotOk ? '在线' : '未启动'} · 待处理 {radarPending}
        </span>
        <span className={`v21-light${extOk ? ' is-ok' : ' is-warn'}`} data-testid="inbox-ext-light">
          扩展投递通道 {extOk ? '在线' : '待连接'}
        </span>
        <span className="pb-hint">
          {target ? `模型：${target.name} · ${target.model}` : inbox.analysisHint || '尚未配置在线模型'}
          {lastDrop ? ` · 最近投递：${lastDrop}` : ''}
        </span>
        <Button variant="ghost" size="sm" onClick={() => void loadWatcher()}>刷新热目录</Button>
      </section>

      <OnboardingGuide
        hasModel={Boolean(target)}
        hasProduct={products.length > 0}
        productId={productId}
        refreshKey={`${productId}:${runs.length}:${liveRun?.status ?? ''}:${lastDrop}`}
        onOpenSettings={() => setPage('settings')}
        onExtractFacts={() => setExtractOpen(true)}
        onOpenSourcing={() => setPage('sourcing')}
        onOpenScripts={() => setPage('scripts')}
      />

      {runSource && (
        <section className="pb-section v21-run-bar" data-testid="inbox-run-progress">
          <div className="v21-queue-top">
            <strong>
              {runSource.status === 'running' ? 'AI 正在运行' : runSource.status === 'failed' ? '最近运行失败' : '最近运行'} · {runSource.summary}
            </strong>
            <span className="pb-chip tabular-nums">{progressPct}%</span>
          </div>
          <div className="v21-bar-track" style={{ marginTop: 8 }}>
            <div className="v21-bar-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="v21-run-steps">
            {runSource.steps.map((st, idx) => (
              <span key={`${st.name}-${idx}`} className={`v21-step ${stepTone(st.status)}`} data-testid="inbox-run-step">
                {st.name} · {st.status}{st.detail ? `：${st.detail}` : ''}
              </span>
            ))}
            {runSource.steps.length === 0 && <span className="v21-empty-line">等待步骤日志…</span>}
          </div>
        </section>
      )}

      {loading ? (
        <div className="pb-empty-val" style={{ padding: 24 }}>正在汇总四组待批队列…</div>
      ) : products.length === 0 ? (
        <EmptyState
          icon="spark"
          title="还没有商品档案"
          description="先粘贴商品文案或参数表，让 AI 一键整理成待确认的商品事实档案，早班筛选与写稿流水线即可启动。"
          action={<Button variant="primary" size="sm" data-testid="inbox-empty-extract" onClick={() => setExtractOpen(true)}>丢资料一键建商品事实</Button>}
        />
      ) : (
        <div className="v21-inbox-grid" style={{ marginTop: 14 }}>
          <section className="v21-inbox-card" data-testid="inbox-queue-refs">
            <h3>① 待勾拆片 Top 15 <span>{topCandidates.length} 条</span></h3>
            {topCandidates.length === 0 ? (
              <div className="v21-empty-line">暂无候选片。可运行早班竞品筛选，或用扩展 / 热目录投递跨类目参考片。</div>
            ) : topCandidates.map((r) => (
              <div key={r.id} className="v21-queue-item" data-testid="inbox-ref-item">
                <div className="v21-queue-top">
                  <strong>{r.title}</strong>
                  <span className="pb-chip">{r.tier === 'cross_category' ? '跨类目' : r.tier === 'own_mother' ? '自家母片' : '同品类'} · {r.matchScore}分</span>
                </div>
                <div className="v21-queue-sub">{r.breakdown?.summary || r.shellReason || r.transcript.slice(0, 90) || '等待 AI 筛选'}</div>
                <div className="v21-queue-actions">
                  <Button variant="primary" size="sm" disabled={busy} data-testid={`inbox-breakdown-${r.id}`} onClick={() => void breakdownRef(r)}>
                    {r.breakdown ? '重新拆片' : '确认 AI 拆片'}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => {
                    addToBasket({ kind: 'breakdown', id: r.id, title: r.title, content: r.breakdown?.summary || r.transcript.slice(0, 120) || r.title });
                    toast.notify('已加入引用篮', 'success');
                  }}>＋ 引用篮</Button>
                </div>
              </div>
            ))}
          </section>

          <section className="v21-inbox-card" data-testid="inbox-queue-migrations">
            <h3>② 跨类目迁移与待批选题 <span>{crossMigrations.length + pendingIdeas.length} 条</span></h3>
            {crossMigrations.length === 0 && pendingIdeas.length === 0 && (
              <div className="v21-empty-line">暂无跨类目待迁移或待批选题。扩展 1 秒投递或拖入热目录后会自动拆片并生成迁移草稿。</div>
            )}
            {crossMigrations.map((r) => (
              <div key={r.id} className="v21-queue-item" data-testid="inbox-cross-item">
                <div className="v21-queue-top">
                  <strong>跨类目 · {r.title}</strong>
                  <span className="pb-chip">{r.shellStatus}</span>
                </div>
                <div className="v21-queue-sub">{r.shellReason || r.transcript.slice(0, 100) || '等待迁移脚本'}</div>
                <div className="v21-queue-actions">
                  <Button variant="primary" size="sm" disabled={busy} data-testid={`inbox-migrate-${r.id}`} onClick={() => void migrateRef(r)}>
                    1 分钟迁移并生成脚本草稿
                  </Button>
                </div>
              </div>
            ))}
            {pendingIdeas.map((idea) => {
              const data = (idea.idea ?? {}) as Record<string, unknown>;
              return (
                <div key={String(idea.id)} className="v21-queue-item" data-testid="inbox-idea-item">
                  <div className="v21-queue-top">
                    <strong>{String(idea.code ?? '')} · {String(data.angle ?? '待批选题')}</strong>
                    <span className="pb-chip">{String(data.hookType ?? '角度')}</span>
                  </div>
                  <div className="v21-queue-sub">{String(data.firstFrame ?? '')}</div>
                  <div className="v21-queue-actions">
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void autoScriptIdea(idea)}>AI 按此写稿</Button>
                  </div>
                </div>
              );
            })}
          </section>

          <section className="v21-inbox-card" data-testid="inbox-queue-scripts">
            <h3>
              ③ 待定稿脚本与 V1–V5 变体 <span>{draftScripts.length} 条</span>
              <button type="button" className="pb-link-btn" disabled={draftScripts.length === 0} data-testid="inbox-clear-drafts" onClick={() => void clearDrafts()}>
                清空未保存草稿
              </button>
            </h3>
            {draftScripts.length === 0 ? (
              <div className="v21-empty-line">暂无待定稿脚本。可对选题触发生成，或投递跨类目参考片自动生成迁移草稿。</div>
            ) : draftScripts.map((sc) => (
              <div key={sc.id} className="v21-queue-item" data-testid={`inbox-script-${sc.code}`}>
                <div className="v21-queue-top">
                  <strong>{sc.code} · {sc.title}</strong>
                  <span className={`pb-badge tone-${sc.audit.passed ? 'ok' : 'err'}`}>
                    {sc.audit.passed ? '底线门禁通过' : `${sc.audit.blockers?.length ?? sc.audit.issues.length} 项底线拦截`}
                  </span>
                </div>
                <div className="v21-queue-sub">
                  {sc.script.shots[0]?.spoken?.slice(0, 76) || '（无口播）'}
                  {sc.audit.totalRemainingSec < 0 ? ' · 参考朗读秒数偏紧（仅提示，不阻断）' : ''}
                </div>
                <div className="v21-chip-row">
                  <span className="pb-chip">{sc.variantType === 'hook_variant' ? 'V1–V5 变体' : '母片/主稿'}</span>
                  <span className="pb-chip tabular-nums">引用 {sc.citations?.length ?? 0} 条</span>
                  <span className="pb-chip tabular-nums">参考 {sc.audit.totalDurationSec}s / 口播约 {sc.audit.totalSpokenSec}s</span>
                </div>
                {sc.audit.info && sc.audit.info.length > 0 && (
                  <div className="v21-info-text">{sc.audit.info.slice(0, 2).join('；')}</div>
                )}
                <div className="v21-queue-actions">
                  <Button variant="primary" size="sm" disabled={busy} data-testid={`inbox-save-final-${sc.code}`} onClick={() => void saveFinal(sc)}>保存定稿</Button>
                  <select
                    className="pb-select-inline"
                    aria-label="选择变体钩子方向"
                    value={hookByScript[sc.id] ?? ''}
                    onChange={(e) => setHookByScript((cur) => ({ ...cur, [sc.id]: e.target.value }))}
                  >
                    <option value="">V1–V5 全维自动裂变</option>
                    <option value="visual_contrast">V1 视觉反常识</option>
                    <option value="pain_callout">V2 痛点直击</option>
                    <option value="wrong_way_fix">V3 纠偏避坑</option>
                    <option value="extreme_test">V4 极端实测</option>
                    <option value="comment_reply">V5 热评质疑</option>
                  </select>
                  <Button variant="secondary" size="sm" disabled={busy || sc.script.shots.length < 2} data-testid={`inbox-fork-${sc.code}`} onClick={() => void forkVariants(sc.id)}>
                    生成 V1–V5 变体
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => openInScripts(sc)}>编辑</Button>
                  <Button variant="ghost" size="sm" data-testid={`inbox-delete-draft-${sc.code}`} onClick={() => void deleteDraft(sc)}>删除</Button>
                </div>
              </div>
            ))}
          </section>

          <section className="v21-inbox-card" data-testid="inbox-queue-reviews">
            <h3>④ 待签发审片与优胜母片 <span>{reviews.length + mothers.length} 条</span></h3>
            {reviews.length === 0 && mothers.length === 0 && (
              <div className="v21-empty-line">暂无待签发审片或优胜母片。把成片命名为含 S01 / 标题 拖入热目录 `cuts-review/` 会自动建审片单。</div>
            )}
            {reviews.map((rv) => (
              <div key={rv.id} className="v21-queue-item" data-testid="inbox-review-item">
                <div className="v21-queue-top">
                  <strong>{rv.scriptCode || '脚本'} {rv.scriptTitle} · {rv.cutVersion}</strong>
                  <span className={`pb-badge tone-${rv.verdict === 'approved' ? 'ok' : rv.verdict === 'changes_requested' ? 'err' : 'warn'}`}>
                    {rv.verdict === 'pending' ? '待签发' : rv.verdict === 'changes_requested' ? '待修改' : '已通过'}
                  </span>
                </div>
                <div className="v21-queue-sub">{rv.report?.summary || rv.cutNotes || '等待多模态 AI 审片或人工签发'}</div>
                <div className="v21-queue-actions">
                  <Button variant="primary" size="sm" disabled={rv.verdict === 'approved'} onClick={() => void decide(rv, 'approved')}>签发通过</Button>
                  <Button variant="secondary" size="sm" disabled={rv.verdict === 'approved'} onClick={() => void decide(rv, 'changes_requested')}>退回修改</Button>
                  <Button variant="ghost" size="sm" onClick={() => setPage('review')}>去审片台</Button>
                </div>
              </div>
            ))}
            {mothers.map((m) => {
              const sid = String(m.scriptId ?? m.id ?? '');
              return (
                <div key={sid} className="v21-queue-item" data-testid="inbox-mother-item">
                  <div className="v21-queue-top">
                    <strong>优胜母片 · {String(m.scriptCode ?? '')} {String(m.scriptTitle ?? '')}</strong>
                    <span className="pb-badge tone-ok">{String(m.platform ?? '')}</span>
                  </div>
                  <div className="v21-queue-actions">
                    <Button variant="primary" size="sm" disabled={busy || !sid} onClick={() => void forkVariants(sid)}>锁后段裂变 V1–V5</Button>
                    <Button variant="ghost" size="sm" onClick={() => setPage('performance')}>去复盘台</Button>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}

      <section className="pb-section" style={{ marginTop: 14 }}>
        <h3 className="pb-sub-title" style={{ marginTop: 0 }}>近期 Agent 运行日志</h3>
        {runs.length === 0 ? (
          <div className="v21-empty-line">还没有运行记录。</div>
        ) : (
          <div className="v21-run-log">
            {runs.map((run) => (
              <div key={run.id} className="v21-run-row">
                <button type="button" className="pb-link-btn" onClick={() => setExpandedRun(expandedRun === run.id ? null : run.id)}>
                  {expandedRun === run.id ? '收起' : '展开'} · [{run.kind}] {run.summary || run.status}
                </button>
                <span className={`pb-badge tone-${run.status === 'done' ? 'ok' : run.status === 'failed' ? 'err' : 'warn'}`}>{run.status}</span>
                {expandedRun === run.id && (
                  <div className="v21-run-steps" style={{ width: '100%' }}>
                    {run.steps.map((st, idx) => (
                      <span key={idx} className={`v21-step ${stepTone(st.status)}`}>{st.name} · {st.detail}</span>
                    ))}
                    {run.errorText && <span className="v21-step is-failed">{run.errorText}</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <FactExtractDialog
        open={extractOpen}
        productId={productId || undefined}
        target={target}
        targetHint={inbox.analysisHint}
        onClose={() => setExtractOpen(false)}
        onDone={(detail) => {
          setExtractOpen(false);
          const pid = detail.product.id;
          setProducts((cur) => (cur.some((p) => p.id === pid) ? cur : [detail.product, ...cur]));
          setProductId(pid);
          void loadInbox(pid);
          toast.notify('事实已写入待确认档案，请到「商品与矩阵」逐项核对确认', 'success');
        }}
        onOpenSettings={() => {
          setExtractOpen(false);
          setPage('settings');
        }}
      />
      <span style={{ display: 'none' }}>{loading ? '' : ''}</span>
    </div>
  );
}
