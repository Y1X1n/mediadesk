const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { sandbox } = require('./director/workspace.cjs');
const { title, goal, examples, saveReviewedHistory } = require('./director/recording.cjs');

async function main() {
  const app = sandbox(path.resolve(process.argv[2] || 'build/director/candidate'));
  const out = path.resolve('build/director/writing');
  fs.mkdirSync(out, { recursive: true });
  let browser, page;
  const errors = [];
  try {
    const { origin } = await app.start();
    const id = (await app.api('projects.create', { title, goal })).id;
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
    page = await browser.newPage({ viewport: { width: 1366, height: 890 } });
    page.setDefaultTimeout(7000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const r = route.request();
      if (!r.url().startsWith(origin + '/') || (r.url() === origin + '/api/call' && r.postDataJSON().method === 'director.compose')) {
        errors.push('Unexpected send');
        return route.abort();
      }
      return route.continue();
    });
    const test = name => page.getByTestId(name);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    const shot = async name => {
      await page.locator('.toast:visible').first().waitFor({ state: 'hidden' });
      await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
    };
    await page.goto(origin);
    await page.locator('.page-finder-trigger').click();
    await page.getByRole('combobox', { name: '搜索页面' }).fill('workspace');
    await page.locator('#finder-workspace').click();
    await test('project-next').getByText('找对标').waitFor();
    await test('project-next').click();
    await page.getByLabel('当前项目素材').waitFor();
    await click('返回工作台');
    await saveReviewedHistory(app.api, id);
    const [sourceName, sourceText, sourceUrl] = examples[0];
    const board = await app.api('director.board', id);
    await app.api('director.board', id, { action: 'import_source', revision: board.revision, sourceName, sourceText, sourceUrl });
    await test('open-director').click();
    await click('复核历史拆解');
    const notebook = test('project-notebook');
    await click('添加笔记');
    await page.getByLabel(/说话人或出处/).fill('现场录音');
    const quote='第一次手机放在窗台。';
    await page.getByLabel('笔记内容').fill(quote);
    await click('保存到项目');
    await notebook.getByText(quote, {exact:true}).waitFor();
    await click('确认结构');
    await click('去主稿');
    await page.getByRole('region', { name: '已确认的编导结构' }).waitFor();
    assert.equal(await test('script-editor').inputValue(), '');
    await test('studio-generate-variants').click();
    const modal = test('composition-dialog');
    await modal.getByText('前往模型设置').waitFor();
    assert.equal(await test('compose-send').count(), 0);
    await page.keyboard.press('Escape');
    await app.api('settings.saveDefaults', { chat: { provider: 'deepseek', id: 'deepseek-chat' } });
    await app.api('settings.saveKey', { providerId: 'deepseek', key: 'not-for-network-use' });
    await click('项目工作台');
    await test('project-next').getByText('按结构起稿').waitFor();
    await shot('project');
    await test('project-next').click();
    await test('compose-send').getByText('发送并生成初稿').waitFor();
    assert.equal(await modal.locator('ol li').count(), 4);
    assert.match(await modal.innerText(), /api.deepseek.com/);
    assert.equal(await modal.getByLabel(/补充本人材料/).inputValue(),'');
    await modal.getByLabel('从项目加入本人原话').selectOption({index:1});
    assert.ok((await modal.getByLabel(/补充本人材料/).inputValue()).includes(quote));
    await modal.getByLabel(/补充本人材料/).fill('两次录音用同一部手机，第一次距话筒一米，第二次二十厘米。');
    await modal.getByText(/本次补充的本人材料/).waitFor();
    await shot('draft');
    await click('试写开场');
    await test('compose-send').getByText('发送并生成三句开场').waitFor();
    assert.doesNotMatch(await modal.innerText(), /本次补充的本人材料/);
    await page.keyboard.press('Escape');
    assert.equal((await app.api('script.read', id)).content, '');
    const text = '听听这两段录音。\n\n我只挪动了手机的位置。';
    await test('script-editor').fill(text);
    await test('script-editor').press('Control+s');
    await test('version-list').locator('button').first().waitFor();
    await test('studio-audit').click();
    await test('compose-send').getByText('发送并开始审稿').waitFor();
    assert.match(await modal.innerText(), /已保存主稿/);
    await modal.getByRole('button', { name: '改写 3 版', exact: true }).click();
    await test('compose-send').getByText('发送并生成三个版本').waitFor();
    await page.keyboard.press('Escape');
    await shot('studio');
    await app.api('publish.createRecord', { projectId: id, platform: 'douyin', status: 'published', metrics: { views: 110, likes: 4 } });
    await click('项目工作台');
    await test('project-next').getByText('查看复盘').waitFor();
    await test('project-next').click();
    await test('review-sequel').click();
    await test('compose-send').getByText('发送并生成三个选题').waitFor();
    assert.match(await modal.innerText(), /表现指标/);
    assert.doesNotMatch(await modal.innerText(), /已保存主稿/);
    assert.equal((await app.api('script.read', id)).content, text);
    await page.setViewportSize({ width: 480, height: 720 });
    const rect = await modal.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 481);
    await shot('sequel');
    assert.deepEqual(errors, []);
    fs.rmSync(path.join(out, 'failure.png'), { force: true });
    console.log('PASS: project actions, confirmed empty draft, openings, audit, variants and publication review, no sends');
  } catch (e) {
    if (page) {
      console.error((await page.locator('body').innerText()).slice(-740));
      await page.screenshot({ path: path.join(out, 'failure.png') });
    }
    throw e;
  } finally {
    await browser?.close();
    await app.dispose();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
