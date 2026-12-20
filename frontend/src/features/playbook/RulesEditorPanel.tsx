import type { ReactNode } from 'react';
import { useCallback, useEffect, useState } from 'react';
import type {
  PlaybookDetailDto,
  PlaybookRulesDto,
  PlaybookTargetDto,
} from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { FactExtractDialog } from './FactExtractDialog';

interface Props {
  productId: string;
  detail: PlaybookDetailDto;
  onExtracted: (detail: PlaybookDetailDto) => void;
  onOpenSettings: () => void;
}

const EMPTY_RULES: PlaybookRulesDto = {
  version: 1,
  structures: [],
  hookTemplates: [],
  allowedFormats: [],
  blockedFormats: [],
  hypeWords: [],
  complianceEnabled: true,
  allowGreetings: true,
  unlimitedLength: true,
  peerWeights: { hook: 30, structure: 25, copy: 25, shootable: 20 },
  motherThresholds: { medianMultiple: 3, topPercent: 15, windowDays: 30 },
};

export function RulesEditorPanel({ productId, detail, onExtracted, onOpenSettings }: Props): ReactNode {
  const toast = useToast();
  const [rules, setRules] = useState<PlaybookRulesDto>(EMPTY_RULES);
  const [hypeText, setHypeText] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      const res = await unwrap(window.mediadesk.playbook.getRules(productId));
      setRules(res.rules);
      setHypeText(res.rules.hypeWords.join('\n'));
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [productId, toast]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const updateStructure = (idx: number, patch: Partial<PlaybookRulesDto['structures'][number]>): void => {
    setRules((cur) => ({
      ...cur,
      structures: cur.structures.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  const updateHook = (idx: number, patch: Partial<PlaybookRulesDto['hookTemplates'][number]>): void => {
    setRules((cur) => ({
      ...cur,
      hookTemplates: cur.hookTemplates.map((h, i) => (i === idx ? { ...h, ...patch } : h)),
    }));
  };

  const save = async (): Promise<void> => {
    const weightSum =
      Number(rules.peerWeights.hook) +
      Number(rules.peerWeights.structure) +
      Number(rules.peerWeights.copy) +
      Number(rules.peerWeights.shootable);
    if (weightSum !== 100) {
      toast.notify('同品类 4 维评分权重之和必须等于 100', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload: PlaybookRulesDto = {
        ...rules,
        allowGreetings: true,
        unlimitedLength: true,
        hypeWords: hypeText
          .split('\n')
          .map((w) => w.trim())
          .filter(Boolean),
      };
      const res = await unwrap(window.mediadesk.playbook.updateRules(productId, { rules: payload }));
      setRules(res.rules);
      setHypeText(res.rules.hypeWords.join('\n'));
      toast.notify('SOP 规则已保存，将注入后续 AI 写稿与拆片提示', 'success');
    } catch (err) {
      toast.notify(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="pb-empty-val" style={{ padding: 24 }}>正在读取 SOP 规则中心…</div>;
  }

  return (
    <section className="v21-rules-grid" data-testid="rules-panel">
      <div className="pb-section v21-rules-policy">
        <div>
          <h3 className="pb-sub-title" style={{ marginTop: 0 }}>写稿底线政策（只读硬约束）</h3>
          <div className="v21-chip-row">
            <span className="pb-badge tone-ok">允许自然口播问候语：哈喽大家好 / 姐妹们 / 家人们 / 今天给大家分享</span>
            <span className="pb-badge tone-ok">不限字数：口播秒数仅作温和参考，永不拦截</span>
            <span className="pb-badge tone-warn">仅 5 道底线门禁可阻断：空镜头 / 夸大词 / 事实冲突 / 不含配件漏标 / 变体后段漂移</span>
          </div>
        </div>
        <div className="pb-head-actions">
          <Button variant="secondary" size="sm" data-testid="rules-open-extract" onClick={() => setExtractOpen(true)}>
            丢资料一键建商品事实
          </Button>
          <Button variant="primary" size="sm" disabled={busy} data-testid="rules-save-btn" onClick={() => void save()}>
            {busy ? '保存中…' : '保存 SOP 规则'}
          </Button>
        </div>
      </div>

      <div className="pb-section">
        <h3 className="pb-sub-title" style={{ marginTop: 0 }}>4 套内置视频结构骨架（可改节拍 / 新增）</h3>
        <div className="v21-structure-list">
          {rules.structures.map((st, idx) => (
            <div key={`${st.type}-${idx}`} className="v21-edit-card" data-testid={`rules-structure-${st.type}`}>
              <div className="v21-inline-fields">
                <label className="v21-field">
                  <span>类型标识</span>
                  <input value={st.type} onChange={(e) => updateStructure(idx, { type: e.target.value })} />
                </label>
                <label className="v21-field" style={{ flex: 2 }}>
                  <span>结构名称</span>
                  <input value={st.name} onChange={(e) => updateStructure(idx, { name: e.target.value })} />
                </label>
                <button
                  type="button"
                  className="pb-link-btn"
                  onClick={() => setRules((cur) => ({ ...cur, structures: cur.structures.filter((_, i) => i !== idx) }))}
                >
                  删除
                </button>
              </div>
              <label className="v21-field">
                <span>一句话说明</span>
                <input value={st.summary} onChange={(e) => updateStructure(idx, { summary: e.target.value })} />
              </label>
              <label className="v21-field">
                <span>节拍（每行一段）</span>
                <textarea
                  rows={Math.min(6, Math.max(3, st.beats.length))}
                  value={st.beats.join('\n')}
                  onChange={(e) => updateStructure(idx, { beats: e.target.value.split('\n').map((b) => b.trim()).filter(Boolean) })}
                />
              </label>
            </div>
          ))}
        </div>
        <Button
          variant="secondary"
          size="sm"
          data-testid="rules-add-structure"
          onClick={() =>
            setRules((cur) => ({
              ...cur,
              structures: [
                ...cur.structures,
                { type: 'custom', name: '自定义结构', summary: '填写适用场景', beats: ['开场钩子', '价值证明', '轻收口'] },
              ],
            }))
          }
        >
          ＋ 新增结构骨架
        </Button>
      </div>

      <div className="pb-section">
        <h3 className="pb-sub-title" style={{ marginTop: 0 }}>6 类开头钩子公式模板</h3>
        <div className="v21-hook-grid">
          {rules.hookTemplates.map((hk, idx) => (
            <div key={`${hk.category}-${idx}`} className="v21-edit-card">
              <div className="v21-inline-fields">
                <label className="v21-field">
                  <span>分类标识</span>
                  <input value={hk.category} onChange={(e) => updateHook(idx, { category: e.target.value })} />
                </label>
                <label className="v21-field" style={{ flex: 2 }}>
                  <span>钩子名称</span>
                  <input value={hk.name} onChange={(e) => updateHook(idx, { name: e.target.value })} />
                </label>
              </div>
              <label className="v21-field">
                <span>公式说明（允许叠加自然问候语）</span>
                <textarea rows={2} value={hk.formula} onChange={(e) => updateHook(idx, { formula: e.target.value })} />
              </label>
            </div>
          ))}
        </div>
      </div>

      <div className="pb-section v21-rules-two-col">
        <div>
          <h3 className="pb-sub-title" style={{ marginTop: 0 }}>夸大违规承诺词（仅防夸大，不含问候语）</h3>
          <label className="v21-check">
            <input
              type="checkbox"
              checked={rules.complianceEnabled}
              onChange={(e) => setRules((cur) => ({ ...cur, complianceEnabled: e.target.checked }))}
              data-testid="rules-compliance-enabled"
            />
            <span>启用夸大违规词底线门禁（禁用后不检查夸大词）</span>
          </label>
          <label className="v21-field">
            <span>每行一个词（默认：全网最 / 全网第一 / 百分百 / 必火 / 稳赚 / 绝不失败）</span>
            <textarea
              rows={7}
              value={hypeText}
              onChange={(e) => setHypeText(e.target.value)}
              data-testid="rules-hype-words"
            />
          </label>
          <div className="v21-chip-row" data-testid="rules-greeting-chips">
            {['哈喽大家好', '姐妹们', '家人们', '今天给大家分享'].map((g) => (
              <span key={g} className="pb-chip">允许问候：{g}</span>
            ))}
          </div>
        </div>
        <div>
          <h3 className="pb-sub-title" style={{ marginTop: 0 }}>外壳黑白名单与母片阈值</h3>
          <label className="v21-field">
            <span>可拍外壳白名单（逗号分隔）</span>
            <textarea
              rows={3}
              value={rules.allowedFormats.join('、')}
              onChange={(e) => setRules((cur) => ({ ...cur, allowedFormats: e.target.value.split(/[、,，\n]/).map((s) => s.trim()).filter(Boolean) }))}
            />
          </label>
          <label className="v21-field">
            <span>不可拍外壳黑名单（逗号分隔）</span>
            <textarea
              rows={3}
              value={rules.blockedFormats.join('、')}
              onChange={(e) => setRules((cur) => ({ ...cur, blockedFormats: e.target.value.split(/[、,，\n]/).map((s) => s.trim()).filter(Boolean) }))}
            />
          </label>
          <div className="v21-inline-fields">
            <label className="v21-field">
              <span>同品类钩子（分）</span>
              <input
                type="number"
                value={rules.peerWeights.hook}
                onChange={(e) => setRules((cur) => ({ ...cur, peerWeights: { ...cur.peerWeights, hook: Number(e.target.value) || 0 } }))}
              />
            </label>
            <label className="v21-field">
              <span>结构清晰（分）</span>
              <input
                type="number"
                value={rules.peerWeights.structure}
                onChange={(e) => setRules((cur) => ({ ...cur, peerWeights: { ...cur.peerWeights, structure: Number(e.target.value) || 0 } }))}
              />
            </label>
            <label className="v21-field">
              <span>文案卖点（分）</span>
              <input
                type="number"
                value={rules.peerWeights.copy}
                onChange={(e) => setRules((cur) => ({ ...cur, peerWeights: { ...cur.peerWeights, copy: Number(e.target.value) || 0 } }))}
              />
            </label>
            <label className="v21-field">
              <span>实拍可复刻（分）</span>
              <input
                type="number"
                value={rules.peerWeights.shootable}
                onChange={(e) => setRules((cur) => ({ ...cur, peerWeights: { ...cur.peerWeights, shootable: Number(e.target.value) || 0 } }))}
              />
            </label>
          </div>
          <div className="v21-inline-fields">
            <label className="v21-field">
              <span>母片中位数倍数</span>
              <input
                type="number"
                step="0.5"
                value={rules.motherThresholds.medianMultiple}
                onChange={(e) => setRules((cur) => ({ ...cur, motherThresholds: { ...cur.motherThresholds, medianMultiple: Number(e.target.value) || 3 } }))}
              />
            </label>
            <label className="v21-field">
              <span>母片 Top 百分比</span>
              <input
                type="number"
                value={rules.motherThresholds.topPercent}
                onChange={(e) => setRules((cur) => ({ ...cur, motherThresholds: { ...cur.motherThresholds, topPercent: Number(e.target.value) || 15 } }))}
              />
            </label>
            <label className="v21-field">
              <span>统计窗口（天）</span>
              <input
                type="number"
                value={rules.motherThresholds.windowDays}
                onChange={(e) => setRules((cur) => ({ ...cur, motherThresholds: { ...cur.motherThresholds, windowDays: Number(e.target.value) || 30 } }))}
              />
            </label>
          </div>
        </div>
      </div>

      <FactExtractDialog
        open={extractOpen}
        productId={productId}
        target={detail.analysisTarget as PlaybookTargetDto | null}
        targetHint={detail.analysisHint}
        onClose={() => setExtractOpen(false)}
        onDone={(next) => {
          setExtractOpen(false);
          onExtracted(next);
        }}
        onOpenSettings={onOpenSettings}
      />
    </section>
  );
}
