import {useState} from 'react';
import type {Method} from '../../shared/contracts/editorial';
import {Btn,Materials} from './shared';

const layers=['创作方法','业务依据','内部核查'];
export function KnowledgeLayers({methods,query}:{methods:Method[];query:string}){
 const [tab,choose]=useState(0)
 const notes=[
  '从这里选择叙述方式与结构。每篇可按实际需要取用，也可不选。',
  '原句只证明当事人的说法。用于新业务时另核实，不把对标账号的经历写成自己的经历。',
  '复核数字、归属和适用条件。听众不需要听到内部推算过程。'
 ]
 const matches=methods.filter(m=>m.enabled&&[m.title,m.fit,m.layers?.creative,m.layers?.verify,...m.quotes.map(q=>q.text),...Object.values(m.study?.cases??{})].join(' ').toLowerCase().includes(query))
 return <div className="stack">
   <div className="row wrap">{layers.map((v,i)=><Btn key={v} variant={tab===i?'chosen':''} onClick={()=>choose(i)}>{v}</Btn>)}</div>
   <p className="hint">{notes[tab]}</p>
   {!matches.length&&<p>没有匹配的方法</p>}
   <div className="study-cards">
    {matches.map(m=><details key={m.id+tab} open={!!query}>
     <summary>{m.title}</summary>
     {tab===0&&<><p className="prose">{m.layers?.creative||m.text}</p><p>{m.fit}</p></>}
     {tab===1&&<>{!m.quotes.length&&<p>此方法无本赛道引文。</p>}
      {m.quotes.map(q=><div key={q.id} className="study-note">
       <Materials ids={[q.id]}/><p className="study-quote">{q.text}</p><p>{m.study?.cases[q.id]}</p>
      </div>)}</>}
     {tab===2&&<p className="prose">{m.layers?.verify||'暂未设置核查项'}</p>}
    </details>)}
   </div>
 </div>
}
