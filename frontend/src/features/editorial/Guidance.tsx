import type { Run, Flow } from '../../shared/contracts/editorial';
import { useDesk, Btn } from './shared';

export function Guidance({ run, all = false }: { run: Run; all?: boolean }) {
  const steps = run.flow.steps.filter(
    (s) => (all || s.id === run.stepId) && (run.practice?.[s.id] || run.guides?.[s.id]?.length),
  );
  if (!steps.length) return null;
  return (
    <details className="guidance">
      <summary>
        {all ? '本次编导方法 · ' + steps.length + ' 步' : '本步怎么做 · ' + steps[0].name}
      </summary>
      {steps.map((s) => (
        <section key={s.id}>
          {all && <b>{s.name}</b>}
          {!['match','judgment','evidence','form','audit'].includes(s.id) && (run.practice?.[s.id]?.applied ?? run.methods.map((m) => ({ ...m, action: m.text }))).map((m) => (
            <div className="guidance-entry" key={m.id}>
              <strong>{m.title}</strong>
              <p className="prose">{m.action}</p>
              {m.fit && <p>适用　{m.fit}</p>}
              {m.avoid && <p>不适用　{m.avoid}</p>}
            </div>
          ))}
          {run.practice?.[s.id]?.questions.map((q) => <p key={q}>{q}</p>)}
          {run.practice?.[s.id]?.options?.map((p) => (
            <details
              className="linked-note"
              key={p.id}
              open={run.practice?.[s.id]?.options?.length === 1}
            >
              <summary>{p.title}</summary>
              <p>{p.fit}</p>
              <p>{p.action}</p>
              <p>不适合　{p.avoid}</p>
            </details>
          ))}
          {run.guides?.[s.id]?.map((g) => (
            <div className="guidance-entry" key={g.id}>
              <div className="hint">
                《{g.book}》第 {g.chapter} 章 · 技巧 {g.number} · v{g.version}
              </div>
              <strong>{g.title}</strong>
              <p>{g.advice}</p>
              <p>复核　{g.check}</p>
            </div>
          ))}
        </section>
      ))}
    </details>
  );
}

type Plan = Record<string, string[]>;
export function ReadingPlan({
  autoMatch,
  flow,
  approach,
  plan,
  change,
  disabled,
  disable,
}: {
  autoMatch?: boolean;
  flow: Flow;
  approach?: string;
  plan: Plan;
  change: (v: Plan) => void;
  disabled: boolean;
  disable: (v: boolean) => void;
}) {
  const {
    desk: { catalog },
  } = useDesk();
  if (!catalog.pages.length) return null;
  const matched = catalog.foundation.approaches.find((a) => a.id === approach);
  const recommended = (id: string) => matched?.reading[id] ?? catalog.defaults[id];
  const pick = (id: string, pos: number, value: string) => {
    const ids = [...(plan[id] ?? recommended(id))];
    ids[pos] = value;
    change({ ...plan, [id]: ids.filter(Boolean) });
  };
  return (
    <details className="guidance plan">
      <summary>
        文案技巧 ·{' '}
        {disabled
          ? '本次关闭'
          : Object.keys(plan).length
            ? '已自选'
            : autoMatch ? '自动匹配' : matched
              ? '随写法推荐'
              : '按步骤推荐'}
      </summary>
      <label className="check">
        <input type="checkbox" checked={!disabled} onChange={(e) => disable(!e.target.checked)} />
        本次参考《{catalog.title}》
      </label>
      {!disabled && (
        <>
          <p className="hint">每步最多 {catalog.pageLimit} 条。{autoMatch ? '下方是备选，手动调整后该步骤会以你的选择为准。' : '只给当前步骤提供方法和复核问题。'}</p>
          {flow.steps.map((s) => {
            const chosen = plan[s.id] ?? recommended(s.id);
            return (
              <section key={s.id}>
                <b>{s.name}</b>
                <div className="pair">
                  {Array.from({ length: catalog.pageLimit }, (_, i) => (
                    <select
                      key={i}
                      aria-label={s.name + '参考 ' + (i + 1)}
                      value={chosen[i] || ''}
                      onChange={(e) => pick(s.id, i, e.target.value)}
                    >
                      <option value="">不使用</option>
                      {catalog.pages.map((p) => (
                        <option
                          key={p.id}
                          value={p.id}
                          disabled={chosen.includes(p.id) && chosen[i] !== p.id}
                        >
                          {p.number} · {p.title}
                        </option>
                      ))}
                    </select>
                  ))}
                </div>
                {chosen.map((id) => (
                  <div className="hint" key={id}>
                    {catalog.pages.find((p) => p.id === id)?.check}
                  </div>
                ))}
              </section>
            );
          })}
          {Object.keys(plan).length > 0 && <Btn onClick={() => change({})}>恢复推荐</Btn>}
        </>
      )}
    </details>
  );
}
