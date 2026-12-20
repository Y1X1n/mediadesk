import { useState } from 'react';
import type { Run } from '../../shared/contracts/editorial';
import { Btn, Checklist, useDesk } from './shared';
import './method-match.css';

export function MatchReview({ run, compact = false }: { run: Run; compact?: boolean }) {
  const { desk, read, t } = useDesk();
  const result = run.outputs.match;
  if (!run.matching || !result?.selection) return null;
  const { selection } = result;
  const picked = selection.picks;
  const approach = desk.catalog.foundation.approaches.find((v) => v.id === selection.approach);
  const uses = run.outputs.draft?.uses ?? run.outputs.revise?.uses;
  const count = Object.keys(run.matching.versions).length;
  const details = (
    <div className="match-body">
      <p className="hint">
        本次范围　{count} 条作品方法 · {desk.catalog.foundation.approaches.length} 种写法
        {run.matching.book ? ' · ' + desk.catalog.pages.length + ' 条文案技巧' : ''}
      </p>
      <p>{result.text}</p>
      {approach && <p><b>主线　</b>{approach.title}</p>}
      {picked.map((pick, i) => {
        const m = run.methods.find((candidate) => candidate.id === pick.id);
        if (!m) return null;
        const use = uses?.find((u) => u.id === pick.id);
        const direct = m.quotes.some((q) => run.sources.includes(q.id) || run.works.includes(q.id));
        return (
          <section className="match-item" key={pick.id}>
            <small>{String(i + 1).padStart(2, '0')}　{direct ? '原稿关联' : '全库补选'}</small>
            <h3>{m.title}</h3>
            <p>{pick.reason}</p>
            <p><b>怎么用　</b>{pick.action}</p>
            {use?.line && <blockquote>{use.line}</blockquote>}
            {use && <p><b>{use.line ? '成稿作用' : '舍弃原因'}　</b>{use.reason}</p>}
            <details>
              <summary>方法原文与适用条件</summary>
              <p className="prose">{m.text}</p>
              {m.fit && <p>适用　{m.fit}</p>}
              {m.avoid && <p>不适用　{m.avoid}</p>}
              {m.quotes.map((q) => {
                const work = t?.materials.find((v) => v.id === q.id && v.approved);
                return work && (
                  <button className="match-origin" type="button" key={q.id} onClick={() => read(work)}>
                    {work.title.split('#')[0]} ›
                  </button>
                );
              })}
            </details>
          </section>
        );
      })}
      {!picked.length && <p className="hint">没有合适的作品方法，本次按确认的写法推进。</p>}
      {run.matching.book && (
        <details>
          <summary>各步采用的文案技巧</summary>
          {run.flow.steps.filter((s) => s.id !== 'match').map((s) => (
            <p key={s.id}><b>{s.name}　</b>{run.guides?.[s.id]?.map((g) => g.title).join('、') || '未采用'}</p>
          ))}
        </details>
      )}
    </div>
  );
  const title = '编导方法匹配 · ' + picked.length + ' 条';
  return compact ? (
    <details className="match-review"><summary>{title}</summary>{details}</details>
  ) : (
    <div className="match-review"><h3>{title}</h3>{details}</div>
  );
}

export function ManualMatch({ run }: { run: Run }) {
  const { desk, t, submit } = useDesk();
  const fixed = run.commission?.brief.approach;
  const [approach, choose] = useState(fixed ?? '');
  const [ids, pick] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [reasons, edit] = useState<Record<string, string>>({});
  const [actions, describe] = useState<Record<string, string>>({});
  const items = (run.matchChoices ?? t?.methods ?? []).filter((m) => m.enabled && run.matching?.versions[m.id] === m.version);
  const picks = ids.map((id) => ({ id, reason: reasons[id] || '', action: actions[id] || '' }));
  return (
    <div className="stack">
      <label>通用写法
        <select value={approach} disabled={!!fixed} onChange={(e) => choose(e.target.value)}>
          <option value="">选择写法</option>
          {desk.catalog.foundation.approaches.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
        </select>
      </label>
      <label>取舍理由<textarea value={text} onChange={(e) => setText(e.target.value)} /></label>
      <Checklist items={items.map((m) => ({ id: m.id, name: m.title }))} selected={ids} onChange={pick} />
      {ids.map((id) => (
        <div className="panel stack" key={id}>
          <b>{items.find((m) => m.id === id)?.title}</b>
          <input placeholder="与选题有什么关系" value={reasons[id] || ''} onChange={(e) => edit({ ...reasons, [id]: e.target.value })} />
          <input placeholder="具体用在哪里" value={actions[id] || ''} onChange={(e) => describe({ ...actions, [id]: e.target.value })} />
        </div>
      ))}
      <Btn variant="primary" disabled={!approach || !text.trim() || ids.length > desk.catalog.methodLimit || picks.some((m) => !m.reason.trim() || !m.action.trim())}
        onClick={() => void submit(run, { text, selection: { approach, picks } })}>
        确认方法并继续
      </Btn>
    </div>
  );
}
