import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type {
  IdeaState,
  PlaybookDetailDto,
  PlaybookIdeaDataDto,
  PlaybookIdeaDto,
  PlaybookScoresDto,
} from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import {
  EMPTY_IDEA,
  EMPTY_SCORES,
  FORMAT_PRESETS,
  HOOK_PRESETS,
  IDEA_STATE_LABELS,
  PRIORITY_META,
} from './labels';

interface Props {
  detail: PlaybookDetailDto;
  editing: PlaybookIdeaDto | null;
  isNew: boolean;
  onClose: () => void;
  onUpdated: (next: PlaybookDetailDto) => void;
  onPromoted: (projectId: string, next: PlaybookDetailDto) => void;
}

const SCORE_DIMS: ReadonlyArray<{ key: keyof PlaybookScoresDto; label: string }> = [
  { key: 'audience', label: '人群与需求匹配' },
  { key: 'hook', label: '钩子注意力逻辑' },
  { key: 'proof', label: '价值证明强度' },
  { key: 'purchase', label: '购买相关性' },
  { key: 'feasibility', label: '实际拍摄可行性' },
];

export function IdeaDetailDialog({
  detail,
  editing,
  isNew,
  onClose,
  onUpdated,
  onPromoted,
}: Props): ReactNode {
  const toast = useToast();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [idea, setIdea] = useState<PlaybookIdeaDataDto>(() => (editing ? { ...editing.idea } : { ...EMPTY_IDEA }));
  const [scores, setScores] = useState<PlaybookScoresDto>(() =>
    editing ? { ...editing.scores } : { ...EMPTY_SCORES },
  );
  const [conflict, setConflict] = useState(editing?.factConflict ?? false);
  const [state, setState] = useState<IdeaState>(editing?.state ?? 'active');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
  }, []);

  const setField = <K extends keyof PlaybookIdeaDataDto>(key: K, val: PlaybookIdeaDataDto[K]): void => {
    setIdea((cur) => ({ ...cur, [key]: val }));
  };

  const toggleFactKey = (key: string): void => {
    setIdea((cur) => {
      const has = cur.factKeys.includes(key);
      return { ...cur, factKeys: has ? cur.factKeys.filter((k) => k !== key) : [...cur.factKeys, key] };
    });
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      const next = await unwrap(
        window.mediadesk.playbook.saveIdea(detail.product.id, {
          id: isNew ? undefined : editing?.id,
          idea,
          scores,
          factConflict: conflict,
          state,
          markReviewed: true,
        }),
      );
      onUpdated(next);
      toast.notify(isNew ? '创意已加入矩阵' : '创意已更新并标记复核', 'success');
      onClose();
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const promote = async (): Promise<void> => {
    if (!editing) return;
    setBusy(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.promoteIdea(detail.product.id, editing.id));
      toast.notify(`已立项：${res.project.title}`, 'success');
      onPromoted(res.project.id, res.detail);
      onClose();
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!editing) return;
    setBusy(true);
    try {
      const next = await unwrap(window.mediadesk.playbook.deleteIdea(detail.product.id, editing.id));
      onUpdated(next);
      toast.notify('已删除创意', 'success');
      onClose();
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const verdictMeta = editing ? PRIORITY_META[editing.verdict.priority] : null;

  return (
    <dialog
      ref={dialogRef}
      className="pb-dialog"
      data-testid="playbook-idea-dialog"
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
          <h3>{isNew ? '新建矩阵创意' : `${editing?.code ?? ''} · ${idea.angle || '创意详情'}`}</h3>
          {editing && verdictMeta && (
            <div className="pb-dialog-badges">
              <span className={`pb-badge tone-${verdictMeta.tone}`}>
                {verdictMeta.label}
                {editing.verdict.total !== null ? ` · ${editing.verdict.total}/10` : ''}
              </span>
              {editing.affectedBy.length > 0 && (
                <span className="pb-badge tone-warn">
                  事实已变至 v{detail.product.factRevision}，保存后确认复核
                </span>
              )}
            </div>
          )}
        </div>
        <button type="button" className="pb-close-btn" aria-label="关闭" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="pb-dialog-body">
        {editing && editing.verdict.issues.length > 0 && (
          <div className="pb-issue-box">
            {editing.verdict.issues.map((msg) => (
              <div key={msg}>• {msg}</div>
            ))}
          </div>
        )}

        <div className="pb-form-grid">
          <label>
            <span>目标人群（可拍摄人物）</span>
            <input value={idea.audience} onChange={(e) => setField('audience', e.target.value)} />
          </label>
          <label>
            <span>具体使用场景</span>
            <input value={idea.scene} onChange={(e) => setField('scene', e.target.value)} />
          </label>
          <label>
            <span>显性 / 隐性需求</span>
            <input value={idea.need} onChange={(e) => setField('need', e.target.value)} />
          </label>
          <label>
            <span>核心购买动机</span>
            <input value={idea.motive} onChange={(e) => setField('motive', e.target.value)} />
          </label>
          <label>
            <span>核心卖点</span>
            <input value={idea.sellingPoint} onChange={(e) => setField('sellingPoint', e.target.value)} />
          </label>
          <label>
            <span>内容切入角度（说什么理由）</span>
            <input value={idea.angle} onChange={(e) => setField('angle', e.target.value)} />
          </label>
          <label>
            <span>钩子机制</span>
            <input
              list="pb-hook-presets"
              value={idea.hookType}
              onChange={(e) => setField('hookType', e.target.value)}
            />
            <datalist id="pb-hook-presets">
              {HOOK_PRESETS.map((h) => (
                <option key={h} value={h} />
              ))}
            </datalist>
          </label>
          <label>
            <span>视频表现形式（怎么拍）</span>
            <input
              list="pb-format-presets"
              value={idea.format}
              onChange={(e) => setField('format', e.target.value)}
            />
            <datalist id="pb-format-presets">
              {FORMAT_PRESETS.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </label>
        </div>

        <h4 className="pb-sub-title">钩子 6 问与价值证明</h4>
        <div className="pb-form-grid">
          <label>
            <span>第一镜亲眼看到什么</span>
            <input value={idea.firstFrame} onChange={(e) => setField('firstFrame', e.target.value)} />
          </label>
          <label>
            <span>为什么停止滑动</span>
            <input value={idea.stayReason} onChange={(e) => setField('stayReason', e.target.value)} />
          </label>
          <label>
            <span>停下后想知道什么</span>
            <input value={idea.curiosity} onChange={(e) => setField('curiosity', e.target.value)} />
          </label>
          <label>
            <span>下一镜如何承接兑现</span>
            <input value={idea.payoff} onChange={(e) => setField('payoff', e.target.value)} />
          </label>
          <label>
            <span>视觉价值证明方式</span>
            <input value={idea.proof} onChange={(e) => setField('proof', e.target.value)} />
          </label>
          <label>
            <span>行动 / 购买引导（CTA）</span>
            <input value={idea.cta} onChange={(e) => setField('cta', e.target.value)} />
          </label>
          <label>
            <span>测试目标（控制变量维度）</span>
            <input value={idea.testGoal} onChange={(e) => setField('testGoal', e.target.value)} />
          </label>
          <label>
            <span>拍摄难度与事实风险提示</span>
            <input value={idea.risk} onChange={(e) => setField('risk', e.target.value)} />
          </label>
        </div>

        <h4 className="pb-sub-title">关联商品事实（防编造回查）</h4>
        <div className="pb-pill-wrap">
          {detail.facts
            .filter((f) => f.value)
            .map((f) => {
              const active = idea.factKeys.includes(f.field);
              return (
                <button
                  key={f.field}
                  type="button"
                  className={`pb-pill${active ? ' is-on' : ''}`}
                  onClick={() => toggleFactKey(f.field)}
                >
                  {f.label}
                </button>
              );
            })}
          {detail.facts.filter((f) => f.value).length === 0 && (
            <span className="pb-empty-val">请先在「商品事实档案」录入至少一条有值的事实。</span>
          )}
        </div>

        <h4 className="pb-sub-title">5 维内部筛选门禁（每项 0–2 分，8–10 分 P1）</h4>
        <div className="pb-score-grid">
          {SCORE_DIMS.map((dim) => (
            <div key={dim.key} className="pb-score-item">
              <span>{dim.label}</span>
              <div className="pb-score-btns">
                {[0, 1, 2].map((val) => (
                  <button
                    key={val}
                    type="button"
                    className={`pb-score-btn${scores[dim.key] === val ? ' is-on' : ''}`}
                    onClick={() => setScores((cur) => ({ ...cur, [dim.key]: val }))}
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="pb-gate-row">
          <label className="pb-check">
            <input type="checkbox" checked={conflict} onChange={(e) => setConflict(e.target.checked)} />
            <span>存在商品事实或合规冲突（一票否决）</span>
          </label>
          <select value={state} onChange={(e) => setState(e.target.value as IdeaState)}>
            {(['active', 'promoted', 'paused', 'retired'] as IdeaState[]).map((st) => (
              <option key={st} value={st}>
                状态：{IDEA_STATE_LABELS[st]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="pb-dialog-foot">
        {!isNew && editing && (
          <Button variant="danger" size="sm" disabled={busy} onClick={() => void remove()}>
            删除
          </Button>
        )}
        <div className="pb-dialog-foot-right">
          {!isNew && editing && !editing.projectId && !conflict && (
            <Button variant="secondary" disabled={busy} data-testid="playbook-promote-btn" onClick={() => void promote()}>
              立项进编导台 →
            </Button>
          )}
          <Button variant="primary" disabled={busy} data-testid="playbook-idea-save" onClick={() => void save()}>
            {busy ? '保存中…' : '保存并确认复核'}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
