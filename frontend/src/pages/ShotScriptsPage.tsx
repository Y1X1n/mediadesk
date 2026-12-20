import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CitationSnapshotDto,
  PlaybookDetailDto,
  PlaybookProductDto,
  PlaybookRefDto,
  PlaybookScriptDto,
  PlaybookShotScriptDataDto,
  PlaybookTargetDto,
  ScriptStatus,
} from '../shared/types';
import { errorMessage, unwrap } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { ShotEditorTable } from '../features/scripts/ShotEditorTable';
import { CitationPicker } from '../features/scripts/CitationPicker';
import { ScriptCitationBar } from '../features/scripts/ScriptCitationBar';

const STATUS_LABELS: Record<ScriptStatus, string> = {
  draft: '草稿',
  ready: '已过校验 · 可拍',
  in_review: '待审片',
  approved: '审片通过',
  published: '已发布',
};

const SAVE_STATE_LABELS: Record<string, string> = {
  draft: '草稿区 · 未定稿',
  saved: '已保存定稿',
  archived_fail: '反例已隐藏',
};

export function ShotScriptsPage(): ReactNode {
  const toast = useToast();
  const { scriptSeed, setScriptSeed, setPage, setActiveProjectId, refreshProjects } = useApp();
  const [products, setProducts] = useState<PlaybookProductDto[]>([]);
  const [productId, setProductId] = useState('');
  const [productDetail, setProductDetail] = useState<PlaybookDetailDto | null>(null);
  const [refs, setRefs] = useState<PlaybookRefDto[]>([]);
  const [scripts, setScripts] = useState<PlaybookScriptDto[]>([]);
  const [target, setTarget] = useState<PlaybookTargetDto | null>(null);
  const [targetHint, setTargetHint] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlaybookShotScriptDataDto | null>(null);
  const [status, setStatus] = useState<ScriptStatus>('draft');
  const [busy, setBusy] = useState(false);
  const [citations, setCitations] = useState<CitationSnapshotDto[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draftNote, setDraftNote] = useState('');
  const [genStructure, setGenStructure] = useState('A_fast_proof');
  const [genHook, setGenHook] = useState('visual_contrast');

  // AI generator bar
  const [genOpen, setGenOpen] = useState(false);
  const [genIdeaId, setGenIdeaId] = useState('');
  const [genRefId, setGenRefId] = useState('');
  const [genLang, setGenLang] = useState<'zh' | 'en' | 'es'>('zh');
  const [genNote, setGenNote] = useState('');

  const selectScript = (item: PlaybookScriptDto | null): void => {
    setActiveId(item?.id ?? null);
    setDraft(item ? structuredClone(item.script) : null);
    setStatus(item?.status ?? 'draft');
    setCitations(item?.citations ? [...item.citations] : []);
    setDraftNote('');
  };

  const loadForProduct = useCallback(
    async (pid: string, preferScriptId?: string) => {
      if (!pid) {
        setScripts([]);
        setProductDetail(null);
        setRefs([]);
        selectScript(null);
        return;
      }
      try {
        const [scRes, detail, refRes] = await Promise.all([
          unwrap(window.mediadesk.playbook.listScripts({ productId: pid })),
          unwrap(window.mediadesk.playbook.get(pid)),
          unwrap(window.mediadesk.playbook.listReferences({ productId: pid })),
        ]);
        setScripts(scRes.items);
        setTarget(scRes.analysisTarget);
        setTargetHint(scRes.analysisHint);
        setProductDetail(detail);
        setRefs(refRes.items);
        const chosen =
          scRes.items.find((x) => x.id === preferScriptId) ??
          scRes.items.find((x) => x.id === activeId) ??
          scRes.items[0] ??
          null;
        selectScript(chosen);
      } catch (err) {
        toast.notify(errorMessage(err), 'error');
      }
    },
    [activeId, toast],
  );

  useEffect(() => {
    void unwrap(window.mediadesk.playbook.list()).then((list) => {
      setProducts(list);
      const pid = scriptSeed?.productId || list[0]?.id || '';
      setProductId(pid);
      const preferId = scriptSeed?.scriptId;
      if (scriptSeed?.referenceId) {
        setGenRefId(scriptSeed.referenceId);
        setGenOpen(true);
      }
      if (scriptSeed) setScriptSeed(null);
      if (pid) void loadForProduct(pid, preferId);
    });
  }, []);

  const activeScript = scripts.find((s) => s.id === activeId) ?? null;

  const createBlank = async (): Promise<void> => {
    if (!productId) return;
    setBusy(true);
    try {
      const created = await unwrap(
        window.mediadesk.playbook.saveScript(productId, {
          status: 'draft',
          script: {
            title: (productDetail?.product.name ?? '新') + ' · 分镜脚本',
            language: 'zh',
            targetPace: 240,
            variantType: 'original',
            audience: productDetail?.product.audienceNote ?? '',
            motive: '',
            sellingPoint: '',
            testVariable: '首轮母片测试',
            cta: '',
            complianceNote: '',
            shots: [
              {
                index: 1,
                stage: 'hook',
                durationSec: 3,
                visual: '首帧动作与视觉钩子',
                spoken: '三秒看清核心反差',
                subtitle: '',
                audio: '同期声',
                proofNote: '首帧视觉停滑',
                actionSec: 0.6,
                factKeys: [],
              },
              {
                index: 2,
                stage: 'proof',
                durationSec: 5,
                visual: '一镜实拍商品核心价值证明',
                spoken: '用可观察的实测动作证明核心卖点',
                subtitle: '',
                audio: '同期声',
                proofNote: '实测细节特写',
                actionSec: 1.0,
                factKeys: [],
              },
            ],
          },
        }),
      );
      await loadForProduct(productId, created.id);
      toast.notify(`已新建脚本 ${created.code}`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveCurrent = async (): Promise<void> => {
    if (!activeScript || !draft) return;
    setBusy(true);
    try {
      const updated = await unwrap(
        window.mediadesk.playbook.saveScript(activeScript.productId, {
          id: activeScript.id,
          status,
          refreshFactRev: true,
          citations: citations.map((c) => ({ kind: c.kind, id: c.id, title: c.title, content: c.content })),
          script: draft,
        }),
      );
      setScripts((list) => list.map((x) => (x.id === updated.id ? updated : x)));
      setDraft(structuredClone(updated.script));
      setCitations(updated.citations ? [...updated.citations] : []);
      toast.notify(
        updated.audit.passed
          ? '已保存并通过五道底线门禁（不限字数、允许自然问候）'
          : `已保存草稿，仍有 ${updated.audit.blockers?.length ?? updated.audit.issues.length} 项底线问题待修复`,
        updated.audit.passed ? 'success' : 'info',
      );
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveFinal = async (): Promise<void> => {
    if (!activeScript || !draft) return;
    setBusy(true);
    try {
      const latest = await unwrap(
        window.mediadesk.playbook.saveScript(activeScript.productId, {
          id: activeScript.id,
          status,
          refreshFactRev: true,
          citations: citations.map((c) => ({ kind: c.kind, id: c.id, title: c.title, content: c.content })),
          script: draft,
        }),
      );
      const res = await unwrap(window.mediadesk.playbook.saveFinalScript(latest.id));
      await loadForProduct(productId, res.script.id);
      toast.notify(`已保存定稿并导出到 ${res.exportPath}`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteCurrent = async (): Promise<void> => {
    if (!activeScript) return;
    setBusy(true);
    try {
      await unwrap(window.mediadesk.playbook.deleteScript(activeScript.id));
      await loadForProduct(productId);
      toast.notify(`已删除 ${activeScript.code}（移入 30 天回收站，可还原）`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const clearDrafts = async (): Promise<void> => {
    if (!productId) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.clearDraftScripts({ productId }));
      await loadForProduct(productId);
      toast.notify(`已清空 ${res.cleared} 条未保存草稿到回收站`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const archiveFailed = async (): Promise<void> => {
    if (!activeScript) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.archiveFailedScript(activeScript.id, {
        lesson: draftNote.trim() || undefined,
      }));
      await loadForProduct(productId, activeScript.id);
      toast.notify(`已隐藏为反例，并写入 ${res.corpusCreated ? '新的' : '已有'}避坑语料（下次写稿自动避坑）`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const runAIGenerate = async (): Promise<void> => {
    if (!productId) return;
    if (!target) {
      setPage('settings');
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(
        window.mediadesk.agent.runAutoScript(productId, {
          destination: target.proof,
          ideaId: genIdeaId || null,
          referenceId: genRefId || null,
          language: genLang,
          note: [genNote.trim(), draftNote.trim()].filter(Boolean).join('；'),
          structureType: genStructure,
          hookCategory: genHook,
          citations: citations.map((c) => ({ kind: c.kind, id: c.id, title: c.title, content: c.content })),
        }),
      );
      const created = res.script as PlaybookScriptDto;
      setGenOpen(false);
      await loadForProduct(productId, created.id);
      toast.notify(
        `AI 已生成完整分镜脚本 ${created.code}（自修 ${res.repairRounds} 轮，${created.audit.passed ? '五道底线通过' : '仍有底线项待修复'}）`,
        created.audit.passed ? 'success' : 'info',
      );
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const forkHooks = async (): Promise<void> => {
    if (!activeScript) return;
    if (!target) {
      setPage('settings');
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(
        window.mediadesk.playbook.aiForkHookVariants(activeScript.id, {
          destination: target.proof,
          count: 5,
          hookCategory: genHook,
        }),
      );
      await loadForProduct(productId, res.created[0]?.id ?? activeScript.id);
      toast.notify(`已锁死第 2 镜起后段，AI 裂变生成 ${res.created.length} 版 V1–V5 控制变量钩子变体`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const syncToProject = async (): Promise<void> => {
    if (!activeScript) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.syncScriptToProject(activeScript.id));
      setScripts((list) => list.map((x) => (x.id === res.script.id ? res.script : x)));
      await refreshProjects();
      setActiveProjectId(res.project.id);
      toast.notify(`已同步至项目「${res.project.title}」，可排练与导出开拍单`, 'success');
      setPage('studio');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-page" data-testid="page-scripts">
      <PageHeader
        title="分镜脚本与母片裂变台"
        subtitle="自由且有骨架：4 套结构骨架 + 6 类开头钩子可选；允许自然问候语、不限字数，仅 5 道底线门禁可拦截；起量母片一键锁后段裂变 V1–V5。"
        count={scripts.length}
        actions={
          <div className="pb-head-actions">
            <select
              className="pb-select-inline"
              aria-label="选择商品档案"
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                void loadForProduct(e.target.value);
              }}
            >
              {products.length === 0 && <option value="">请先建立商品档案</option>}
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Button size="sm" variant="secondary" disabled={!productId || busy} data-testid="script-new-blank" onClick={() => void createBlank()}>
              ＋ 新建分镜脚本
            </Button>
            <Button size="sm" variant="primary" disabled={!productId} data-testid="script-open-ai" onClick={() => setGenOpen((v) => !v)}>
              AI 生成完整脚本
            </Button>
          </div>
        }
      />

      {genOpen && (
        <div className="pb-ai-bar" style={{ marginBottom: 14 }} data-testid="script-ai-bar">
          {target ? (
            <>
              <div className="pb-ai-meta">
                AI 写稿接收方：<strong>{target.name} · {target.model}</strong>（自动携带当前商品事实档案 v{productDetail?.product.factRevision ?? 1}）
              </div>
              <div className="pb-form-grid" style={{ marginBottom: 10 }}>
                <label>
                  <span>基于矩阵创意（可选）</span>
                  <select value={genIdeaId} onChange={(e) => setGenIdeaId(e.target.value)}>
                    <option value="">不限定，按商品事实自由切入</option>
                    {(productDetail?.ideas ?? []).map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.code} · {it.idea.angle}（{it.verdict.priority}）
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>借鉴参考拆片（可选）</span>
                  <select value={genRefId} onChange={(e) => setGenRefId(e.target.value)}>
                    <option value="">不借鉴参考片</option>
                    {refs.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title} {r.breakdown ? '（已拆片）' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>目标口播语言</span>
                  <select value={genLang} onChange={(e) => setGenLang(e.target.value as 'zh' | 'en' | 'es')}>
                    <option value="zh">中文（240 字/分）</option>
                    <option value="en">英语（145 词/分）</option>
                    <option value="es">西班牙语（145 词/分）</option>
                  </select>
                </label>
                <label>
                  <span>视频结构骨架（可在 SOP 规则中心修改）</span>
                  <select data-testid="script-gen-structure" value={genStructure} onChange={(e) => setGenStructure(e.target.value)}>
                    <option value="A_fast_proof">A 结果前置实测型</option>
                    <option value="B_myth_trust">B 纠偏科普信任型</option>
                    <option value="C_multi_scene">C 多场景破圈种草型</option>
                    <option value="D_story_arc">D 痛点故事递进型</option>
                  </select>
                </label>
                <label>
                  <span>开头钩子公式（允许叠加问候语）</span>
                  <select data-testid="script-gen-hook" value={genHook} onChange={(e) => setGenHook(e.target.value)}>
                    <option value="visual_contrast">视觉反常识</option>
                    <option value="pain_callout">痛点直击</option>
                    <option value="wrong_way_fix">纠偏避坑</option>
                    <option value="extreme_test">极端实测</option>
                    <option value="comment_reply">热评质疑直击</option>
                    <option value="cross_shell">跨类目视觉借壳</option>
                  </select>
                </label>
                <label>
                  <span>补充要求（不限字数、不拦问候语）</span>
                  <input value={genNote} placeholder="如：保留自然问候语，强调气泵不含" onChange={(e) => setGenNote(e.target.value)} />
                </label>
              </div>
              <div className="pb-fact-actions">
                <Button variant="primary" size="sm" disabled={busy} onClick={() => void runAIGenerate()}>
                  {busy ? 'AI 生成中…' : '确认发送生成脚本'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setGenOpen(false)}>
                  取消
                </Button>
              </div>
            </>
          ) : (
            <div className="pb-ai-controls">
              <span>{targetHint || '请先配置在线模型。'}</span>
              <Button variant="primary" size="sm" onClick={() => setPage('settings')}>
                前往模型设置
              </Button>
            </div>
          )}
        </div>
      )}

      {!productId ? (
        <EmptyState
          icon="library"
          title="请先在「商品与矩阵」建立商品档案"
          description="分镜脚本绑定商品事实档案与矩阵创意，确保每镜卖点与不含配件提示都能回查。"
          action={
            <Button variant="primary" onClick={() => setPage('playbook')}>
              前往商品与矩阵
            </Button>
          }
        />
      ) : (
        <div className="sc-layout">
          <aside className="sc-rail">
            <div className="sc-rail-title">母片与变体族谱（{scripts.length}）</div>
            {scripts.length === 0 ? (
              <div className="pb-empty-val" style={{ padding: 12 }}>
                暂无脚本，点击右上角新建或 AI 生成。
              </div>
            ) : (
              scripts.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  data-testid={`script-item-${sc.code}`}
                  className={`sc-rail-item${sc.id === activeId ? ' is-on' : ''}${sc.parentScriptId ? ' is-variant' : ''}`}
                  onClick={() => selectScript(sc)}
                >
                  <div className="sc-rail-top">
                    <span className="pb-code tabular-nums">{sc.code}</span>
                    <span className={`pb-badge tone-${sc.audit.passed ? 'ok' : 'err'}`}>
                      {sc.audit.passed ? '底线通过' : `${sc.audit.blockers?.length ?? sc.audit.issues.length}项底线`}
                    </span>
                  </div>
                  <div className="sc-rail-name">{sc.title}</div>
                  <div className="sc-rail-meta tabular-nums">
                    {sc.audit.totalDurationSec}s · {STATUS_LABELS[sc.status]}
                    {sc.factsOutdated ? ' · 事实已变' : ''}
                  </div>
                  <div className="sc-rail-meta">
                    {SAVE_STATE_LABELS[sc.saveState] ?? sc.saveState}
                    {sc.citations?.length ? ` · 引用${sc.citations.length}` : ''}
                  </div>
                </button>
              ))
            )}
          </aside>

          <div className="sc-main">
            {!activeScript || !draft ? (
              <EmptyState
                icon="pen"
                title="选择或新建一条分镜脚本"
                description="保存后系统按字/词速自动核算每镜预计口播秒数与剩余画面视觉任务。"
              />
            ) : (
              <section className="pb-section">
                {activeScript.factsOutdated && (
                  <div className="pb-issue-box">
                    商品事实档案已更新至 v{activeScript.currentFactRev}（本稿写作于 v{activeScript.factRevAtWrite}），请核对规格与不含配件提示后保存更新。
                  </div>
                )}

                <div className="v21-chip-row" style={{ marginBottom: 10 }}>
                  <span className={`pb-badge tone-${activeScript.saveState === 'saved' ? 'ok' : activeScript.saveState === 'archived_fail' ? 'err' : 'warn'}`} data-testid="script-save-state">
                    {SAVE_STATE_LABELS[activeScript.saveState] ?? activeScript.saveState}
                  </span>
                  {activeScript.variantType === 'hook_variant' && <span className="pb-chip">V1–V5 变体 · 后段锁定母片</span>}
                  {activeScript.audit.blockers && activeScript.audit.blockers.length > 0 && (
                    <span className="pb-badge tone-err">底线拦截 {activeScript.audit.blockers.length} 项</span>
                  )}
                  <span className="v21-info-text">片长与参考朗读秒数仅为温和提示，绝不因字数或问候语阻断保存。</span>
                </div>

                <ScriptCitationBar
                  citations={citations}
                  onChange={setCitations}
                  onOpenPicker={() => setPickerOpen(true)}
                  draftNote={draftNote}
                  onDraftNoteChange={setDraftNote}
                />

                <div className="sc-head-row">
                  <input
                    className="sc-title-input"
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  />
                  <select
                    value={draft.language}
                    onChange={(e) => {
                      const lang = e.target.value as 'zh' | 'en' | 'es';
                      setDraft({ ...draft, language: lang, targetPace: lang === 'zh' ? 240 : 145 });
                    }}
                  >
                    <option value="zh">中文 (240字/分)</option>
                    <option value="en">英语 (145词/分)</option>
                    <option value="es">西班牙语 (145词/分)</option>
                  </select>
                  <select value={status} onChange={(e) => setStatus(e.target.value as ScriptStatus)}>
                    {(Object.keys(STATUS_LABELS) as ScriptStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pb-form-grid" style={{ marginBottom: 12 }}>
                  <label>
                    <span>目标人群与核心卖点</span>
                    <input
                      value={draft.sellingPoint}
                      placeholder="本条核心卖点"
                      onChange={(e) => setDraft({ ...draft, sellingPoint: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>控制变量测试目标</span>
                    <input
                      value={draft.testVariable}
                      placeholder="例：锁死后段，仅测前 3 秒松手视觉反差"
                      onChange={(e) => setDraft({ ...draft, testVariable: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>合规与不含配件提醒</span>
                    <input
                      value={draft.complianceNote}
                      placeholder="例：画面出现气泵必须加「不含气泵」花字"
                      onChange={(e) => setDraft({ ...draft, complianceNote: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>目标口播语速（字或词 / 分钟）</span>
                    <input
                      type="number"
                      min={60}
                      max={420}
                      value={draft.targetPace}
                      onChange={(e) => setDraft({ ...draft, targetPace: Number(e.target.value) || 240 })}
                    />
                  </label>
                </div>

                <div className="pb-head-actions" style={{ marginBottom: 14 }}>
                  <Button variant="secondary" size="sm" disabled={busy} data-testid="script-save-btn" onClick={() => void saveCurrent()}>
                    保存草稿并校验底线
                  </Button>
                  <Button variant="primary" size="sm" disabled={busy} data-testid="script-save-final-btn" onClick={() => void saveFinal()}>
                    保存定稿
                  </Button>
                  <Button variant="secondary" size="sm" disabled={busy || draft.shots.length < 2} data-testid="script-fork-hooks" onClick={() => void forkHooks()}>
                    母片锁后段 · AI 裂变 V1–V5
                  </Button>
                  <Button variant="secondary" size="sm" disabled={busy} data-testid="script-sync-project" onClick={() => void syncToProject()}>
                    同步至开拍 / 提词单 →
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} data-testid="script-clear-drafts-btn" onClick={() => void clearDrafts()}>
                    清空未保存草稿
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} data-testid="script-archive-failed-btn" onClick={() => void archiveFailed()}>
                    记为反例并隐藏
                  </Button>
                  <Button variant="danger" size="sm" disabled={busy} data-testid="script-delete-btn" onClick={() => void deleteCurrent()}>
                    删除
                  </Button>
                </div>

                {activeScript.audit.blockers && activeScript.audit.blockers.length > 0 && (
                  <div className="pb-issue-box" data-testid="script-blockers">
                    {activeScript.audit.blockers.map((b, idx) => (
                      <div key={`${b.code}-${idx}`}>• [{b.code}] {b.shotIndex ? `第 ${b.shotIndex} 镜：` : ''}{b.message}</div>
                    ))}
                  </div>
                )}
                {activeScript.audit.info && activeScript.audit.info.length > 0 && (
                  <div className="v21-info-text" style={{ marginBottom: 8 }} data-testid="script-info-reference">
                    {activeScript.audit.info.slice(0, 3).join('；')}
                  </div>
                )}

                <ShotEditorTable
                  shots={draft.shots}
                  audit={activeScript.audit}
                  language={draft.language}
                  onChange={(shots) => setDraft({ ...draft, shots })}
                />
              </section>
            )}
          </div>
        </div>
      )}
      {pickerOpen && (
        <CitationPicker
          open={pickerOpen}
          productId={productId}
          selected={citations}
          onChange={setCitations}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}
