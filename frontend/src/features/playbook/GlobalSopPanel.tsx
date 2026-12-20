import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { PlaybookRulesDto } from '../../shared/types';
import { errorMessage, unwrap } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';

// GlobalSopPanel edits the global SOP that every generative AI call reads
// (ai.CompleteText prepends it). Per-product rules below override when bound.
export function GlobalSopPanel(): ReactNode {
  const toast = useToast();
  const [rules, setRules] = useState<PlaybookRulesDto | null>(null);
  const [hype, setHype] = useState('');
  const [notes, setNotes] = useState('');
  const [anti, setAnti] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void unwrap(window.mediadesk.sop.get())
      .then((r) => {
        if (!live) return;
        setRules(r);
        setHype((r.hypeWords || []).join('、'));
        setNotes(r.notes || '');
        setAnti((r.antiPatterns || []).join('；'));
      })
      .catch((e) => toast.notify(errorMessage(e), 'error'));
    return () => {
      live = false;
    };
  }, []);

  const save = async (): Promise<void> => {
    if (rules === null || busy) return;
    setBusy(true);
    try {
      const next: PlaybookRulesDto = {
        ...rules,
        hypeWords: hype.split(/[、,，\n]/).map((s) => s.trim()).filter(Boolean),
        notes,
        antiPatterns: anti.split(/[；;\n]/).map((s) => s.trim()).filter(Boolean),
      };
      const saved = await unwrap(window.mediadesk.sop.update(next));
      setRules(saved);
      toast.notify('全局 SOP 已保存；之后每次 AI 生成都会遵守它。', 'success');
    } catch (e) {
      toast.notify(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (rules === null) return null;
  return (
    <section className="global-sop" data-testid="global-sop">
      <header className="global-sop-head">
        <strong>全局 SOP（AI 每次生成必读）</strong>
        <span className="global-sop-meta">
          结构 {rules.structures.length} · 钩子 {rules.hookTemplates.length} · 下方商品规则可覆盖
        </span>
      </header>
      <div className="global-sop-grid">
        <label className="global-sop-field">
          <span>禁词（命中即改写）</span>
          <textarea className="input" rows={2} value={hype} onChange={(e) => setHype(e.target.value)} data-testid="sop-hype" />
        </label>
        <label className="global-sop-field">
          <span>反例（避免重复的失败写法）</span>
          <textarea className="input" rows={2} value={anti} onChange={(e) => setAnti(e.target.value)} data-testid="sop-anti" />
        </label>
        <label className="global-sop-field global-sop-wide">
          <span>补充规则（口吻/行业/边界）</span>
          <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="sop-notes" />
        </label>
      </div>
      <div className="global-sop-toggles">
        <label><input type="checkbox" checked={rules.complianceEnabled} onChange={(e) => setRules({ ...rules, complianceEnabled: e.target.checked })} /> 启用禁词检查</label>
        <label><input type="checkbox" checked={rules.allowGreetings} onChange={(e) => setRules({ ...rules, allowGreetings: e.target.checked })} /> 允许问候语</label>
        <label><input type="checkbox" checked={rules.unlimitedLength} onChange={(e) => setRules({ ...rules, unlimitedLength: e.target.checked })} /> 不限制字数</label>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void save()} data-testid="sop-save">
          {busy ? '保存中…' : '保存全局 SOP'}
        </Button>
      </div>
    </section>
  );
}