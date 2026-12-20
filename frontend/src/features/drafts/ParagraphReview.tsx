import { useState } from 'react';
import type { ScriptAudit } from '../../shared/composition';
import { Button } from '../../components/ui/Button';
import { applyParagraphEdits } from './paragraphEdits';

const labels = { keep: '留', change: '改', fill: '待填' };

export function ParagraphReview({ source, audit, onApply, busy }: {
  source: string; audit: ScriptAudit; onApply: (text: string) => void; busy: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const choices = audit.edits.flatMap(e => [
    ...(e.action === 'keep' ? [] : ['edit-' + e.index]), ...(e.after ? ['after-' + e.index] : []),
  ]);
  const lines = source.split(/\r|\n/).filter(line => line.trim());
  const check = (id: string, label: string) => <label className="composition-check">
    <input type="checkbox" disabled={busy} checked={selected.has(id)} onChange={event => {
      const next = new Set(selected);
      if (event.target.checked) next.add(id); else next.delete(id);
      setSelected(next);
    }} />{label}
  </label>;
  const apply = () => onApply(applyParagraphEdits(source, audit.edits, selected));
  return <>
    <dl className="composition-diagnosis">
      <dt>价值</dt><dd>{audit.value}</dd>
      <dt>共鸣</dt><dd>{audit.resonance}</dd>
      <dt>节奏</dt><dd>{audit.rhythm}</dd>
    </dl>
    {audit.edits.map((e, i) => <article className="composition-section" key={e.index}>
      <header><strong>第 {e.index} 段 · {labels[e.action]}</strong>
        {e.action !== 'keep' && check('edit-' + e.index, '采用修改')}
      </header>
      <p className={e.action === 'keep' ? '' : 'composition-original'}>{lines[i]}</p>
      {e.action !== 'keep' && <p className="composition-revision">{e.text}</p>}
      <small>{e.reason}</small>
      {e.after && <div className="composition-revision">
        {check('after-' + e.index, '新增这一段')}<p>{e.after}</p>
      </div>}
    </article>)}
    {choices.length > 0 ? <div className="composition-actions">
      <Button disabled={busy} onClick={() => setSelected(new Set(selected.size === choices.length ? [] : choices))}>
        {selected.size === choices.length ? '全部取消' : '全部选中'}
      </Button>
      <Button disabled={busy || !selected.size} variant="primary" onClick={apply}>应用所选 {selected.size} 处到编辑器</Button>
    </div> : <p>本次建议全部保留。</p>}
  </>;
}
