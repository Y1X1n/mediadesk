// Verifies the actual workbench against Go + an isolated SQLite workspace.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function freePort() {
  const probe = http.createServer();
  await new Promise((done) => probe.listen(0, '127.0.0.1', done));
  const port = probe.address().port;
  await new Promise((done) => probe.close(done));
  return port;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'director-board-'));
  const workspace = path.join(tmp, 'workspace');
  const profile = path.join(tmp, 'profile');
  let child, browser, page;
  try {
    fs.mkdirSync(profile);
    fs.writeFileSync(path.join(profile,'bridge.json'),JSON.stringify({ port:await freePort(),token:'DirectorBoardFixtureOnly12345678901234567890' }));
    const port = await freePort();
    const origin = 'http://127.0.0.1:' + port;
    child = spawn(path.resolve(process.argv[2]), ['--serve','127.0.0.1:'+port], {
      stdio:'ignore',env:{PATH:process.env.PATH,HOME:tmp,TMPDIR:tmp,MEDIADESK_WORKSPACE:workspace,
        MEDIADESK_USER_DATA:profile,MEDIADESK_NO_UPDATE_CHECK:'1'},
    });
    const api = async (method,...args) => {
      const r=await fetch(origin+'/api/call',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({method,args})}).then(r=>r.json());
      assert.ok(r.ok,method+': '+r.error?.message);
      return r.data;
    };
    for (let i=0;;i++) {
      if (await fetch(origin+'/api/health').then(r=>r.ok).catch(()=>false)) break;
      if (i===60) throw Error('isolated app not ready');
      await new Promise(done=>setTimeout(done,100));
    }
    assert.equal((await api('settings.info')).engine.workspaceRoot,workspace);
    const a=await api('projects.create',{title:'有资料的口播项目',goal:'解释两个收音距离的差异'});
    const b=await api('projects.create',{title:'空白项目'});
    await api('script.save',a.id,{content:'已有主稿不动'});
    await api('radar.importText',{title:'候选吸音材料',text:'手头的逐字稿只说明这是一段候选材料，尚未定位任何拆解依据。还需要回看实际的使用场景。',url:'https://www.douyin.com/video/900004'});
    const quote='先听一遍房间的回音';
    const url='https://www.douyin.com/video/900001';
    const old={
      revision:0,
      topic:{question:'室内录音为何发空',audience:'初次练习的人',angle:'用同房间试录对比',signal:'两份独立试听记录都询问收音差异'},
      references:[{title:'馆内录音对照',url,why:'同一问题',text:'1\n00:00:03,500 --> 00:00:07,000\n'+quote+'，把音源向手机移近一些。再录一段，听到的变化用声音本身来说明。\n'}],
      beats:Array.from({length:4},()=>({move:'用两次同期声构成比较',quote,url})),
      facts:'在同一间房录了两组音频｜本次真实记录',
      draft:'这是旧编导草稿，不能改写',
    };
    let saved=await api('director.save',a.id,old,'approveStructure');
    assert.equal(saved.structureReady,true);
    const current=await api('director.board',a.id);
    await api('director.board',a.id,{action:'import_source',revision:current.revision,sourceUrl:url,sourceName:old.references[0].title,sourceText:old.references[0].text});
    browser=await chromium.launch({headless:true,channel:'chrome'});
    page=await browser.newPage({viewport:{width:1100,height:760}});
    page.setDefaultTimeout(6500);
    const errors=[];
    const unexpected=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const req=route.request();
      if (!req.url().startsWith(origin+'/')) {unexpected.push('external');return route.abort();}
      if (req.method()==='POST'&&req.url()===origin+'/api/call') {
        const m=req.postDataJSON().method;
        if (m==='director.generate'||m==='director.promote'||m==='script.save') unexpected.push(m);
      }
      return route.continue();
    });
    await page.goto(origin);
    await page.locator('.page-finder-trigger').click();
    await page.getByRole('combobox', { name: '搜索页面' }).fill('workspace');
    await page.locator('#finder-workspace').click();
    await page.getByTestId('open-director').click();
    const dlg=page.getByTestId('director-desk');
    const button=(name)=>dlg.getByRole('button',{name,exact:true});
    await dlg.getByLabel('项目',{exact:true}).selectOption(a.id);
    await button('复核历史拆解').waitFor();
    assert.equal(await dlg.locator('input,textarea').count(),0);
    await dlg.getByText('解释两个收音距离的差异',{exact:true}).waitFor();
    await button('素材').click();
    await dlg.getByText('馆内录音对照',{exact:true}).waitFor();
    await button('复核历史拆解').click();
    await dlg.getByText('结构可确认',{exact:true}).waitFor();
    await dlg.getByText('已选材料 · 馆内录音对照',{exact:true}).click();
    await dlg.getByText(/字幕 0:03.500/).waitFor();
    await button('确认结构').click();
    await dlg.getByText('结构已确认',{exact:true}).waitFor();
    await button('校验').click();
    await dlg.getByText('本次规则 · 4 / 15',{exact:true}).click();
    assert.equal(await dlg.getByText('一段只推进一件关键事',{exact:true}).count(),0); // Only selected rules are shown.
    await dlg.getByText('历史拆解 · 只读',{exact:true}).click();
    await dlg.getByText('用两次同期声构成比较',{exact:true}).first().waitFor();
    await dlg.getByText('历史编导草稿 · 只读',{exact:true}).click();
    await dlg.getByText('这是旧编导草稿，不能改写',{exact:true}).waitFor();
    await page.setViewportSize({width:680,height:700});
    const rect=await dlg.boundingBox();
    assert.ok(rect&&rect.x>=0&&rect.x+rect.width<=681);
    if(process.env.DIRECTOR_SCREEN) await dlg.screenshot({path:process.env.DIRECTOR_SCREEN});
    await page.setViewportSize({width:1100,height:760});
    const changed=saved.doc;
    changed.beats[0].move='这一条后来改了，未确认';
    await api('director.save',a.id,changed,'save');
    page.once('dialog', dialog => dialog.accept());
    await button('复核历史拆解').click();
    await dlg.getByRole('alert').getByText(/项目或素材已更新/).waitFor();
    await button('重新载入').click();
    await dlg.getByText('材料、目标或规则有变化，请重新整理',{exact:true}).waitFor();
    assert.equal(await button('确认结构').count(),0);
    await dlg.getByLabel('项目',{exact:true}).selectOption(b.id);
    await dlg.getByText('还没有可沿用的项目目标',{exact:true}).waitFor();
    assert.equal(await button('复核历史拆解').count(),0);
    await button('调整目标').click();
    await dlg.getByLabel('这条内容要解决的问题',{exact:true}).fill('先核对选题信号');
    await button('保存目标').click();
    await button('素材').click();
    await dlg.getByText('从素材库选择',{exact:true}).click();
    await dlg.getByLabel('素材关键词',{exact:true}).fill('吸音材料');
    await button('查找素材').click();
    await button('加入项目').click();
    await dlg.getByText('已选材料 · 已有正文，尚未拆解',{exact:true}).waitFor();
    await button('前往模型设置').waitFor();
    assert.equal(await button('复核历史拆解').count(),0);
    assert.equal(await button('分析对标与结构').count(),0);
    assert.equal(await button('确认结构').count(),0);
    assert.equal((await api('script.read',a.id)).content,'已有主稿不动');
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
    console.log('PASS: backend rule pack/state, real subtitle anchors, no per-field form, stale-revision rejection, no writing');
  } catch(err) {
    if(page) console.error((await page.locator('body').innerText()).slice(-2200));
    throw err;
  } finally {
    await browser?.close();
    if(child?.exitCode===null) {const done=once(child,'exit');child.kill();await done;}
    fs.rmSync(tmp,{force:true,recursive:true});
  }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
