// Requires a known v13 executable and the candidate; both run on generated data only.
const assert=require('node:assert/strict'),fs=require('node:fs'), os=require('node:os'),path=require('node:path'),http=require('node:http');
const {DatabaseSync}=require('node:sqlite'),{spawn}=require('node:child_process'),{once}=require('node:events');
const migrated=process.argv[4]==='--with-legacy-selection';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'archive-migration-fixture-')), workspace=path.join(root,'w'),profile=path.join(root,'u');
async function listen(fn){const s=http.createServer(fn);await new Promise(r=>s.listen(0,'127.0.0.1',r));return s}
const close=s=>new Promise(r=>s.close(r));
async function main(){
  let app,fake,origin, tryArchive=true;
  const stop=async()=>{if(app?.exitCode===null){const ended=once(app,'exit');app.kill();await ended;}app=null};
  const start=async(exe,ws=workspace)=>{
    const p=await listen();const port=p.address().port;await close(p);
    origin='http://127.0.0.1:'+port;app=spawn(exe,['--serve','127.0.0.1:'+port],{stdio:'ignore',
      env:{PATH:process.env.PATH,HOME:root,TMPDIR:root,MEDIADESK_WORKSPACE:ws,MEDIADESK_USER_DATA:profile,MEDIADESK_NO_UPDATE_CHECK:'1'}});
    for(let i=0;;i++){if(await fetch(origin+'/api/health').then(r=>r.ok).catch(()=>false))break;if(i>60)throw Error('startup');await new Promise(r=>setTimeout(r,50));}
  };
  const invoke=async(method,...args)=>fetch(origin+'/api/call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,args})}).then(r=>r.json());
  const api=async(method,...args)=>{const r=await invoke(method,...args);assert.ok(r.ok,method+': '+r.error?.message);return r.data};
  const withDB=f=>{const db=new DatabaseSync(path.join(workspace,'mediadesk.db'));try{return f(db)}finally{db.close()}};
  const urls={A:'https://www.douyin.com/video/111001',B:'https://www.douyin.com/video/111002',C:'https://www.douyin.com/video/111003'};
  const marks={A:'合成标记 A CURRENT77',B:'合成标记 B ARCHIVED88',C:'合成标记 C OTHER99'};
  const signal='先问这条合成素材的讲述顺序';
  const clip=(marker)=>'1\n00:00:09,000 --> 00:00:14,000\n'+marker+'。这里有一段可以定位的示范。用这段合成资料验证是否进入新的分析上下文。\n';
  const reqs=[];
  expectFile(process.argv[2]);expectFile(process.argv[3]);
  try{
    fs.mkdirSync(profile);
    const br=await listen();fs.writeFileSync(path.join(profile,'bridge.json'),JSON.stringify({port:br.address().port,token:'synthetic-only-20261213-archival'}));await close(br);
    await start(process.argv[2]);let info=(await api('settings.info')).engine;
    assert.equal(info.workspaceRoot,workspace);assert.equal(info.schemaVersion,13);
    const p=(await api('projects.create',{title:'保留老拆解的项目',goal:'用我现在的资料整理一条结构'})).id;
    const q=(await api('projects.create',{title:'另一个未选的项目',goal:'只作隔离样本'})).id;
    const original='这份合成主稿应完整保留，不被覆盖。';
    await api('script.save',p,{content:original});
    withDB(db=>{
      const ref=db.prepare("INSERT INTO references_items(id,source,url,title,observed_at,created_at,updated_at,platform,content_text,deep_breakdown_json) VALUES(?,?,?,?,'2026-01-01','2026-01-01','2026-01-01','douyin',?,?)");
      ref.run('current-A','manual',urls.A,'本项目新选素材 A',clip(marks.A),null);
      ref.run('archived-B','laowangba',urls.B,'退休预置素材 B',clip(marks.B),JSON.stringify({summary:'保留的旧拆解标记'}));
      db.prepare("UPDATE projects SET source_ref_id=? WHERE id=?").run('archived-B',p);
      db.exec("INSERT INTO tracked_creators(id,platform,name,created_at,updated_at) VALUES('douyin:not-picked','douyin','未选账号','2026-01-01','2026-01-01')");
      db.prepare("INSERT INTO creator_works(id,creator_id,title,url,created_at,updated_at,transcript) VALUES('unpicked-C','douyin:not-picked','无授权来源',?,'2026-01-01','2026-01-01',?)").run(urls.C,clip(marks.C));
    });
    const old={
      revision:0, topic:{question:signal,audience:'试用资料的读者',angle:'说明先后顺序',signal},
      references:[{title:'退休预置素材 B',url:urls.B,why:'旧拆解所用参考，需保留',text:clip(marks.B)}],
      beats:Array.from({length:4},()=>({move:'描述片段里确实出现的动作',quote:marks.B,url:urls.B})),
      facts:'只用了生成的练习数据｜测试记录',
      draft:'旧编导备用稿文字。'
    };
    const prior=await api('director.save',p,old,'approveStructure');
    assert.equal(prior.structureReady,true);
    await api('director.save',q,{...old,revision:0,references:[{title:'另一个项目的旧副本',url:urls.C,why:'只留历史',text:clip(marks.C)}],beats:old.beats.map(b=>({...b,url:urls.C,quote:marks.C}))},'save');
    if(migrated) withDB(db=>db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,'2026-01-01')")
      .run('director.outline.board.'+p,JSON.stringify({selected:['ref:current-A','ref:archived-B']})));
    fake=await listen(async(req,res)=>{
      const raw=Buffer.concat(await Array.fromAsync(req)).toString();
      const user=JSON.parse(raw).messages.find(x=>x.role==='user')?.content||'';
      const marksOnWire=Object.fromEntries(Object.entries(marks).map(([k,v])=>[k,user.includes(v)]));
      const legacy=user.includes('sourcesByUrl');
      reqs.push({legacy,...marksOnWire});
      const sid=tryArchive?'reference:1':'ref:current-A', mark=tryArchive?marks.B:marks.A;
      const result=legacy?{beats:old.beats}:{
        assessments:[{sourceId:sid,decision:'recommend',reason:'这段文字可作为参考候选',evidenceIds:['q']}],
        plan:{ruleIds:['kawakami-2018.reference-function'],
          evidence:[{id:'s',sourceId:'signal',role:'signal',quote:signal},{id:'q',sourceId:sid,role:'pattern',quote:mark}],
          patterns:[{id:'p',code:'process',anchorIds:['q']}],
          beats:[{id:'a',code:'question',evidenceIds:['s']},{id:'b',code:'process',patternId:'p',dependsOn:['a'],evidenceIds:['q']}]},
      };
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(result)}}]}));
    });
    await api('settings.saveCustomProviders',[{id:'fixture',name:'本地替身',baseUrl:'http://127.0.0.1:'+fake.address().port,modelIds:['fixture']}]);
    await api('settings.saveKey',{providerId:'fixture',key:'nonsecret-fixture-only'});
    await api('settings.saveDefaults',{utility:{provider:'fixture',id:'fixture'},chat:{provider:'fixture',id:'fixture'}});
    assert.equal((await api('script.read',p)).content,original);
    await stop();
    const backup = path.join(root,'v13-backup');
    fs.cpSync(workspace,backup,{recursive:true});
    await start(process.argv[3]);info=(await api('settings.info')).engine;
    assert.equal(info.workspaceRoot,workspace);assert.equal(info.schemaVersion,21);
    const migratedRow=withDB(db=>db.prepare('select state_json from director_workspaces where project_id=?').get(p));
    assert.equal(!!migratedRow,migrated);
    if(migrated) assert.match(migratedRow.state_json,/ref:archived-B/);
    await stop();await start(process.argv[3]);
    const cand=(await api('director.candidates',{keyword:'',platform:'douyin'})).map(x=>x.id);
    assert.deepEqual(cand,['ref:current-A']);
    assert.equal((await api('director.get',p)).doc.draft,old.draft);
    assert.equal((await api('radar.get','archived-B')).deepBreakdown.summary,'保留的旧拆解标记');
    let v=await api('director.board',p);
    if(!migrated) v=await api('director.board',p,{action:'add_source',revision:v.revision,sourceId:'ref:current-A'});
    assert.ok(v.legacyBeats.some(b=>b.quote===marks.B));
    assert.ok(v.materials.every(m=>m.id!=='reference:1'));
    if(migrated) assert.equal(v.materials.find(m=>m.id==='ref:archived-B').status,'已隐藏或移除');
    v=await api('director.board',p,{action:'organize',revision:v.revision});
    assert.equal(v.state,'need_evidence');
    assert.ok(v.beats.every(b=>b.evidence.every(e=>!e.quote.includes(marks.B))));
    const gen=kind=>invoke('director.generate',p,{revision:prior.doc.revision,kind});
    for(const kind of ['structure','draft']) assert.equal((await gen(kind)).ok,false);
    assert.equal(reqs.length,0);
    const run=()=>invoke('director.board',p,{action:'analyze',revision:v.revision,destination:v.analysisTarget.proof});
    assert.equal((await run()).ok,false);
    assert.equal((await api('director.board',p)).revision,v.revision);
    tryArchive=false;
    const analysis=await run();
    assert.equal(analysis.ok,true,JSON.stringify(analysis.error));
    assert.equal(analysis.data.state,'ready_for_structure_review');
    assert.equal((await api('director.board',p,{action:'confirm',revision:analysis.data.revision})).state,'confirmed');
    assert.deepEqual(reqs,Array(2).fill({legacy:false,A:true,B:false,C:false}));
    assert.equal((await api('script.read',p)).content,original);
    await stop();await start(process.argv[2],backup);
    const restored=(await api('settings.info')).engine;
    assert.equal(restored.schemaVersion,13);
    assert.equal(restored.workspaceRoot,backup);
    assert.equal((await api('script.read',p)).content,original);
    assert.equal((await api('director.get',p)).doc.draft,old.draft);
    console.log('PASS: v13→v16, '+(migrated?'migrated selections':'ordinary v13')+', archive read-only, only A in model input, current confirmation, v13 recovery');
  }finally{await stop();if(fake)await close(fake);fs.rmSync(root,{recursive:true,force:true});}
}
function expectFile(pathname){assert.ok(fs.statSync(pathname).isFile());}
main().catch(e=>{console.error(e);process.exitCode=1;});
