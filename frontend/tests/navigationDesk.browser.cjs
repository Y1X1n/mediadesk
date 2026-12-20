const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { sandbox } = require('./director/workspace.cjs');

const sections = {
  today: '今天从哪些材料开始？',
  topics: '把值得写的题目留在这里',
  editor: '从一个题目开始',
  scripts: '这里保存每个题目的文案和版本',
  intel: '行业热点',
  works: '哪些作品值得反复读？',
  methods: '通用文案方法',
  profile: '建立赛道',
  flows: '尚未发起工作流',
  options: '每日选题研究',
};

async function main() {
  const app = sandbox(path.resolve(process.argv[2]));
  const { origin } = await app.start();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const calls = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (req) => {
    if (req.url().endsWith('/api/call')) calls.push(req.postDataJSON().method);
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const view = () => app.api('editorial.view', {});
  const nav = async (key) => {
    if (page.viewportSize().width <= 740) await button('展开导航').click();
    const item = page.getByTestId('desk-' + key);
    await item.click();
    assert.equal(await item.getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('.crumb b').textContent(), await item.getAttribute('title'));
    await page.locator('.surface').getByText(sections[key], { exact: true }).waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
  };
  const prompt = page.getByRole('dialog', { name: '设置业务归属' });
  const cancel = async () => {
    await prompt.getByRole('button', { name: '关闭' }).click();
    await prompt.waitFor({ state: 'hidden' });
  };
  try {
    await page.goto(origin);
    await page.getByText(sections.today, { exact: true }).waitFor();
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const key of Object.keys(sections)) await nav(key);
    }
    const panelStart = calls.length;
    for (const key of ['home','selfmedia','creators','sources']) {
      await page.getByTestId('nav-' + key).click();
      await page.getByTestId('page-' + key).waitFor();
    }
    const capture = page.getByTestId('page-sources');
    await capture.getByText('数据源与授权', {exact:true}).click();
    await capture.getByText('按来源抓取', {exact:true}).click();
    await capture.getByText('抓取记录', {exact:true}).click();
    await page.getByTestId('page-tasks').waitFor();
    const panelCalls = calls.splice(panelStart);
    assert.deepEqual(panelCalls.filter(v => /^(editorial|workflow)\./.test(v)
      && !['editorial.view','workflow.get'].includes(v)), []);
    await nav('methods');
    assert.equal(await page.locator('details.reading').count(), 77);
    await page.getByLabel('检索当前分类').fill('62');
    await page
      .locator('details.reading')
      .filter({ hasText: '按读者要办的事重排材料' })
      .locator('summary')
      .click();
    await page.getByText('素材之间要能共同回答一个问题。', { exact: true }).waitFor();
    const fresh = await view();
    assert.equal(fresh.isolation.privateLibrary, false);
    assert.equal(fresh.catalog.example, undefined);
    assert.equal(fresh.catalog.foundation.monologues.length, 0);
    assert.equal(fresh.catalog.foundation.episodes.length, 0);
    await page.getByText('通用编导方法', {exact:true}).click();
    assert.equal(await page.locator('details.reading').count(), 32);
    await page.getByText('通用编导写法', {exact:true}).click();
    assert.equal(await page.locator('details.reading').count(), 9);
    await page.getByText('量化比较', {exact:true}).click();
    await page.locator('details.reading[open] .linked-note').first().locator('summary').click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1280, height: 844 });
    await nav('today');
    await button('研究记录').click();
    await page.getByText(sections.flows, { exact: true }).waitFor();
    await nav('intel');
    await button('账号新作').click();
    await button('导入材料').click();
    const quote = page.getByRole('dialog').getByRole('textbox', { name: '原文', exact: true });
    await quote.fill('还有晚上的场次吗？');
    await page.getByRole('dialog').getByRole('button', { name: '导入材料' }).click();
    await cancel();
    assert.equal(await quote.inputValue(), '还有晚上的场次吗？');
    await button('关闭').click();
    await button('开始研究').click();
    const request = page.getByPlaceholder('可说明重点、想法和希望保留的表达');
    await request.fill('留意顾客问到的时间');
    await button('手动开始').click();
    await prompt.waitFor();
    await page.keyboard.press('Escape');
    await prompt.waitFor({ state: 'hidden' });
    assert.equal(await request.inputValue(), '留意顾客问到的时间');
    await button('关闭').click();
    await nav('topics');
    await button('自建选题').click();
    const title = page.getByPlaceholder('写下具体题目');
    await title.fill('书店几点关门');
    await button('存入选题库').click();
    await cancel();
    assert.equal(await title.inputValue(), '书店几点关门');
    assert.equal((await view()).track, null);
    assert.deepEqual(
      calls.filter((v) => /^(editorial|workflow)\./.test(v) && v !== 'editorial.view'),
      [],
    );
    await button('存入选题库').click();
    await prompt.getByPlaceholder('例如，烘焙门店经营').fill('书店');
    await prompt.getByPlaceholder('为谁，提供什么服务或产品').fill('夜间阅读');
    await prompt.getByRole('button', { name: '建立赛道' }).click();
    await prompt.waitFor({ state: 'hidden' });
    assert.equal(await title.inputValue(), '书店几点关门');
    assert.equal((await view()).track.topics.length, 0);
    await button('存入选题库').click();
    await page.getByRole('heading', { name: '书店几点关门' }).waitFor();
    const desk = await view();
    assert.equal(desk.tracks.length, 1);
    assert.equal(desk.track.topics.length, 1);
    assert.equal(desk.track.runs.length, 0);
    assert.deepEqual(errors, []);
    console.log(
      'All sections accessible at desktop and mobile widths. Drafts retained across setup and cancellation.',
    );
  } finally {
    await browser.close();
    await app.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
