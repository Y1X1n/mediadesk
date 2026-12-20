const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('playwright');
const { sandbox } = require('./director/workspace.cjs');

async function seed(app) {
  await app.api('hotspot.sources');
  const db = new DatabaseSync(path.join(app.workspace, 'mediadesk.db'));
  const now = new Date(Date.now() - 3600000).toISOString();
  try {
    db.prepare(`INSERT INTO news_items
      (id,feed_id,title,url,source_name,summary,category,published_at,fetched_at,is_bookmarked)
      VALUES('event','hotspot-douyin','周末读书会','https://www.douyin.com/hot/100','抖音热榜','','hotspot-douyin',?,?,0)`).run(now,now);
    for (const position of [9,3]) {
      const stamp = new Date(Date.now()-position*600000).toISOString();
      const sample = db.prepare("INSERT INTO feed_samples(feed_id,sampled_at) VALUES('hotspot-douyin',?)").run(stamp);
      db.prepare("INSERT INTO feed_positions(sample,item,position) VALUES(?,'event',?)").run(sample.lastInsertRowid,position);
    }
    db.prepare(`INSERT INTO channel_accounts
      (id, platform, handle_name, auth_mode, created_at, updated_at)
      VALUES ('local', 'douyin','山间书屋','douyin_open',?,?)`).run(now, now);
    db.prepare(`INSERT INTO tracked_creators
      (id, platform, name, created_at, updated_at)
      VALUES (?, 'douyin', ?, ?, ?)`).run('peer', '海边书店', now, now);
    db.prepare(`INSERT INTO tracked_creators
      (id, platform, name, created_at, updated_at)
      VALUES (?, 'douyin', ?, ?, ?)`).run('unused', '未选择的对标', now, now);
    const link = (n) => 'https://www.douyin.com/video/' + n;
    db.prepare(`INSERT INTO channel_works
      (id, channel_account_id, platform_item_id, title, url, published_at, views, likes, comments, collected_at, created_at, updated_at)
      VALUES ('self','local','7','书屋夜读会',?,?,4300,0,1,?,?,?)`).run(link(7), now, now, now, now);
    const peer = db.prepare(`INSERT INTO creator_works
      (id,creator_id,platform_item_id,title,url,published_at,views,likes,comments,collected_at,created_at,updated_at)
      VALUES (?, 'peer', ?, ?, ?, ?, NULL, ?, 4, ?, ?, ?)`);
    for (const n of [1, 2, 3]) {
      peer.run('work' + n, String(n), '海边阅读活动' + n, link(n), now, n === 1 ? 27 : n, now, now, now);
    }
    db.prepare(`INSERT INTO work_comments
      (id, creator_work_id, platform_item_id, comment_id, body, likes, published_at, collected_at)
      VALUES ('reply','work1','1','44','自习座位晚上还能订吗？',2,?,?)`).run(now, now);
  } finally {
    db.close();
  }
  const profile = { name: '图书零售', business: '独立书店', hours: 48, platforms: ['douyin'],
    accounts: ['creator:peer', 'channel:local'] };
  const write = (op, payload) => app.api(op, { requestId: randomUUID(), ...payload });
  const start = await write('editorial.profile', { profile });
  const { trackId } = start;
  const run = await write('workflow.start', { trackId, revision: start.revision,
    flowId: 'A', researchIds:['channel:self','news:event'], confirmed: true, executor: 'human' });
  const submit = async (r, output) => {
    const args = { trackId, runId: r.runId, stepId: r.stepId, executor: 'human' };
    const claim = await write('workflow.claim', { ...args, revision: r.revision });
    return write('workflow.submit', { ...args, revision: claim.revision, leaseId: claim.leaseId, output });
  };
  const f = { id: 'channel:self', observation: '询问能否晚上订座', question: '晚间开放到几点？', quote: '' };
  const topics = await submit(run, { text: '晚间预约需求', findings: [f] });
  await submit(topics, { text: '读者关心开放时段', topics: [{
    title: '自习座位可以订到几点？', business: '夜读', reason: '读者在问能否预约', angle: '最后一批入场时间', sources: [f.id],
  }] });
  const other = await write('editorial.profile', { profile: { ...profile, name: '另一赛道', accounts: [] } });
  return { trackId, otherId: other.trackId };
}

async function main() {
  const app = sandbox(path.resolve(process.argv[2]));
  let browser;
  try {
    const { origin } = await app.start();
    const { trackId, otherId } = await seed(app);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    const calls = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (req) => {
      if (req.url().endsWith('/api/call')) calls.push(req.postDataJSON().method);
    });
    await page.route('**/*', (r) => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort());
    const button = (name) => page.getByRole('button', { name, exact: true });
    const layout = async () => assert.ok(await page.evaluate(() =>
      document.body.scrollWidth <= innerWidth && !Array.from(document.querySelectorAll('.intelligence,.intel-accounts'))
        .some((v) => v.scrollWidth > v.clientWidth + 1)));
    for (const width of [1440, 780, 390]) {
      await page.setViewportSize({ width, height: 910 });
      await page.goto(origin + '/#intel?track=' + trackId);
      await page.reload();
      const rows = page.locator('.intel-account');
      await rows.first().waitFor();
      assert.equal(await rows.count(), 2);
      assert.ok((await rows.first().innerText()).includes('山间书屋'));
      assert.ok((await rows.last().innerText()).includes('暂无数据'));
      await layout();
      const shell = await page.getByTestId('workspace-nav').elementHandle();
      await page.getByLabel('来源筛选').selectOption('douyin');
      await button('管理对标账号').click();
      await page.getByTestId('page-creators').waitFor();
      assert.equal(await shell.evaluate(el => el.isConnected),true);
      assert.equal(await page.locator('.app-shell, .sidebar-nav, .md-topbar').count(),0);
      assert.equal(await page.getByTestId('nav-creators').getAttribute('aria-current'),'page');
      await page.locator('.creator-range button').last().click();
      await page.locator('.creator-item').filter({hasText:'海边书店'}).waitFor();
      await page.locator('.creator-range button').first().click();
      await page.locator('.creator-item').filter({hasText:'海边书店'}).click();
      await page.locator('.creator-scope').getByText(/已参与研究/).waitFor();
      if (width < 1000) {
        await button('返回账号列表').click();
        await page.getByLabel('搜索博主').waitFor();
      }
      if (width===1440) {
        await page.goBack();
        await button('管理对标账号').waitFor();
        await page.goForward();
        await page.getByTestId('page-creators').waitFor();
      }
      await button('返回情报中心').click();
      assert.equal(await page.getByLabel('来源筛选').inputValue(),'douyin');
      await page.getByLabel('来源筛选').selectOption('');
      await rows.last().locator('summary').click();
      await rows.last().getByText('海边阅读活动1', { exact: false }).first().click();
      const metrics = await page.locator('.intel-counters b').allTextContents();
      assert.deepEqual(metrics, ['—', '27', '4', '—']);
      assert.equal(await page.locator('.intel-response').count(),0);
      await button('关闭').click();
      await layout();
      await button('行业热点').click();
      await page.getByText('上升 6').waitFor();
      await button('研究材料 周末读书会').click();
      await button('账号新作').click();
      await button('研究材料 书屋夜读会').click();
      await button('已选材料 · 2').click();
      await button('仅研究所选材料').click();
      await page.getByText('仅研究以下 2 条材料').waitFor();
      await button('关闭').click();
      await button('已选材料 · 2').click();
      await button('清空选择').click();
      await button('行业热点').click();
      await page.getByLabel('热点排序').selectOption('rise');
      await button('资料搜索').click();
      await page.getByTestId('page-research').waitFor();
      await button('返回情报中心').click();
      assert.equal(await page.getByLabel('热点排序').inputValue(),'rise');
      await page.locator('.feed-panel summary').click();
      assert.equal(await page.locator('.feed-line').count(),1);
      await page.locator('.feed-line input').check();
      assert.equal(await button('只采集数据 · 1').isEnabled(),true);
      await layout();
      await button('账号新作').click();
      await page.getByLabel('作品排序').selectOption('likes');
      assert.match(await page.locator('.intelligence .source').first().innerText(),/海边阅读活动1/);
      await page.getByLabel('账号筛选').selectOption('channel:local');
      assert.equal(await page.locator('.intelligence .source').count(), 1);
      await page.locator('.feed-panel summary').click();
      assert.equal(await page.locator('.feed-line').count(),1);
      await page.locator('.feed-line input').check();
      await button('管理来源').click();
      await page.getByTestId('page-creators').waitFor();
      await button('返回情报中心').click();
      assert.equal(await page.getByLabel('账号筛选').inputValue(),'channel:local');
      assert.equal(await page.locator('.feed-line input').isChecked(),true);
      await page.locator('.feed-line input').uncheck();
      await button('同步本栏并研究').click();
      await page.getByText(/当前账号「山间书屋」/).waitFor();
      await button('关闭').click();
      await page.getByText('书屋夜读会', { exact: false }).first().click();
      assert.deepEqual(await page.locator('.intel-counters b').allTextContents(), ['4,300','0','1','—']);
      if(width===1440){
        await page.getByText('补录这条视频的原稿').click();
        await page.getByLabel('视频原稿').fill('本周五夜间开放到九点。');
        await button('保存原稿到当前赛道').click();
        await page.locator('dialog').waitFor({state:'hidden'});
        const view=await app.api('editorial.view',{trackId});
        assert.equal(view.research.rows.find(row=>row.id==='channel:self').text,'本周五夜间开放到九点。');
      }else{
        await page.getByText('本周五夜间开放到九点。').first().waitFor();
        await button('关闭').click();
      }
      await button('爆款视频').click();
      await page.getByText('海边阅读活动1', { exact: false }).first().waitFor();
      assert.equal(await button('评论需求').count(),0);
      assert.equal(await page.getByText('自习座位晚上还能订吗？').count(),0);
      const chosen = page.getByRole('region',{name:'海边书店'});
      const local = page.getByRole('region',{name:'山间书屋'});
      await chosen.getByRole('button',{name:'全选当前'}).click();
      await chosen.getByText('手选 · 已选 3 / 3').waitFor();
      await local.getByRole('checkbox').check();
      await local.getByText('手选 · 已选 1 / 1').waitFor();
      await page.getByLabel('账号筛选').selectOption('creator:peer');
      await page.getByLabel('搜索当前栏目').fill('活动3');
      await chosen.getByRole('button',{name:'取消当前'}).click();
      await chosen.getByText('手选 · 已选 2 / 3').waitFor();
      await page.reload();
      await button('爆款视频').click();
      await chosen.getByText('手选 · 已选 2 / 3').waitFor();
      await local.getByText('手选 · 已选 1 / 1').waitFor();
      await layout();
      for (const scope of [chosen,local]){
        await scope.getByRole('button',{name:'恢复推荐'}).click();
        await scope.getByText(/自动 · 已选/).waitFor();
      }
      await button('账号对比').click();
      await page.locator('.feed-panel summary').click();
      await page.locator('.feed-line input').first().check();
      await button('同步勾选来源并研究').click();
      await page.getByText(/勾选来源「抖音热榜」/).waitFor();
      await button('关闭').click();
      await page.locator('.feed-line input').first().uncheck();
      await button('同步并研究').click();
      const check = page.getByLabel(/读取每个已选抖音账号/);
      assert.equal(await check.count(),0);
      await button('关闭').click();
      await button('查看选题').click();
      await page.locator('.research-meta summary').click();
      await page.locator('.research-meta').getByText('晚间预约需求').waitFor();
      await page.locator('.research-meta').getByText(/指定材料研究/).waitFor();
      await page.getByText('查看本次实际取样').click();
      const evidence = page.locator('.research-evidence .source');
      assert.equal(await evidence.count(),2);
      assert.match((await evidence.allTextContents()).join(' '),/周末读书会/);
      assert.match((await evidence.allTextContents()).join(' '),/书屋夜读会/);
      await button('查看账号对比和最新情报').click();
      await button('设置每日研究').click();
      await page.getByLabel('每日研究执行者').selectOption('DSH');
      assert.equal(await button('授权每日研究').isDisabled(),true);
      await page.getByLabel(/每日研究前更新/).check();
      assert.equal(await check.count(), 0);
      await page.getByLabel(/每日研究前更新/).uncheck();
      assert.equal(await check.count(), 0);
    }
    await page.setViewportSize({ width: 1400, height: 880 });
    await page.goto(origin + '/#intel?track=' + otherId);
    await page.locator('.intel-brief').getByText('另一赛道').waitFor();
    await page.getByText('当前没有可对比的账号').waitFor();
    await button('管理对标账号').click();
    await page.locator('.creator-item').filter({hasText:'海边书店'}).click();
    await button('加入本赛道').click();
    await button('确认加入').click();
    await page.locator('.creator-scope').getByText(/已参与研究/).waitFor();
    await button('返回情报中心').click();
    await page.locator('.intel-account').getByText('海边书店',{exact:true}).first().waitFor();
    await button('导入上游清单').click();
    const input = page.getByLabel('选择上游文件');
    const file = ['一场夜读','未选书单'].map((title,i) => JSON.stringify({
      title, url:'https://www.douyin.com/video/'+(88+i), summary:'夜读简报', publishedAt:new Date(Date.now()-60000).toISOString()
    })).join('\n');
    await input.setInputFiles({name:'works.jsonl',mimeType:'application/json',buffer:Buffer.from(file)});
    await page.locator('.feed-options label').first().click();
    await button('导入已选 1 条').click();
    await page.locator('.intelligence .source').filter({hasText:'一场夜读'}).waitFor();
    assert.equal(await page.getByText('未选书单').count(),0);
    await page.getByLabel('搜索当前栏目').fill('夜读简报');
    await page.locator('.intelligence .source').click();
    await page.getByText('夜读简报').waitFor();
    await button('关闭').click();
    const updated = await app.api('editorial.view',{trackId:otherId});
    assert.equal(updated.track.runs.length,0);
    const old = await app.api('editorial.view',{trackId});
    assert.ok(!old.sources.some(s=>s.title==='一场夜读'));
    assert.match(old.track.runs[0].snapshot['news:event'].metric,/第 3 名.*第 9 名/);
    await page.goto(origin + '/#today?track=' + trackId);
    await page.locator('.research-meta summary').waitFor();
    await page.getByTestId('nav-selfmedia').click();
    await page.locator('.channel-card').getByText('抖音开放平台').waitFor();
    assert.equal(await page.locator('.channel-card').getByText(/采集作品|全量同步|编辑/).count(), 0);
    assert.equal(calls.filter((s) => ['workflow.start','editorial.sync','creators.syncWorks','portal.collect','analytics.syncAll','editorial.schedule'].includes(s)).length, 0);
    await page.locator('.workspace-tool').getByRole('button',{name:'研究材料 书屋夜读会'}).click();
    await page.locator('.workspace-tool .research-line').getByText('热点研究').click();
    await button('研究材料 周末读书会').click();
    await button('已选材料 · 2').click();
    await button('仅研究所选材料').click();
    await button('手动开始').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    const focused = (await app.api('editorial.view',{trackId})).track.runs[0];
    assert.equal(focused.executor,'human');
    assert.notEqual(focused.id,old.track.runs[0].id);
    assert.deepEqual(Object.keys(focused.snapshot).sort(),['channel:self','news:event']);
    await page.goto(origin + '/#intel?track=' + otherId);
    await page.locator('.intel-brief').getByText('另一赛道').waitFor();
    assert.equal(await page.locator('.intelligence .scope-count').count(),0);
    assert.deepEqual(errors, []);
    console.log('PASS 单一导航、赛道归属、浏览器返回、筛选与勾选保留、热榜趋势、来源范围、选择性导入、账号对比、空值显示、多账号自由选片、恢复推荐、停用评论、选题依据和开放平台保护');
  } finally {
    await browser?.close();
    await app.dispose();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
