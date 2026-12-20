import { useState } from 'react';
import { Btn, useDesk } from './shared';
import type { Catalog } from '../../shared/contracts/editorial';
import './worked-case.css';

const stages = ['读原稿', '选题分析', '确认选题', '构思与结构', '完整文案'];
function WorkedCase({catalog}:{catalog:Catalog}) {
  const [stage, pick] = useState(0);
  const example = catalog.example!;
  const topic = example.topics[0];
  const path = catalog.foundation.approaches.find((p) => p.id === example.approach);
  const { review } = example.draft;
  const move = (i: number) => {
    pick(i);
    document.querySelector('dialog:has(.worked-case)')?.scrollTo(0, 0);
  };
  return (
    <div className="worked-case">
      <nav aria-label="案例步骤">
        {stages.map((s, i) => (
          <button key={s} onClick={() => move(i)} aria-pressed={stage === i}>
            {s}
          </button>
        ))}
      </nav>
      <div className="case-copy">
        {stage === 0 && (
          <>
            <h3>{example.headline}</h3>
            <p>{example.intro}</p>
            <blockquote>“{example.materials[0].quote}”</blockquote>
            <p>{example.commentary}</p>
            <h4>关联材料</h4>
            {example.materials.map((m) => (
              <details key={m.number}>
                <summary>
                  第 {m.number} 条　{m.title}
                </summary>
                <p>“{m.quote}”</p>
                <p>{m.observation}</p>
                <p>{m.question}</p>
              </details>
            ))}
          </>
        )}
        {stage === 1 && (
          <>
            <h3>作品与业务问题</h3>
            <p>{example.report}</p>
            {example.topics.map((t) => (
              <section key={t.title}>
                <small>{catalog.author} · 第 {t.numbers.join('、')} 条</small>
                <h4>{t.title}</h4>
                <p>{t.reason}</p>
                <p>
                  <b>讲给谁　</b>
                  {t.brief.audience}
                </p>
                <p>
                  <b>切入点　</b>
                  {t.angle}
                </p>
              </section>
            ))}
          </>
        )}
        {stage === 2 && (
          <>
            <small>示例中选定第一题</small>
            <h3>{topic.title}</h3>
            <p>
              <b>听众要定什么　</b>
              {topic.brief.decision}
            </p>
            <p>
              <b>原先的判断　</b>
              {topic.brief.position}
            </p>
            <p>
              <b>还差哪一步　</b>
              {topic.brief.gap}
            </p>
            <blockquote>{example.facts}</blockquote>
            <p>
              <b>定题后　</b>
              {example.position}
            </p>
            <p>
              <b>怎么讲　</b>
              {path?.title}
            </p>
            <p>{example.choice}</p>
          </>
        )}
        {stage === 3 && (
          <>
            <h3>{example.ideas[0].title}</h3>
            {example.ideas.map((v, i) => (
              <p key={v.title}>
                <b>{i ? '并入后半段' : '选中这个切口'}　</b>
                {v.detail}
              </p>
            ))}
            {example.parts.map((p, i) => (
              <section key={p.title}>
                <h4>
                  {i + 1}　{p.title}
                </h4>
                <p>{p.detail}</p>
                <blockquote>“{p.quote}”</blockquote>
                <p>{p.turn}</p>
              </section>
            ))}
            <h4>对读与取舍</h4>
            <p>{example.comparison}</p>
          </>
        )}
        {stage === 4 && (
          <>
            <small>{example.label}</small>
            <h3>{topic.title}</h3>
            <p className="prose">{example.draft.text}</p>
            <details>
              <summary>对照原作，看改动和取舍</summary>
              <p>{example.draft.check}</p>
              <p>{review.voice}</p>
              <p>{review.facts}</p>
              <p>{review.gap}</p>
            </details>
          </>
        )}
      </div>
      <footer>
        <Btn disabled={stage === 0} onClick={() => move(stage - 1)}>
          上一步
        </Btn>
        <span>
          {stage + 1} / {stages.length}
        </span>
        <Btn variant="primary" onClick={() => move((stage + 1) % stages.length)}>
          {stages[(stage + 1) % stages.length]}
        </Btn>
      </footer>
    </div>
  );
}

export function exampleDialog(catalog:Catalog) {
  const v = catalog.example;
  if (!v?.topics?.[0]?.brief || !v.materials?.length || !v.ideas?.length || !v.parts?.length || !v.draft?.review) return null;
  return { title: catalog.author + ' · 编导实案', node: <WorkedCase catalog={catalog}/> };
}
export function CaseButton() {
  const { setPop, desk } = useDesk();
  const item=exampleDialog(desk.catalog);
  if(!item)return null;
  return <Btn icon="book" onClick={() => setPop(item)}>看{desk.catalog.author}的案例</Btn>;
}
