import type { Source } from '../../shared/contracts/editorial';
import { useApp } from '../../state/AppContext';
import { Material, useDesk, materialKind, date } from './shared';
import './research-bar.css';

export function PickEvidence({id}:{id:string}) {
  const {evidence,picks,togglePick}=useDesk();
  const key=id.replace(/^popular:/,'');
  const item=evidence.get(key);
  if (!item) return null;
  const chosen=picks.includes(key);
  return <button type="button" className="pick-evidence" aria-pressed={chosen}
    aria-label={'研究材料 '+item.title} onClick={e=>{e.stopPropagation();togglePick(key)}}>
    {chosen?'已加入':'加入研究'}
  </button>;
}

export function EvidenceRow({m}:{m:Source}) {
  return <div className="evidence-row"><Material m={m}/><PickEvidence id={m.id}/></div>;
}

function ReviewSelection(){
  const {picks,evidence,togglePick,launch,clearPicks,setPop}=useDesk();
  const chosen=picks.flatMap(key=>evidence.get(key)??[]);
  return <div className="scope-review">
    <strong>本次选材 · {chosen.length} 条可用</strong>
    {picks.map(key=>{
      const m=evidence.get(key);
      return <div className="scope-item" key={key}>
        <div>{m?.title||'已超出赛道或时间范围'}
          {m && <small>{[materialKind(m),m.author,date(m.date)].filter(Boolean).join(' · ')}</small>}
        </div>
        <button onClick={()=>togglePick(key)}>移除</button>
      </div>;
    })}
    <div className="scope-actions">
      <button onClick={()=>{clearPicks();setPop(null)}}>清空选择</button>
      <button disabled={!chosen.length||chosen.length!==picks.length} onClick={()=>
        launch({flowId:'A',researchIds:chosen.map(m=>m.id)})}>仅研究所选材料</button>
    </div>
  </div>;
}

export function ResearchBar({active,navigate}:{active:string;navigate?:(key:string)=>void}){
  const {picks,go,setIntelTab,setPop,t,desk,launch}=useDesk();
  const {setPage}=useApp();
  const latest=t?.runs.find(r=>r.flow.id==='A' && r.state!=='cancelled');
  const step=(key:string)=>{
    if(key==='sources') setPage('sources');
    else if(key==='today') latest && !latest.outputs.topics ? go('flows',latest.id) : go('today');
    else if (navigate) navigate(key);
    else {setIntelTab(key);go('intel')}
  };
  return <div className="research-line" role="group" aria-label="研究流程">
    {[['sources',desk.collection?.running?'抓取中':'抓取'],['accounts','账号分析'],['news','热点研究'],
      ['today',latest&&!latest.outputs.topics?'研究进度':'选题结果']].map(([key,name],i)=>
      <button type="button" key={key} data-current={active===key && (key!=='news'||!!navigate)}
        onClick={()=>step(key)}><small>0{i+1}</small>{name}</button>)}
    {picks.length ? <button type="button" className="scope-count" onClick={()=>
      setPop({title:'核对研究材料',node:<ReviewSelection/>})}>已选材料 · {picks.length}</button> :
      !navigate && <button className="scope-count" onClick={()=>launch({flowId:'A'})}>全赛道研究</button>}
  </div>;
}
