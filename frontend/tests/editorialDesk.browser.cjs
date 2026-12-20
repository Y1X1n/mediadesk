const example = require('./director/sample.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { sandbox, freePort } = require('./director/workspace.cjs');
async function connect(app) {
  const port = await freePort();
  const info = await app.api('settings.saveMcp', { enabled: true, port });
  assert.equal(info.actualPort, port);
  const keys = JSON.parse(
    fs.readFileSync(path.resolve(app.workspace, '../profile/secrets.json'), 'utf8'),
  );
  const token = keys.entries['mcp-token'].key;
  return async (name, args) => {
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const { result } = await response.json();
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
}

async function main() {
  const app = sandbox(path.resolve(process.argv[2]));
  const started = await app.start();
  console.log('startup', performance.now() - started.started, 'ms, schema', started.schema);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  const errors = [];
  page.on('pageerror', (e) => {
    console.log(e);
    errors.push(e.message);
  });
  page.setDefaultTimeout(4000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const shot = async (file) => {
    if (process.env.DESK_ARTIFACTS)
      await page.screenshot({ path: path.join(process.env.DESK_ARTIFACTS, file + '.png') });
  };
  const view = async () => (await app.api('editorial.view', {})).track;
  try {
    const mcp = await connect(app);
    assert.equal((await mcp('list_workflows', {})).length, 5);
    await page.goto(started.origin);
    await page.getByTestId('desk-profile').click();
    await page.getByPlaceholder('例如，烘焙门店经营').fill('测试图书馆');
    await page.getByPlaceholder('为谁，提供什么服务或产品').fill('图书借还服务');
    await shot('start');
    await button('建立赛道').click();
    await button('自建选题').waitFor();
    const trackId = (await view()).profile.id;
    const write = async (method, opts) =>
      app.api(method, {
        trackId,
        revision: (await view()).revision,
        requestId: crypto.randomUUID(),
        ...opts,
      });
    for (const m of example.materials) {
      await write('editorial.source', {
        source: {
          kind: 'works',
          title: '测试第 ' + m.number + ' 条 · ' + m.title,
          text: m.quote,
          platform: 'own',
        },
      });
    }
    const a = await write('workflow.start', { flowId: 'A', executor: 'DSH' });
    async function step(r, executor, output) {
      const params = {
        executor,
        runId: r.runId,
        trackId,
        revision: r.revision,
        stepId: r.stepId,
        requestId: crypto.randomUUID(),
      };
      const got = await mcp('claim_workflow_step', params);
      const args = { ...params, revision: got.revision, leaseId: got.leaseId };
      const task = await mcp('read_workflow', args);
      assert.equal(task.step.id, r.stepId);
      if (['listen','audit'].includes(r.stepId)) {
        if(r.stepId==='listen'){
          assert.equal(task.topic,undefined);
          assert.equal(task.commission,undefined);
          assert.equal(task.materials.length,0);
          assert.deepEqual(Object.keys(task.packet),['body']);
        }else{
          assert.equal(task.materials.length,2);
          assert.ok(task.packet.listening);
        }
        assert.deepEqual(task.outputs,{});
        assert.equal(task.packet.body,example.draft.text);
        assert.equal(task.practice,undefined);
        assert.equal(task.methods,null);
      } else if (['evidence','judgment','form'].includes(r.stepId)) {
        assert.equal(task.methods,null);
        assert.ok(task.practice.questions.length);
      } else {
      const expected = {
        research: ['55', '62'],
        topics: ['01', '65'],
        idea: ['55', '27'],
        outline: ['27', '67'],
        draft: ['67', '75'],
        revise: ['23', '58'],
      };
      assert.deepEqual(
        task.guides.map((g) => g.number),
        expected[r.stepId],
      );
      assert(task.guides.every((g) => g.advice && (['idea','outline','draft'].includes(r.stepId)?!g.check:g.check) && !g.example));
      assert.equal(task.catalog, undefined);
      assert.equal(task.practice.version, 1);
      assert.ok(task.practice.questions.length >= 2);
      if (executor === 'Codex') {
        assert.equal(task.commission.facts, example.facts);
        assert.equal(task.commission.brief.position, example.position);
        assert.equal(task.commission.brief.approach, example.approach);
        assert.equal(task.commission.findings.length, 2);
        assert.deepEqual(
          task.commission.findings.map((f) => f.id),
          sources.slice(0, 2),
        );
        assert.equal(task.practice.options.length, 1);
        assert.equal(task.practice.options[0].id, example.approach);
        assert.equal(task.materials.length, 2);
        assert.equal(task.topic.brief, undefined);
        if (task.step.id === 'outline')
          assert.equal(task.outputs.idea.ideas[0].speaker, example.ideas[0].speaker);
        if (task.step.id === 'draft')
          assert.equal(task.outputs.outline.parts[0].basis, example.parts[0].basis);
      }
      }
      const submit = { ...args, output, requestId: crypto.randomUUID() };
      const res = await mcp('submit_workflow_step', submit);
      assert.deepEqual(await mcp('submit_workflow_step', submit), res);
      return res;
    }
    const sources = (await view()).materials.map((v) => v.id).reverse();
    const analysis = await step(a, 'DSH', {
      text: example.report,
      findings: example.materials.map(({ observation, question, quote }, i) => ({
        id: sources[i],
        observation,
        question,
        quote,
      })),
    });
    const topics = example.topics.map(({ numbers, ...t }) => ({
      ...t,
      sources: numbers.map((n) => sources[example.materials.findIndex((m) => m.number === n)]),
    }));
    const report = await step(analysis, 'DSH', { topics });
    assert.equal(report.state, 'waiting_decision');
    await page.reload();
    await page.locator('.intro h2').waitFor();
    await page.getByText(example.topics[0].brief.audience).waitFor();
    await shot('topics');
    await page.getByText('材料观察与追问 · 2').click();
    await page.getByText(example.materials[0].question, { exact: false }).waitFor();
    await shot('observations');
    await page.locator('.feature .scroll').evaluate((el) => (el.scrollTop = 0));
    await page.setViewportSize({ width: 395, height: 820 });
    await page.locator('.choice').first().click();
    await page.locator('.feature').waitFor();
    await shot('mobile');
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.locator('footer').getByText('收藏', { exact: true }).click();
    await button('已收藏').waitFor();
    assert.equal((await app.api('projects.list')).length, 0);
    await button('确认选题，开始编导').click();
    await page.getByLabel('本题补充事实').fill(example.facts);
    await page.getByText('定题内容 · 可直接修改').click();
    await page.getByLabel('我们的判断').fill(example.position);
    await page.getByLabel('这次怎么讲').selectOption(example.approach);
    await page.locator('dialog').evaluate((el) => (el.scrollTop = 0));
    await shot('confirmation');
    await page.getByLabel('执行者').selectOption('Codex');
    const matching = page.getByLabel('根据选题自动匹配编导方法');
    assert.equal(await matching.isChecked(),true);
    await matching.uncheck();
    await page.getByLabel('写到哪里').selectOption('idea');
    await button('交给 Codex 领取').click();
    await page.locator('.briefs').waitFor();
    const r = (await view()).runs[0];
    const basis=await step({runId:r.id,...r},'Codex',{text:'借阅期限先看日期',quotes:[]});
    const form=await step(basis,'Codex',{text:'还书时间以公告为准',question:'哪天归还？',checks:['核对开馆日期']});
    const ideas=await step(form,'Codex',{title:'问答',text:'跟着日期追问',check:'先讲开放日'});
    await step(ideas,'Codex',{ideas:example.ideas,choice:0,check:'说明归还期限'});
    await button('继续编导').waitFor();
    await shot('brief');
    await button('继续编导').click();
    await page.getByText('组织结构', { exact: true }).first().waitFor();
    const outline = (await view()).runs[0];
    const draft = await step({ ...outline, runId: outline.id }, 'Codex', {
      parts: example.parts.map(({ quote, ...part }) => ({ ...part, sources: [sources[0]] })),
    });
    const body = example.draft.text;
    const {review,...submission}=example.draft;
    const listening=await step(draft,'Codex',submission);
    assert.equal(listening.stepId,'listen');
    assert.ok(!listening.candidate);
    const audit=await step(listening,'Codex',{listening:{meaning:'周五还书',keep:review.payoff,why:'明确归还时间'}});
    assert.equal(audit.stepId,'audit');
    assert.ok(!audit.candidate);
    const done=await step(audit,'Codex',{audit:{verdict:'pass',answer:'周五归还',facts:review.facts,voice:review.voice,feedback:'保留时间和范围'}});
    assert.equal(done.state, 'completed');
    assert.equal((await app.api('script.read', r.projectId)).content, '');
    await page.getByText(/独立审稿通过/).first().waitFor();
    await page.waitForFunction(
      (expected) => document.querySelector('[aria-label="候选稿正文"]')?.value === expected,
      body,
    );
    await shot('review');
    await button('比较候选稿').click();
    await button('应用到主稿').click();
    await button('定稿入库').waitFor();
    const area = page.getByTestId('script-editor');
    await page.waitForFunction(() =>
      document.querySelector('#script-draft')?.value.includes('本周借阅的书'),
    );
    await area.focus();
    await area.evaluate((e) => {
      const start = e.value.indexOf('本周借阅的书');
      e.setSelectionRange(start, start + '本周借阅的书，可以周五归还。'.length);
      e.dispatchEvent(new Event('select', { bubbles: true }));
    });
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowRight');
    await button('只改选区').waitFor();
    await shot('editor');
    await button('只改选区').click();
    await page.getByLabel('本次修改要求').fill('只改这一句');
    await button('手动开始').click();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await page.getByLabel('只改这一句').fill('周五可以还本周借的书。');
    await button('保存修改建议').click();
    await button('比较候选稿').click();
    await button('应用到主稿').click();
    await button('定稿入库').click();
    await button('基于此稿再改').waitFor();
    const expected = body.replace(
      '本周借阅的书，可以周五归还。',
      '周五可以还本周借的书。',
    );
    assert.equal((await app.api('script.read', r.projectId)).content, expected);
    const {catalog} = await app.api('editorial.view', {});
    const library = path.join(app.workspace,'.mediadesk-private');
    fs.mkdirSync(library,{recursive:true});
    fs.writeFileSync(path.join(library,'library.json'),JSON.stringify({
      ...catalog,schema:1,author:'测试图书馆',series:'借阅练习',example,
    }));
    const again = await app.start();
    assert.equal((await app.api('editorial.view', {})).isolation.privateLibrary, true);
    await page.goto(again.origin);
    await page.getByTestId('desk-scripts').click();
    await page.locator('.listing').first().click();
    await button('基于此稿再改').waitFor();
    assert.equal((await app.api('script.read', r.projectId)).content, expected);
    await page.goto(again.origin + '/#case');
    await page.reload();
    const examplePage = page.getByRole('dialog', { name: '测试图书馆 · 编导实案' });
    await examplePage.waitFor();
    for (const name of ['读原稿', '选题分析', '确认选题', '构思与结构', '完整文案']) {
      await examplePage.locator('nav').getByRole('button', { name, exact: true }).click();
      await shot('case-' + name);
    }
    assert.equal(await examplePage.locator('p.prose').textContent(), body);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await examplePage.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await examplePage.getByRole('button', { name: '关闭' }).click();
    assert.equal((await view()).runs.length, 3);
    assert.equal(errors.length, 0);
    console.log('MCP and manual handoff, selection edit, restart passed');
  } catch (e) {
    await shot('failed');
    console.log((await page.locator('body').innerText()).slice(-440));
    throw e;
  } finally {
    await browser.close();
    await app.dispose();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
