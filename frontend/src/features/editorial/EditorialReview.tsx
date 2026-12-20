import {useState} from 'react';
import type {Run, Audit, Listening} from '../../shared/contracts/editorial';
import { Btn, Materials, useDesk, who } from './shared';
import { useCandidatePreview } from './Versions';
import './review.css';

function VersionsSideBySide({current,history}:{current:Run;history:Run[]}) {
  const {t} = useDesk();
  const [index,choose]=useState(0);
  const previous=history[index];
  const old=useCandidatePreview(t?.profile.id,previous.projectId,previous.candidate);
  const next=useCandidatePreview(t?.profile.id,current.projectId,current.candidate);
  const [side,setSide]=useState('两版');
  return <div className="stack revision-view">
    {history.length>1&&<label>对照版本<select value={index} onChange={e=>choose(Number(e.target.value))}>
      {history.map((v,i)=><option key={v.id} value={i}>第 {history.length-i} 版 · {v.outputs.form?.title||v.flow.name}</option>)}
    </select></label>}
    <div className="row wrap">{['两版','上一版','这一版'].map(v=><Btn key={v} variant={side===v?'chosen':''} onClick={()=>setSide(v)}>{v==='上一版'&&index>0?'仅看对照版':v}</Btn>)}</div>
    <div className="revision-pair">
      {side!=='这一版' && <section><h3>第 {history.length-index} 版</h3><p>{old?.error||old?.text||'正在读取…'}</p></section>}
      {side!=='上一版' && <section><h3>第 {history.length+1} 版 · {current.outputs.form?.title||'候选稿'}</h3><p>{next?.error||next?.text||'正在读取…'}</p></section>}
    </div>
    <Materials ids={current.works||[]}/>
  </div>
}
export function OldDraft({run}:{run:Run}){
  const {t,setPop}=useDesk();
  if(!run.candidate)return null;
  const list=t?.runs.filter(x=>x.projectId===run.projectId&&x.candidate)||[];
  const history=list.slice(list.findIndex(x=>x.id===run.id)+1);
  if(!history.length)return null;
  return <Btn onClick={()=>setPop({title:'同题两版对读',node:<VersionsSideBySide current={run} history={history}/>})}>{history.length>1?'对比历史版本':'对比上一版'}</Btn>
}
function Impression({value}:{value?:Listening}){
 if(!value)return null;
 return <div className="review-findings">
  <h4>只读正文时记住了什么</h4><p>{value.meaning}</p>
  {value.keep&&<><h4>建议保留</h4><blockquote>{value.keep}</blockquote></>}
  {value.cut&&<><h4>建议试删</h4><blockquote>{value.cut}</blockquote></>}
  <p>{value.why}</p>
 </div>
}
function AuditResult({value,points}:{value:Audit;points:string[]}){
 return <div className="review-findings">
  <b>{value.answer}</b>
  {value.coverage?.map((quote,i)=><div key={i}><h4>{points[i]}</h4><blockquote>{quote}</blockquote></div>)}
  <h4>事实与条件</h4><p>{value.facts}</p>
  <h4>口吻与人物</h4><p>{value.voice}</p>
  <h4>处理意见</h4><p>{value.feedback}</p>
 </div>
}
export function ReviewRecord({run}:{run:Run}){
 const result=run.outputs.audit?.audit;
 if(!run.reviewer)return null;
 const {form,judgment,evidence,idea,listen}=run.outputs;
 return <div className="audit-card">
  <span className="hint">写稿　{who(run.author||run.executor)}　·　审稿　{who(run.reviewer)}</span>
  {result&&<details open><summary>独立审稿通过 · {listen?'已盲读并复核原稿':(judgment?.points?.length||0)+' 项回答'}</summary>
    <Impression value={listen?.listening}/>
    <AuditResult value={result} points={judgment?.points||[]}/></details>}
  {run.returns?.map((item,i)=><details key={i}>
   <summary>第 {i+1} 次退回 · {run.flow.steps.find(s=>s.id===item.review.target)?.name}</summary>
   <Impression value={item.listening}/><AuditResult value={item.review} points={[]}/>
   <details><summary>当时送审的文案</summary><p className="prose">{item.body}</p></details>
  </details>)}
  {judgment&&<details open={!result}><summary>核心判断 · {form?.title||'待选形式'}</summary>
    {judgment.question&&<h4>{judgment.question}</h4>}<p>{judgment.text}</p>{judgment.points?.map(p=><p key={p}>{p}</p>)}
    <p>{form?.text}</p><p>{form?.check}</p><p>{idea?.check}</p>
    {!!judgment.checks?.length&&<details><summary>仅供编导核查</summary>{judgment.checks.map((x,i)=><p key={i}>{x}</p>)}</details>}
  </details>}
  {evidence&&<details><summary>原稿里哪些信息不能丢</summary>
   <p>{evidence.text}</p>{evidence.quotes?.map((q,i)=><blockquote key={i}>{q.text}</blockquote>)}
  </details>}
 </div>
}
export function ReviewDesk({run}:{run:Run}){
 const {submit}=useDesk();
 const [reading,record]=useState({meaning:'',keep:'',cut:'',why:''});
 const fields={meaning:'听完你记住了什么',keep:'保留的原句，可空',cut:'想删的原句，可空',why:'删掉后会损失什么，听感如何变化'};
 const [target,choose]=useState('');
 const [lines,update]=useState<string[]>([]);
 const [form,set]=useState({answer:'',facts:'',voice:'',feedback:''});
 const questions=run.outputs.judgment?.points||[];
 const labels={answer:'这篇实际回答了什么',facts:'原文、条件与反例',voice:'哪句话自然或失真',feedback:'保留理由或返工意见'};
 const manual=run.executor==='human'&&['queued','running'].includes(run.state)
 if(run.stepId==='listen')return <div className="stack">
   <p className="hint">先读正文，记录第一印象。提交后再对照原始材料。</p>
   <p className="review-body">{run.outputs.draft?.text||run.outputs.revise?.text}</p>
   {manual&&<>
    {(Object.keys(fields) as (keyof Listening)[]).map(k=><label key={k}>{fields[k]}<textarea rows={2} value={reading[k]} onChange={e=>record({...reading,[k]:e.target.value})}/></label>)}
    <Btn variant="primary" onClick={()=>void submit(run,{listening:reading})}>提交初读，核对原稿</Btn>
   </>}
 </div>;
 return <div className="stack">
  <p>{run.commission?.brief.decision||run.outputs.judgment?.question}</p>
  <Impression value={run.outputs.listen?.listening}/>
  {run.flow.version>=6&&<details><summary>仅供核实，不必在正文逐项作答</summary>
    {run.outputs.judgment?.checks?.map((c,i)=><p key={i}>{c}</p>)}
    {run.methods.map(m=><p key={m.id}>{m.layers?.verify||m.avoid}</p>)}
    <p>{run.commission?.facts}</p>
  </details>}
  <p className="hint">按原稿核对事实与口吻，可以只删不补。</p>
  <Materials run={run} ids={[...new Set([...(run.sources||[]),...(run.works||[])])]}/>
  <p className="review-body">{run.outputs.draft?.text||run.outputs.revise?.text}</p>
  {manual&&<><label>处理方式<select value={target} onChange={e=>choose(e.target.value)}><option value="">通过并保存候选稿</option>
  {run.flow.steps.slice(0,-1).filter(s=>s.id!=='listen').map(s=><option key={s.id} value={s.id}>退回 · {s.name}</option>)}</select></label>
  {(Object.keys(labels) as (keyof typeof labels)[]).map(k=><label key={k}>{labels[k]}<textarea rows={2} value={form[k]} onChange={e=>set({...form,[k]:e.target.value})}/></label>)}
  {!target&&questions.map((p,i)=><label key={i}>{p}<textarea placeholder="摘录稿中直接作答的原句" value={lines[i]||''} onChange={e=>{const a=lines.slice();a[i]=e.target.value;update(a)}}/></label>)}
  <Btn variant="primary" onClick={()=>void submit(run,{audit:{...form,verdict:target?'return':'pass',target,coverage:target?[]:lines}})}>{target?'提交退回意见':'审稿通过'}</Btn></>}
 </div>
}
export function ManualStage({run}:{run:Run}){
 const {submit,t}=useDesk();
 const [text,write]=useState(''),[title,setTitle]=useState(''),[extra,setExtra]=useState('')
 const [quotes,quote]=useState<Record<string,string>>({})
 const [question,ask]=useState(run.commission?.brief.decision||'')
 const step=run.stepId;
 const modern=step==='judgment'&&run.flow.version>=6
 const evidence=step==='evidence';
 return <div className="stack">
  <p>{run.flow.steps[run.index].instruction}</p>
  {modern&&<label>听众要解决的主要问题<input value={question} onChange={e=>ask(e.target.value)}/></label>}
  {step==='form'&&<label>内容形式<input value={title} onChange={e=>setTitle(e.target.value)}/></label>}
  <textarea rows={8} aria-label="本步内容" value={text} onChange={e=>write(e.target.value)}/>
  {evidence?run.works.map(id=><label key={id}>{t?.materials.find(m=>m.id===id)?.title} · 关键原句<textarea value={quotes[id]||''} onChange={e=>quote({...quotes,[id]:e.target.value})}/></label>):
  <label>{modern?'内部核查事项，每行一条，可空':step==='judgment'?'必答问题，每行一个':step==='form'?'另一种形式有什么局限':'这次写作做了什么取舍'}<textarea value={extra} onChange={e=>setExtra(e.target.value)}/></label>}
  <Btn variant="primary" onClick={()=>void submit(run,{title,text,check:modern?undefined:extra,question:modern?question:undefined,checks:modern?extra.split('\n').filter(Boolean):undefined,points:!modern&&step==='judgment'?extra.split('\n').filter(Boolean):undefined,quotes:evidence?run.works.map(id=>({id,text:quotes[id]||''})):undefined})}>提交本步</Btn>
 </div>
}
