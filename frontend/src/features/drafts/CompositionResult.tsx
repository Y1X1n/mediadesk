import { useState } from 'react';
import type { Composition, Sequel, WritingBrief } from '../../shared/composition';
import { Button } from '../../components/ui/Button';
import { ParagraphReview } from './ParagraphReview';

export function CompositionResult({ result, source, busy, apply, create }: {
  result: Composition; source: string; brief: WritingBrief; busy: boolean;
  apply: (text: string) => void; create: (topic: Sequel) => void;
}) {
  const [version, setVersion] = useState(0);
  if (result.audit) return <ParagraphReview audit={result.audit} source={source} busy={busy} onApply={apply} />;
  if (result.topics) return result.topics.map((topic, i) =>
    <article key={i} className="composition-section">
      <strong>{i + 1}. {topic.title}</strong>
      <p>{topic.angle}</p>
      <p className="composition-revision">{topic.hook}</p>
      {topic.needsOwn && <small>待补充　{topic.needsOwn}</small>}
      <div><Button size="sm" variant="primary" disabled={busy} onClick={() => create(topic)}>加入选题并开始编导</Button></div>
    </article>);
  if (result.openings) return result.openings.map((line, i) =>
    <article className="composition-section" key={i}>
      <strong>开场 {i + 1}</strong><p>{line}</p>
      <div className="composition-actions">
        {source.trim() && <Button size="sm" disabled={busy}
          onClick={() => apply(source.replace(/^[ \t\r\n]*[^\n\r]+/, () => line))}>替换首段</Button>}
        <Button size="sm" variant="primary" disabled={busy}
          onClick={() => apply(source.trim() ? line + '\n\n' + source : line)}>{source.trim() ? '插到稿件开头' : '用这句开场'}</Button>
      </div>
    </article>);
  const drafts = result.versions ?? [];
  const active = drafts[version];
  if (!active) return null;
  const text = active.paragraphs.join('\n\n');
  return <>
    <div className="composition-actions">
      {drafts.map((v, i) => <Button key={i} size="sm" aria-pressed={version === i}
        variant={version === i ? 'primary' : 'secondary'} onClick={() => setVersion(i)}>{v.label}</Button>)}
      <small>{Array.from(text.replace(/\s/g, '')).length} 字</small>
    </div>
    <div className="composition-script">
      {active.paragraphs.map((p, i) => <div key={i}>

        <p>{p}</p>
      </div>)}
    </div>
    <div className="composition-actions">
      <Button variant="primary" disabled={busy} onClick={() => apply(text)}>应用到编辑器</Button>
      <small>可以继续修改，点击「保存版本」后才写入主稿。</small>
    </div>
  </>;
}
