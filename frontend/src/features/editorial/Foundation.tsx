import { useState, type ReactNode } from 'react';
import type { Approach, Study } from '../../shared/contracts/editorial';
import { Btn, useDesk } from './shared';
import { readingDialog, useReadings } from './Transcript';

function StudyText({ entry }: { entry: Study }) {
  return (
    <>
      <p>{entry.analysis}</p>
      {entry.action && (
        <p>
          <b>用于新稿</b>
          {entry.action}
        </p>
      )}
      <p>
        <b>再读一遍</b>
        {entry.check}
      </p>
    </>
  );
}

function CrossReading({ path }: { path: Approach }) {
  const {
    desk: { catalog },
  } = useDesk();
  const { foundation } = catalog;
  const find = (items: Study[], n: number) => items.find((s) => s.numbers.includes(n));
  const cases = (label: string, unit: string, items: Study[], ids: number[]) =>
    ids.map((n) => {
      const study = find(items, n);
      return (
        study && (
          <details key={label + n} className="linked-note">
            <summary>
              {label} {n} {unit}　{study.title}
            </summary>
            <StudyText entry={study} />
          </details>
        )
      );
    });
  return (
    <div className="leaf-body">
      <p>{path.analysis}</p>
      <div className="quote-example">
        <b>适用</b>
        {path.fit}
      </div>
      <p>
        <b>研究</b>
        {path.research}
      </p>
      <p>
        <b>构思</b>
        {path.idea}
      </p>
      <p>
        <b>推进</b>
        {path.outline}
      </p>
      <p>
        <b>对稿</b>
        {path.draft}
      </p>
      <p>
        <b>换个写法</b>
        {path.avoid}
      </p>
      {catalog.pages.length>0 && <h4>关联文案技巧与研读</h4>}
      {cases(catalog.author + ' · 第', '条', foundation.monologues, path.monologues)}
      {cases(catalog.series + ' · 第', '集', foundation.episodes, path.episodes)}
      {path.book.map((n) => {
        const p = catalog.pages.find((g) => Number(g.number) === n);
        return (
          p && (
            <details className="linked-note" key={p.id}>
              <summary>
                {catalog.title} · {p.number}　{p.title}
              </summary>
              <p>{p.advice}</p>
              <p>
                <b>复核</b>
                {p.check}
              </p>
            </details>
          )
        );
      })}
    </div>
  );
}

export function FoundationShelf({
  query,
  clear,
  children,
}: {
  query: string;
  clear: () => void;
  children: ReactNode;
}) {
  const {
    desk: { catalog },
  } = useDesk();
  const { setPop } = useDesk();
  const entries = useReadings();
  const originals = [...entries.values()].filter((e) => e.source.author === catalog.author);
  const f = catalog.foundation;
  const [tab, pick] = useState(catalog.pages.length ? 0 : 3);
  const count = f.monologues.reduce((n, s) => n + s.numbers.length, 0);
  const tabs = [
    [catalog.title, catalog.pages.length + ' 条文案技巧'],
    [catalog.author || '', count + ' 条口播 · ' + f.monologues.length + ' 组'],
    [catalog.series || '', f.episodes.length + ' 集逐集研读'],
    [catalog.author ? '三份材料怎么一起用' : '通用编导写法', f.approaches.length + ' 种写法 · 可在定题时选择'],
    ['通用编导方法', catalog.patterns.length + ' 条 · 供 AI 匹配'],
  ];
  const match = (s: string) => s.toLowerCase().includes(query);
  const paths = f.approaches.filter((a) =>
    match([a.title, a.analysis, a.research, a.fit, a.avoid, a.idea, a.outline, a.draft].join(' ')),
  );
  const patterns = catalog.patterns.filter(m => match([m.title,m.fit,m.text,m.avoid].join(" ")));
  const rows = (tab === 1 ? f.monologues : f.episodes).filter((s) =>
    match([s.kind, s.title, s.analysis, s.action, s.check, ...s.numbers].join(' ')),
  );
  return (
    <>
      <div className="core-shelf" aria-label="通用编导资料">
        {tabs.map(([name, info], i) => name && (
          <button
            key={name}
            aria-pressed={tab === i}
            onClick={() => {
              clear();
              pick(i);
            }}
          >
            <span>{name}</span>
            <small>{info}</small>
          </button>
        ))}
      </div>
      {tab === 4 ? (
        <div className="book-list">
          {patterns.map(m => <details className="reading" key={m.id}>
            <summary><span>{m.title}</span><small>{m.fit}</small></summary>
            <div className="leaf-body"><p>{m.text}</p><p><b>复核</b> {m.avoid}</p></div>
          </details>)}
          {!patterns.length && <p>没有匹配的编导方法。</p>}
        </div>
      ) : tab === 0 ? (
        children
      ) : (
        <>
          <p className="hint book-note">
            {tab === 1
              ? '近似正文合并研读，左侧保留原表序号。重点看讲述对象、业务细节和哪些条件不能省。'
              : tab === 2
                ? '按文件集号查看。留意人物的回答怎样改变下一句、前文的问题怎样在后文得到回应。'
                : catalog.author ? '展开一条，查看本地资料如何影响选题、段落和对稿。' : '可直接选择通用写法。添加自己的优秀作品并确认拆解后，方法只在本工作区使用。'}
          </p>
          <div className="book-list" key={tab}>
            {tab === 3
              ? paths.map((p) => (
                  <details key={p.id} className="reading">
                    <summary>
                      <span>{p.title}</span>
                      <small>{catalog.pages.length ? '对读' : '查看'}</small>
                    </summary>
                    <CrossReading path={p} />
                  </details>
                ))
              : rows.map((s) => (
                  <details key={s.numbers[0]} className="reading">
                    <summary>
                      <span className="leaf-number">{s.numbers.join(' / ')}</span>
                      <span>{s.title}</span>
                      <small>{s.kind}</small>
                    </summary>
                    <div className="leaf-body">
                      <StudyText entry={s} />
                      {tab === 1 && originals.filter((e) => s.numbers.includes(e.number)).map((entry) => (
                        <Btn key={entry.source.id} onClick={() => setPop(readingDialog(entry))}>
                          第 {entry.number} 条 · 逐段对读
                        </Btn>
                      ))}
                    </div>
                  </details>
                ))}
            {!(tab === 3 ? paths : rows).length && <p>当前资料里没有匹配的条目。</p>}
          </div>
        </>
      )}
    </>
  );
}
