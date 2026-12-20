import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { PlaybookRefDto, PlaybookTargetDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { platformLabel } from '../playbook/labels';
import { addToBasket } from '../scripts/citationBasketStore';

const SHELL_META: Record<string, { label: string; tone: 'ok' | 'warn' | 'err' | 'muted' }> = {
  shootable: { label: '外壳可拍', tone: 'ok' },
  adapt_hook: { label: '仅借前3秒钩子', tone: 'warn' },
  blocked: { label: '外壳不可拍', tone: 'err' },
  pending: { label: '待 AI 筛选', tone: 'muted' },
};

const TIER_LABEL: Record<string, string> = {
  own_mother: '① 自营起量母片',
  competitor: '② 同品类高表现参考片',
  cross_category: '③ 跨类目创意参考片',
};

const HOOK_LABEL: Record<string, string> = {
  visual_contrast: '视觉反常识',
  pain_callout: '痛点直击',
  wrong_way_fix: '纠偏避坑',
  extreme_test: '极端实测',
  comment_reply: '热评质疑直击',
  cross_shell: '跨类目视觉借壳',
};

const STRUCT_LABEL: Record<string, string> = {
  A_fast_proof: 'A 结果前置实测型',
  B_myth_trust: 'B 纠偏科普信任型',
  C_multi_scene: 'C 多场景破圈种草型',
  D_story_arc: 'D 痛点故事递进型',
  custom: '自定义结构',
};

const REPRO_LABEL: Record<string, string> = {
  desktop_easy: '桌面即可拍（高可复刻）',
  needs_props: '需要道具或场景',
  unshootable: '普通团队拍不了',
};

const CORPUS_LABEL: Record<string, string> = {
  hook: '开头钩子', structure: '视频结构', proof: '画面证明', pain_quote: '痛点原话', transition_cta: '转折收口', anti_pattern: '避坑反例',
};

interface Props {
  item: PlaybookRefDto;
  productId: string | null;
  target: PlaybookTargetDto | null;
  targetHint: string;
  onClose: () => void;
  onUpdated: (next: PlaybookRefDto) => void;
  onDeleted: (id: string) => void;
  onWriteScript: (ref: PlaybookRefDto) => void;
  onOpenSettings: () => void;
}

export function ReferenceBreakdownDialog({
  item,
  productId,
  target,
  targetHint,
  onClose,
  onUpdated,
  onDeleted,
  onWriteScript,
  onOpenSettings,
}: Props): ReactNode {
  const toast = useToast();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importedInfo, setImportedInfo] = useState('');

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
  }, []);

  const runBreakdown = async (): Promise<void> => {
    if (!target) {
      onOpenSettings();
      return;
    }
    setBusy(true);
    try {
      const next = await unwrap(
        window.mediadesk.playbook.aiBreakdownReference(item.id, {
          destination: target.proof,
          productId: productId ?? undefined,
        }),
      );
      onUpdated(next);
      toast.notify('AI 5 层骨相拆片完成', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const importCorpus = async (): Promise<void> => {
    setImporting(true);
    try {
      const res = await unwrap(window.mediadesk.corpus.importFromBreakdown(item.id, { productId: productId ?? undefined }));
      setImportedInfo(`新收入 ${res.created} 条，跳过重复 ${res.skipped} 条`);
      toast.notify(`已收入语料库：新增 ${res.created} 条，跳过重复 ${res.skipped} 条`, 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      await unwrap(window.mediadesk.playbook.deleteReference(item.id));
      toast.notify('已移入 30 天回收站', 'success');
      onDeleted(item.id);
      onClose();
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const sMeta = SHELL_META[item.shellStatus] ?? SHELL_META.pending;
  const bd = item.breakdown;
  const hook = bd?.hookAnatomy;
  const beats = bd?.structureBeats;
  const proof = bd?.proofEngine;
  const copyRet = bd?.copyAndRetention;
  const mapping = bd?.migration?.segmentMapping ?? [];
  const redlines = bd?.migration?.factRedlines ?? bd?.migration?.factWarnings ?? [];
  const corpusCards = bd?.suggestedCorpus ?? [];
  const pains = copyRet?.commentPainPoints?.length ? copyRet.commentPainPoints : bd?.commentPainPoints ?? [];

  return (
    <dialog
      ref={dialogRef}
      className="pb-dialog"
      data-testid="sourcing-breakdown-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="pb-dialog-head">
        <div>
          <h3>{item.title}</h3>
          <div className="pb-dialog-badges">
            <span className="pb-chip">{TIER_LABEL[item.tier] ?? item.tier}</span>
            <span className="pb-chip">{platformLabel(item.platform)}</span>
            {item.author && <span className="pb-chip">@{item.author}</span>}
            <span className={`pb-badge tone-${sMeta.tone}`}>{sMeta.label}</span>
            {item.matchScore > 0 && <span className="pb-rev tabular-nums">匹配 {item.matchScore}</span>}
          </div>
        </div>
        <button type="button" className="pb-close-btn" aria-label="关闭" onClick={onClose}>✕</button>
      </div>

      <div className="pb-dialog-body">
        <div className="pb-overview-grid">
          <div className="pb-kpi">
            <span>播放 / 点赞</span>
            <strong className="tabular-nums">
              {(item.metrics.views ?? item.metrics.impressions)?.toLocaleString() ?? '—'}
              {item.metrics.likes != null ? ` / ${item.metrics.likes.toLocaleString()}` : ''}
            </strong>
            <small>纯内容表现 · 只看留存与互动</small>
          </div>
          <div className="pb-kpi">
            <span>3 秒留存 / 完播</span>
            <strong className="tabular-nums">
              {item.metrics.hold3sRate != null ? `${item.metrics.hold3sRate}%` : '—'}
              {item.metrics.completionRate != null ? ` / ${item.metrics.completionRate}%` : ''}
            </strong>
            <small>{item.localMediaPath ? '已附本地视频（支持多模态直传）' : '逐字稿 / 热评文本拆解'}</small>
          </div>
          <div className="pb-kpi">
            <span>实拍可复刻性</span>
            <strong>{REPRO_LABEL[proof?.reproducibility ?? ''] ?? '待 AI 拆片评估'}</strong>
            <small>{proof?.proofType || bd?.format || '按 5 层骨相与逐段迁移映射拆解'}</small>
          </div>
        </div>

        <div className="pb-ai-bar">
          {target ? (
            <div className="pb-ai-controls">
              <span className="pb-ai-meta" style={{ marginBottom: 0 }}>
                AI 拆片接收方：<strong>{target.name} · {target.model}</strong>
                {item.localMediaPath ? '（附带本地视频多模态拆片）' : '（发送逐字稿与热评）'}
              </span>
              <Button variant="primary" size="sm" disabled={busy} data-testid="run-ai-breakdown" onClick={() => void runBreakdown()}>
                {busy ? 'AI 拆片中…' : bd ? '重新让 AI 做 5 层拆片' : '确认发送 · AI 5 层拆片'}
              </Button>
            </div>
          ) : (
            <div className="pb-ai-controls">
              <span>{targetHint || '请先配置在线模型（支持多模态视频理解更佳）。'}</span>
              <Button variant="primary" size="sm" onClick={onOpenSettings}>前往模型设置</Button>
            </div>
          )}
        </div>

        {bd ? (
          <div className="sr-bd-wrap" data-testid="breakdown-result">
            <div className="sr-bd-summary">
              <strong>AI 拆片结论：</strong>
              {bd.summary || '（模型未填写一句话摘要）'}
              <div className="pb-card-chips" style={{ marginTop: 8 }}>
                <span className="pb-chip">内容角度：{bd.angle || '—'}</span>
                <span className="pb-chip">表现形式：{bd.format || '—'}</span>
                <span className="pb-chip">借壳层级：{bd.migration.borrowLayer || 'structure'}</span>
              </div>
              {bd.shellReason && <p className="pb-hint">{bd.shellReason}</p>}
            </div>

            <div className="v21-layer" data-testid="breakdown-layer-hook">
              <h4>第 1 层 · 开头钩子解剖</h4>
              <div className="v21-kv-grid">
                <div className="v21-kv"><span>钩子类别</span>{HOOK_LABEL[hook?.hookCategory ?? ''] ?? hook?.hookCategory ?? '—'}</div>
                <div className="v21-kv"><span>第一帧景别+主体+动作</span>{hook?.firstFrameVisual || bd.hookSix.firstFrame || '—'}</div>
                <div className="v21-kv"><span>开场口播</span>{hook?.openingCopy || '—'}</div>
                <div className="v21-kv"><span>屏幕花字</span>{hook?.overlayText || '—'}</div>
                <div className="v21-kv"><span>为什么停滑</span>{hook?.stopScrollWhy || bd.hookSix.whyStay || '—'}</div>
                <div className="v21-kv"><span>兑现时间</span>{hook?.payoffTimeSec ? `${hook.payoffTimeSec}s` : '—'}</div>
              </div>
              {bd.hookSix.forWho && (
                <div className="v21-info-text" style={{ marginTop: 8 }}>
                  旧版钩子 6 问：拍给谁 {bd.hookSix.forWho} · 想知道 {bd.hookSix.curiosity || '—'} · 兑现 {bd.hookSix.payoff || '—'} · 价值 {bd.hookSix.valueLink || '—'}
                </div>
              )}
            </div>

            <div className="v21-layer" data-testid="breakdown-layer-structure">
              <h4>第 2 层 · 视频结构节拍（{STRUCT_LABEL[beats?.structureType ?? ''] ?? beats?.structureType ?? '—'}）</h4>
              <div className="v21-chip-row" style={{ marginBottom: 8 }}>
                <span className="pb-chip">总时长 {beats?.totalSec ?? 0}s</span>
                <span className="pb-chip">平均镜长 {beats?.avgShotSec ?? 0}s</span>
                <span className="pb-chip">节拍 {beats?.beats?.length ?? 0} 段</span>
              </div>
              {(beats?.beats?.length ?? 0) > 0 ? (
                <div className="pb-table-wrap">
                  <table className="v21-map-table">
                    <thead>
                      <tr><th>时段</th><th>阶段</th><th>镜头数</th><th>画面动作</th><th>口播任务</th></tr>
                    </thead>
                    <tbody>
                      {beats!.beats.map((b, idx) => (
                        <tr key={`${b.stage}-${idx}`}>
                          <td className="tabular-nums">{b.timeHint || '—'}</td>
                          <td><span className="pb-chip">{b.stage}</span></td>
                          <td className="tabular-nums">{b.shotCount || 1}</td>
                          <td>{b.visualMove}</td>
                          <td>{b.copyFunction}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (bd.progression?.length ?? 0) > 0 ? (
                <div className="pb-table-wrap">
                  <table className="v21-map-table">
                    <thead>
                      <tr><th>时段</th><th>阶段</th><th>画面动作</th><th>口播推进</th><th>价值证明</th></tr>
                    </thead>
                    <tbody>
                      {bd.progression.map((step, idx) => (
                        <tr key={idx}>
                          <td className="tabular-nums">{step.timeHint}</td>
                          <td><span className="pb-chip">{step.stage}</span></td>
                          <td>{step.visualMove}</td>
                          <td>{step.copyMove}</td>
                          <td>{step.proofMove}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="v21-info-text">模型未返回结构节拍。</div>
              )}
            </div>

            <div className="v21-layer" data-testid="breakdown-layer-proof">
              <h4>第 3 层 · 画面证明引擎</h4>
              <div className="v21-kv-grid">
                <div className="v21-kv"><span>证明类型</span>{proof?.proofType || '—'}</div>
                <div className="v21-kv"><span>关键证明动作</span>{proof?.keyProofAction || '—'}</div>
                <div className="v21-kv"><span>可复刻性</span>{REPRO_LABEL[proof?.reproducibility ?? ''] ?? proof?.reproducibility ?? '—'}</div>
              </div>
            </div>

            <div className="v21-layer" data-testid="breakdown-layer-retention">
              <h4>第 4 层 · 口播文案与留存转折</h4>
              <div className="v21-chip-row" style={{ marginBottom: 8 }}>
                {(copyRet?.toneFeatures ?? []).map((t) => <span key={t} className="pb-chip">人话：{t}</span>)}
              </div>
              {(copyRet?.retentionHooks?.length ?? 0) > 0 && (
                <div className="v21-queue-sub"><strong>中段防划走转折：</strong>{copyRet!.retentionHooks.join('；')}</div>
              )}
              {pains.length > 0 && (
                <div className="v21-queue-sub" style={{ marginTop: 6 }}><strong>评论真实追问：</strong>{pains.join('；')}</div>
              )}
              {!copyRet?.toneFeatures?.length && !copyRet?.retentionHooks?.length && pains.length === 0 && (
                <div className="v21-info-text">模型未返回口播与留存特征。</div>
              )}
            </div>

            <div className="v21-layer" data-testid="breakdown-layer-migration">
              <h4>第 5 层 · 原片 → 我方商品逐段迁移映射表</h4>
              <div className="v21-queue-sub" style={{ marginBottom: 8 }}>{bd.migration.adaptationNotes || '（无迁移说明）'}</div>
              {mapping.length > 0 ? (
                <div className="pb-table-wrap">
                  <table className="v21-map-table" data-testid="breakdown-segment-mapping">
                    <thead>
                      <tr><th>原片动作</th><th>我方画面</th><th>我方事实键</th><th>我方口播意图</th></tr>
                    </thead>
                    <tbody>
                      {mapping.map((seg, idx) => (
                        <tr key={idx}>
                          <td>{seg.origMove}</td>
                          <td>{seg.ourVisual}</td>
                          <td>
                            <div className="v21-chip-row">
                              {(seg.ourFactKeys ?? []).map((k) => <span key={k} className="pb-chip">{k}</span>)}
                            </div>
                          </td>
                          <td>{seg.ourCopyIntent}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="v21-info-text">暂无逐段迁移映射；旧版拆片仅给出整体平移说明。</div>
              )}
              {redlines.length > 0 && (
                <div className="pb-issue-box" style={{ marginTop: 8 }}>
                  {redlines.map((w) => <div key={w}>• 事实红线：{w}</div>)}
                </div>
              )}
            </div>

            <div className="v21-layer" data-testid="breakdown-corpus-section">
              <div className="v21-queue-top">
                <h4 style={{ margin: 0 }}>拆片自动提炼的语料卡（{corpusCards.length} 条）</h4>
                <Button variant="primary" size="sm" disabled={importing || corpusCards.length === 0} data-testid="breakdown-import-corpus" onClick={() => void importCorpus()}>
                  {importing ? '收入中…' : '将提炼出的语料收入语料库'}
                </Button>
              </div>
              {importedInfo && <div className="pb-hint" data-testid="breakdown-import-info">{importedInfo}</div>}
              {corpusCards.length === 0 ? (
                <div className="v21-info-text">该拆片卡没有 suggestedCorpus 字段（旧版拆片）。</div>
              ) : (
                <div className="v21-queue-list" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
                  {corpusCards.map((c, idx) => (
                    <div key={idx} className="v21-queue-item">
                      <div className="v21-queue-top">
                        <strong>{c.title || CORPUS_LABEL[c.category] || c.category}</strong>
                        <span className="pb-chip">{CORPUS_LABEL[c.category] ?? c.category}</span>
                      </div>
                      <div className="v21-queue-sub">{c.content}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="pb-empty-val" style={{ padding: '10px 0' }}>
            尚未拆片。点击上方「AI 拆片」由在线多模态/文本大模型输出 5 层骨相 + 逐段迁移映射 + 候选语料卡，不进行任何本地启发式硬拆。
          </div>
        )}

        {item.transcript && (
          <>
            <h4 className="pb-sub-title">原始口播 / 文案</h4>
            <pre className="sr-raw-box">{item.transcript}</pre>
          </>
        )}
        {item.commentsText && (
          <>
            <h4 className="pb-sub-title">热评样本</h4>
            <pre className="sr-raw-box">{item.commentsText}</pre>
          </>
        )}
      </div>

      <div className="pb-dialog-foot">
        <Button variant="danger" size="sm" disabled={busy} onClick={() => void remove()}>删除参考片</Button>
        <div className="pb-dialog-foot-right">
          <Button
            variant="secondary"
            size="sm"
            data-testid="breakdown-add-basket"
            onClick={() => {
              addToBasket({
                kind: 'breakdown', id: item.id, title: item.title,
                content: bd ? [bd.summary, hook?.openingCopy, proof?.keyProofAction].filter(Boolean).join(' · ') : item.transcript.slice(0, 160),
                meta: { referenceId: item.id, tier: item.tier, structureType: beats?.structureType },
              });
              toast.notify('已加入引用篮', 'success');
            }}
          >
            ＋ 加入引用篮
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            data-testid="sourcing-to-script"
            onClick={() => {
              onWriteScript(item);
              onClose();
            }}
          >
            带此拆片写分镜脚本 →
          </Button>
        </div>
      </div>
    </dialog>
  );
}
