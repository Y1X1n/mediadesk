const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {chromium}=require('playwright');
const {sandbox}=require('./director/workspace.cjs');
const sample=require('./director/sample.cjs');

function fixture(root) {
  const bin=path.join(root,'bin');
  fs.mkdirSync(bin);
  const responses={
    evidence:{text:'核对借阅时间',quotes:[]},
    judgment:{text:'确认本周安排',question:'哪天归还？',checks:['查阅公告']},
    form:{title:'问答',text:'工作人员解释',check:'保留日期'},
    match:{text:'选用现场观察',selection:{approach:'witness',picks:[],guides:{}}},
    idea:{ideas:sample.ideas,choice:0,check:'先说开放日'},
    outline:{parts:sample.parts.map(({quote,...part})=>({...part,sources:[]}))},
    draft:{text:sample.draft.text,check:'独立写作说明',uses:[]},
    listen:{listening:{meaning:'周五还书',keep:sample.draft.review.payoff,why:'保留时间'}},
    audit:{audit:{verdict:'pass',answer:'本周五可以归还',facts:'日期一致',voice:'提问自然',feedback:'保留适用范围'}},
  };
  fs.writeFileSync(path.join(bin,'codex'),`#!`+process.execPath+`
    const fs=require('node:fs');
    const root=process.env.HOME;
    const input=fs.readFileSync(0,'utf8');
    const task=JSON.parse(input.slice(input.indexOf('\\n')+1));
    const step=task.step.id;
    const replies=`+JSON.stringify(responses)+`;
    if(step==='listen'){
      if(task.packet.body!==replies.draft.text||input.includes('独立写作说明')||input.includes('测试图书馆'))process.exit(2);
    }
    if(step==='match'&&task.library.methods.length!==32)process.exit(3);
    fs.appendFileSync(root+'/trace',step+'\\n');
    const target=process.argv[process.argv.indexOf('--output-last-message')+1];
    if(step==='form'&&!fs.existsSync(root+'/retry')){
      fs.writeFileSync(root+'/retry','1');
      fs.writeFileSync(target,'invalid reply');
    }else{
      fs.writeFileSync(target,JSON.stringify(replies[step]));
    }
`,{mode:0o700});
}

async function main(){
  const app=sandbox(path.resolve(process.argv[2]),true);
  const root=path.dirname(app.workspace);
  fixture(root);
  const {origin}=await app.start();
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1360,height:900}});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const view=()=>app.api('editorial.view',{});
  try{
    assert.equal((await view()).mcp,false);
    assert.deepEqual((await view()).agents,['Codex']);
    await page.goto(origin);
    await page.getByTestId('desk-profile').click();
    await page.getByPlaceholder('例如，烘焙门店经营').fill('测试图书馆');
    await page.getByPlaceholder('为谁，提供什么服务或产品').fill('借阅服务');
    await click('建立赛道');
    await click('自建选题');
    await page.getByPlaceholder('写下具体题目').fill('本周哪天能还书');
    await click('存入选题库');
    await click('确认选题，开始编导');
    await page.getByLabel('本题补充事实').fill(sample.facts);
    await page.getByLabel('执行者').selectOption('Codex');
    assert.deepEqual(await page.getByRole('combobox',{name:/^审稿人/}).locator('option').allTextContents(),['Codex · 新会话独立审稿','我来审稿']);
    await click('授权 Codex 自动执行');
    await click('重试当前步骤');
    await page.getByText(/独立审稿通过/).first().waitFor({timeout:12000});
    const run=(await view()).track.runs[0];
    assert.equal(run.state,'completed');
    assert.ok(run.candidate);
    assert.equal((await app.api('script.read',run.projectId)).content,'');
    assert.deepEqual(fs.readFileSync(path.join(root,'trace'),'utf8').trim().split('\n'),
      ['evidence','judgment','form','form','match','idea','outline','draft','listen','audit']);
    assert.deepEqual(errors,[]);
    console.log('PASS single client, step retry, blind review and candidate isolation');
  }catch(e){
    console.log((await page.locator('body').innerText()).slice(-480),errors);
    throw e;
  }finally{await browser.close();await app.dispose();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
