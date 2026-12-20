import {KnowledgeLayers} from './KnowledgeLayers';
import { ReadingShelf, readingDialog, useReadings } from './Transcript';
import type { Reading as TranscriptEntry } from './readings';
import { CaseButton } from './WorkedCase';
import { useState } from 'react';
import type { Method, Catalog } from '../../shared/contracts/editorial';
import { useDesk, Btn, Title, Empty, date, who } from './shared';
import { FoundationShelf } from './Foundation';
import './knowledge.css';

type BookPage = Catalog['pages'][number];
const shelf = (m: Method) => (m.review === 'pending' ? '待确认' : m.enabled ? '已采用' : '已搁置');
const labels = ['通用基础', '待确认', '已采用', '已搁置'];

function Reading({ item, steps }: { item: BookPage; steps: string[] }) {
  return (
    <details className="reading">
      <summary>
        <span className="leaf-number">{item.number}</span>
        <span>{item.title}</span>
        <small>{item.stage}</small>
      </summary>
      <div className="leaf-body">
        <div className="hint">
          第 {item.chapter} 章 · 技巧 {item.number} ·
          {steps.length ? '用于' + steps.join('、') : '可在启动工作流时选用'}
        </div>
        <p>{item.advice}</p>
        <div className="quote-example">
          <b>练习</b>
          {item.example}
        </div>
        <p>
          <b>复核</b>
          {item.check}
        </p>
      </div>
    </details>
  );
}

function Book({ items }: { items: BookPage[] }) {
  const { desk, t, act } = useDesk();
  const { catalog } = desk;
  const [stage, filter] = useState('');
  const stages = ['选题', '开头', '正文', '结尾', '改稿'];
  const steps = new Map(desk.flows.flatMap((f) => f.steps.map((s) => [s.id, s.name] as const)));
  const hits = items.filter((p) => !stage || p.stage === stage);
  return (
    <>
      <div className="book-heading">
        <div className="book-icon" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <div>
          <h2>从选题到改稿</h2>
          <p>
            {catalog.edition} · {catalog.pages.length} 条
          </p>
        </div>
        {t && (
          <Btn onClick={() => void act('method', { action: 'book', bookOff: !t.bookOff })}>
            {t.bookOff ? '本赛道开启参考' : '本赛道关闭参考'}
          </Btn>
        )}
      </div>
      <div className="book-filters">
        {['', ...stages].map((s) => (
          <button type="button" key={s} aria-pressed={stage === s} onClick={() => filter(s)}>
            {s || '全部'}
          </button>
        ))}
        <small>{hits.length} 条</small>
      </div>
      <p className="hint book-note">
        {t?.bookOff ? '当前赛道已关闭自动参考。' : '工作流按步骤推荐，可自行更换。'} 练习例句只供阅读。
      </p>
      <div className="book-list">
        {hits.map((p) => (
          <Reading
            key={p.id}
            item={p}
            steps={[...steps]
              .filter(([id]) => catalog.defaults[id]?.includes(p.id))
              .map(([, name]) => name)}
          />
        ))}
        {!hits.length && <p>没有匹配的方法，试试其它关键词。</p>}
      </div>
    </>
  );
}

function MethodCard({ v, entries, onAccepted }: {
  v: Method;
  entries: Map<string, TranscriptEntry>;
  onAccepted: () => void;
}) {
  const { act, t, go, showRun, read, setPop } = useDesk();
  const [text, set] = useState(v.text);
  const run = t?.runs.find((r) => r.id === v.runId);
  const other = t?.methods.find((m) => m.id === v.conflictId);
  const pending = v.review === 'pending';
  const dirty = text !== v.text;
  const accept = async () => {
    const done = await act('method', {
      methodId: v.id,
      action: other ? 'replace' : 'accept',
      confirmed: true,
      sourceId: other?.id,
    });
    if (done) onAccepted();
  };
  return (
    <section className="panel stack learned">
      <div className="row wrap">
        <h2>{v.title}</h2>
        <span className="review-badge">
          {pending ? '待确认' : v.review === 'dismissed' ? '暂不采用' : v.enabled ? '已启用' : '已停用'}
        </span>
      </div>
      <div className="hint">
        版本 {v.version}　
        {run
          ? who(run.executor) + ' · ' + date(run.updatedAt) + ' 提炼'
          : v.fromMethod
            ? '跨赛道借用'
            : '已有方法'}
        {v.reviewedAt && '　' + date(v.reviewedAt) + ' 处理'}
      </div>
      <label>
        怎么用
        <textarea aria-label="方法内容" rows={3} value={text} onChange={(e) => set(e.target.value)} />
      </label>
      {v.fit && (
        <p>
          <b>适用场景　</b>
          {v.fit}
        </p>
      )}
      {v.avoid && (
        <p>
          <b>不适用　</b>
          {v.avoid}
        </p>
      )}
      {v.quotes.map((q) => {
        const m = t?.materials.find((m) => m.id === q.id);
        const entry = entries.get(q.id);
        return (
          <div className="quote-example" key={q.id}>
            <p>{q.text}</p><p>{v.study?.cases[q.id]}</p>
            {entry && (
              <Btn variant="flat" onClick={() => setPop(readingDialog(entry))}>
                第 {entry.number} 条 · 逐段对读
              </Btn>
            )}
            {m && (
              <button type="button" onClick={() => read(m)}>
                查看原作 · {m.title}
                {!m.approved ? '（已移出）' : ''}
              </button>
            )}
          </div>
        );
      })}
      {other && (
        <section className="rival">
          <b>已启用同名方法 · 版本 {other.version}</b>
          <p>{other.text}</p>
          {other.fit && <p>适用场景　{other.fit}</p>}
          {other.avoid && <p>不适用　{other.avoid}</p>}
          <p>替换后，旧方法会移到「已搁置」，过去的稿件保持原样。</p>
        </section>
      )}
      {!!v.history?.length && (
        <details>
          <summary>旧版本</summary>
          {v.history.map((h, i) => (
            <p key={i} className="prose">
              {h}
            </p>
          ))}
        </details>
      )}
      <div className="row wrap">
        {dirty && (
          <Btn variant="primary" onClick={() => void act('method', { methodId: v.id, text })}>
            保存方法
          </Btn>
        )}
        {!v.enabled && (
          <Btn variant="primary" disabled={dirty} onClick={accept}>
            {other ? '替换同名方法' : pending || v.review === 'dismissed' ? '确认采用' : '启用'}
          </Btn>
        )}
        {pending && (
          <Btn disabled={dirty} onClick={() => void act('method', { methodId: v.id, action: 'dismiss' })}>
            暂不采用
          </Btn>
        )}
        {v.enabled && (
          <Btn disabled={dirty} onClick={() => void act('method', { methodId: v.id, action: 'toggle' })}>
            停用
          </Btn>
        )}
        {run && <Btn onClick={() => showRun(run)}>查看拆解</Btn>}
        {v.enabled && <Btn onClick={() => go('topics')}>选择题目</Btn>}
      </div>
    </section>
  );
}

function StudyCase({method,source,phrase,entry}:{method:Method;source:string;phrase:string;entry?:TranscriptEntry}){
  const {t,read,setPop}=useDesk()
  const work=t?.materials.find(m=>m.id===source)
  return <div className="study-note">
    {work&&<button type="button" onClick={()=>entry?setPop(readingDialog(entry)):read(work)}>{work.title.split('#')[0]} ↗</button>}
    <p className="study-quote">{phrase}</p><p>{method.study?.cases[source]}</p>
  </div>
}

export function Knowledge({ onBorrow }: { onBorrow: (done: () => void) => void }) {
  const { t, desk, go, methodId } = useDesk();
  const entries = useReadings();
  const studies = t?.methods.filter(m=>m.enabled&&m.study)??[];
  const sections = studies.length ? [labels[0],'编导研判',...(entries.size?['逐段拆解']:[]),...labels.slice(1)] : entries.size ? [labels[0], '逐段拆解', ...labels.slice(1)] : labels;
  const all = t?.methods ?? [];
  const activeCount=all.filter(m=>m.enabled).length;
  const tabs=activeCount?[sections[0],'方法分工',...sections.slice(1)]:sections;
  const focus = all.find((m) => m.id === methodId);
  const pending = all.filter((v) => shelf(v) === '待确认').length;
  const [current, choose] = useState(
    focus ? shelf(focus) : window.location.hash === '#readings' && entries.size
      ? '逐段拆解' : studies.length ? '方法分工' : pending ? '待确认' : all.some((v) => v.enabled) ? '已采用' : '通用基础',
  );
  const tab = tabs.includes(current) ? current : labels[0];
  const [q, query] = useState('');
  const key = q.trim().toLowerCase();
  const matches = (...fields: (string | undefined)[]) => fields.join(' ').toLowerCase().includes(key);
  const books = desk.catalog.pages.filter((p) =>
    matches(p.number, p.title, p.stage, p.advice, p.example, p.check),
  );
  const list = (focus ? [focus, ...all.filter((m) => m !== focus)] : all).filter(
    (m) => shelf(m) === tab && matches(m.title, m.text, m.fit, m.avoid, m.study?.focus,...Object.values(m.study?.cases??{}),...m.quotes.map((q) => q.text)),
  );
  const switchTab = (next: string) => {
    choose(next);
    query('');
  };
  return (
    <div className="content scroll knowledge">
      <Title>
        <CaseButton />
        {desk.tracks.length > 1 && (
          <Btn onClick={() => onBorrow(() => switchTab('已采用'))}>跨赛道借用</Btn>
        )}
        <Btn icon="plus" variant="primary" onClick={() => go('works')}>
          从作品学习
        </Btn>
      </Title>
      <div className="shelf-top">
        <div className="shelf-tabs">
          {tabs.map((label) => (
            <button
              type="button"
              key={label}
              aria-pressed={tab === label}
              onClick={() => switchTab(label)}
            >
              {label}
              <small>{label === labels[0] ? (desk.catalog.author ? '5 类' : '3 类') : label==='方法分工'?activeCount:label==='编导研判'?studies.length : label === '逐段拆解' ? entries.size : all.filter((m) => shelf(m) === label).length}</small>
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="检索当前分类"
          placeholder={tab === labels[0] ? '搜索当前资料、编号或写法' : tab === '逐段拆解' ? '编号、标题、原句或批注' : '搜索方法、场景或原句'}
          value={q}
          onChange={(e) => query(e.target.value)}
        />
      </div>
      {tab==='方法分工'?<KnowledgeLayers methods={all} query={key}/>:tab==='编导研判'?(
        <div className="stack">
          <p className="hint">从 {new Set(studies.flatMap(m=>m.quotes.map(q=>q.id))).size} 条作品研读选题、人物、证据和内容形式。展开方法可看逐篇取舍。</p>
          <div className="study-cards">
          {studies.map(m=>{
             const all=matches(m.title,m.study?.focus,m.text,m.fit,m.avoid)
             const cases=m.quotes.filter(q=>all||matches(m.study?.cases[q.id],q.text,t?.materials.find(x=>x.id===q.id)?.title))
             if(!cases.length)return null
             return <details key={m.id} open={!!key}>
               <summary>{m.title}　<small>{cases.length} 篇</small></summary>
               <p className="prose">{m.study?.focus}</p>
               <p className="prose">{m.layers?.creative||m.text}</p>
               <p>适用　{m.fit}</p><p>内部核查　{m.layers?.verify||m.avoid}</p>
               {cases.map(q=><StudyCase key={q.id} method={m} source={q.id} phrase={q.text} entry={entries.get(q.id)}/>)}
             </details>
          })}
          </div>
          {key&&!studies.some(m=>matches(m.title,m.text,m.fit,m.avoid,m.study?.focus,...Object.values(m.study?.cases||{}),...m.quotes.flatMap(q=>[q.text,t?.materials.find(x=>x.id===q.id)?.title])))&&<p>没有匹配的作品或方法</p>}
        </div>
      ):tab === '逐段拆解' ? (
        <ReadingShelf entries={entries} query={key} />
      ) : tab === labels[0] ? (
        <FoundationShelf query={key} clear={() => query('')}>
          <Book items={books} />
        </FoundationShelf>
      ) : (
        <>
          {tab === '待确认' && list.length > 0 && (
            <p className="hint">先核对原句和适用场景。确认采用后，才会用于之后的编导。</p>
          )}
          {list.map((m) => (
            <MethodCard key={m.id} v={m} entries={entries} onAccepted={() => switchTab('已采用')} />
          ))}
          {!list.length && (
            <Empty
              title={
                key
                  ? '没有匹配的方法'
                  : tab === '待确认'
                    ? '暂无待确认的方法'
                    : tab === '已搁置'
                      ? '暂无搁置的方法'
                      : '从你认可的作品提炼方法'
              }
            >
              <Btn onClick={() => go('works')}>选择优秀作品</Btn>
            </Empty>
          )}
        </>
      )}
    </div>
  );
}
