import type { Brief, Finding, Part, Practice, Review, Run } from '../../shared/contracts/editorial';
import { useDesk, Materials, Btn } from './shared';

const fields = [
  ['audience', '讲给谁听', '谁在什么情况下碰到了这件事'],
  ['decision', '他要做的决定', '他现在想定下什么，卡在哪里'],
  ['position', '我们的判断', '同行怎么说，我们在哪个条件下看法不同'],
  ['answer', '这篇能回答什么', '用业务能证实的一句话回答'],
  ['gap', '留在稿外核实', '最影响结论的一项，没疑问可留空'],
] as const;

export function BriefFields({ value, change }: { value: Brief; change: (v: Brief) => void }) {
  const {
    desk: { catalog },
  } = useDesk();
  const paths = catalog.foundation.approaches;
  const path = paths.find((p) => p.id === value.approach);
  return (
    <div className="stack tight direction-fields">
      {fields.map(([key, name, hint]) => (
        <label key={key}>
          {name}
          <textarea
            rows={2}
            maxLength={600}
            value={value[key] || ''}
            placeholder={hint}
            onChange={(e) => change({ ...value, [key]: e.target.value })}
          />
        </label>
      ))}
      <label>
        这次怎么讲
        <select
          value={value.approach || ''}
          onChange={(e) => change({ ...value, approach: e.target.value })}
        >
          <option value="">构思时再选</option>
          {paths.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      {path && (
        <div className="method-tip">
          <b>这样展开</b>
          <p>{path.idea}</p>
          <b>不适合的情况</b>
          <p>{path.avoid}</p>
        </div>
      )}
    </div>
  );
}

export function Direction({
  value,
  label,
  angle,
  facts,
}: {
  value?: Brief;
  label: string;
  angle?: string;
  facts?: string;
}) {
  const {
    desk: { catalog },
  } = useDesk();
  const path = catalog.foundation.approaches.find((p) => p.id === value?.approach);
  if (!angle && !facts && !path && !fields.some(([key]) => value?.[key])) return null;
  return (
    <div className="direction">
      <h4>{label}</h4>
      <dl>
        {angle && (
          <>
            <dt>从这里切入</dt>
            <dd>{angle}</dd>
          </>
        )}
        {fields.map(([key, name]) =>
          value?.[key] ? (
            <div key={key} className={'field-' + key}>
              <dt>{facts && key === 'gap' ? '研究时的疑问' : name}</dt>
              <dd>{value[key]}</dd>
            </div>
          ) : null,
        )}
        {facts && (
          <div>
            <dt>本题补充事实</dt>
            <dd>{facts}</dd>
          </div>
        )}
      </dl>
      {path && (
        <details className="path-tip">
          <summary>{path.title}</summary>
          <p>{path.fit}</p>
          <p>{path.idea}</p>
          <p>
            <b>换个写法的情况　</b>
            {path.avoid}
          </p>
        </details>
      )}
    </div>
  );
}

export function Findings({ rows, run, snapshot }: { rows?: Finding[]; run?: Run; snapshot?: Run['snapshot'] }) {
  rows = rows?.filter(item=>!item.id.startsWith('comment:'));
  if (!rows?.length) return null;
  return (
    <details className="guidance research-notes">
      <summary>材料观察与追问 · {rows.length}</summary>
      {rows.map((m) => (
        <section key={m.id}>
          <Materials run={run} snapshot={snapshot} ids={[m.id]} />
          {m.quote && <p className="quote-example">“{m.quote}”</p>}
          <p>
            <b>看到了什么　</b>
            {m.observation}
          </p>
          <p>
            <b>值得追问　</b>
            {m.question}
          </p>
        </section>
      ))}
    </details>
  );
}

export function RecordFindings({
  run,
  rows,
  change,
}: {
  run: Run;
  rows: Finding[];
  change: (v: Finding[]) => void;
}) {
  const { desk } = useDesk();
  return (
    <details className="guidance">
      <summary>按材料记录观察和追问 · {rows.length}</summary>
      {rows.map((row, index) => {
        const edit = (value: Partial<Finding>) =>
          change(rows.map((v, i) => (index === i ? { ...v, ...value } : v)));
        return (
          <section className="stack tight" key={row.id}>
            <Materials run={run} ids={[row.id]} />
            <label>
              材料里能看到什么
              <input
                maxLength={600}
                value={row.observation}
                onChange={(e) => edit({ observation: e.target.value })}
              />
            </label>
            <label>
              想追问什么
              <input
                maxLength={600}
                value={row.question}
                onChange={(e) => edit({ question: e.target.value })}
              />
            </label>
            <label>
              原句（选填）
              <input
                maxLength={600}
                value={row.quote || ''}
                onChange={(e) => edit({ quote: e.target.value })}
              />
            </label>
            <Btn onClick={() => change(rows.filter((v) => v.id !== row.id))}>移除观察</Btn>
          </section>
        );
      })}
      <select
        aria-label="添加材料观察"
        value=""
        onChange={(e) => {
          if (e.target.value) change([...rows, { id: e.target.value, observation: '', question: '' }]);
        }}
      >
        <option value="">选择一条材料开始</option>
        {(run.snapshot ? Object.values(run.snapshot) : desk.sources)
          .filter((s) => run.sources.includes(s.id) && !rows.some((v) => v.id === s.id))
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
      </select>
    </details>
  );
}

export function PartFields({
  value,
  change,
  practice,
  idea,
}: {
  value: Part;
  change: (v: Partial<Part>) => void;
  practice?: Practice;
  idea: boolean;
}) {
  if (!practice) return null;
  const options = practice.options || [];
  const path = options.find((p) => p.id === value.approach) || (options.length === 1 ? options[0] : null);
  return (
    <details className="guidance">
      <summary>{idea ? '讲述人、回答和写法' : '依据与段落承接'}</summary>
      <div className="stack tight">
        {idea ? (
          <>
            <label>
              谁有资格讲这件事
              <input
                maxLength={600}
                value={value.speaker || ''}
                onChange={(e) => change({ speaker: e.target.value })}
              />
            </label>
            <label>
              希望听众记住的回答
              <input
                maxLength={600}
                value={value.answer || ''}
                onChange={(e) => change({ answer: e.target.value })}
              />
            </label>
            {options.length > 1 && (
              <label>
                构思写法
                <select
                  value={value.approach || ''}
                  onChange={(e) => change({ approach: e.target.value })}
                >
                  <option value="">自己安排</option>
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        ) : (
          <>
            <label>
              这段有什么依据
              <input
                maxLength={600}
                value={value.basis || ''}
                onChange={(e) => change({ basis: e.target.value })}
              />
            </label>
            <label>
              听众多知道了什么
              <input
                maxLength={600}
                value={value.turn || ''}
                onChange={(e) => change({ turn: e.target.value })}
              />
            </label>
          </>
        )}
        {path && (
          <p className="hint">
            {path.title}　{path.action}
          </p>
        )}
      </div>
    </details>
  );
}

export function PartNotes({ item }: { item?: Part }) {
  if (!item) return null;
  return (
    <div className="part-notes">
      {item.speaker && (
        <p>
          <b>讲述人　</b>
          {item.speaker}
        </p>
      )}
      {item.answer && (
        <p>
          <b>回答　</b>
          {item.answer}
        </p>
      )}
      {item.basis && (
        <p>
          <b>依据　</b>
          {item.basis}
        </p>
      )}
      {item.turn && (
        <p>
          <b>承接　</b>
          {item.turn}
        </p>
      )}
    </div>
  );
}

export function ReviewNotes({ review }: { review?: Review }) {
  if (!review) return null;
  return (
    <details className="guidance" open>
      <summary>成稿核对</summary>
      <div className="part-notes">
        <p>
          <b>开头　</b>
          {review.opening}
        </p>
        <p>
          <b>回应　</b>
          {review.payoff}
        </p>
        <p>
          <b>口吻　</b>
          {review.voice}
        </p>
        <p>
          <b>事实与条件　</b>
          {review.facts}
        </p>
        {review.gap && (
          <p>
            <b>稿外待核实　</b>
            {review.gap}
          </p>
        )}
      </div>
    </details>
  );
}
