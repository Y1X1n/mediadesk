const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('playwright');
const { sandbox } = require('./director/workspace.cjs');
const { title, goal, examples, saveReviewedHistory } = require('./director/recording.cjs');

const directory = path.resolve('build/director/editorial');
const quote = '等等，我听见楼上关了一下门。';
const picture = '镜头不动，第二遍把手机从桌角挪到书上。';

async function seed(app) {
  const id = (await app.api('projects.create', { title, goal })).id;
  await saveReviewedHistory(app.api, id);
  const [sourceName, sourceText, sourceUrl] = examples[0];
  const b = await app.api('director.board', id);
  await app.api('director.board', id, {
    action: 'import_source',
    sourceName,
    sourceText,
    sourceUrl,
    revision: b.revision,
  });
  await app.api('hotspot.sources');
  const db = new DatabaseSync(path.join(app.workspace, 'mediadesk.db'));
  try {
    const item =
      db.prepare(`INSERT INTO news_items(id,feed_id,title,url,source_name,summary,category,published_at,fetched_at,is_bookmarked)
   VALUES(?,'hotspot-douyin',?,?,'抖音热榜','','hotspot-douyin','2026-12-14','2026-12-14',0)`);
    [
      '一扇窗能挡住多少车声',
      '旧站台最后一班车',
      '新菜场第一天',
      '合唱团在地铁口排练',
      '周末修伞铺',
      '冬天的露天电影',
      '晒谷场的风',
      '早餐铺的头锅豆浆',
    ].forEach((t, i) => item.run('item' + i, t, 'https://www.douyin.com/search/' + encodeURIComponent(t)));
    const sample = db.prepare(`INSERT INTO feed_samples(feed_id,sampled_at) VALUES('hotspot-douyin',?)`);
    const position = db.prepare('INSERT INTO feed_positions(sample,item,position) VALUES(?,?,?)');
    [
      [1, 0, 4, 3, 5, 6, 7],
      [1, 2, 3, 0, 5, 6, 7],
      [0, 1, 3, 5, 7, 4, 6],
    ].forEach((order, i) => {
      const seq = sample.run('2026-12-14T0' + i + ':00:00Z').lastInsertRowid;
      order.forEach((n, j) => position.run(seq, 'item' + n, j + 1));
    });
    db.exec("UPDATE news_feeds SET last_fetched_at='2026-12-14T02:00:00Z' WHERE id='hotspot-douyin'");
  } finally {
    db.close();
  }
  return id;
}
async function main() {
  const app = sandbox(path.resolve(process.argv[2] || 'build/director/candidate'));
  fs.mkdirSync(directory, { recursive: true });
  let browser, page;
  const errors = [];
  try {
    const { origin } = await app.start();
    const id = await seed(app);
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
    page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
    page.setDefaultTimeout(6500);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const r = route.request();
      if (
        !r.url().startsWith(origin + '/') ||
        (r.url() === origin + '/api/call' && r.postDataJSON().method === 'director.compose')
      ) {
        errors.push('unexpected request');
        return route.abort();
      }
      return route.continue();
    });
    const test = (name) => page.getByTestId(name);
    const button = (name) => page.getByRole('button', { name, exact: true });
    const click = (name) => button(name).click();
    const shot = async (name) => {
      await page.locator('.toast:visible').first().waitFor({ state: 'hidden' });
      await page.screenshot({ path: path.join(directory, name + '.png'), animations: 'disabled' });
    };
    const book = test('project-notebook');
    await page.goto(origin);
    await page.locator('.page-finder-trigger').click();
    await page.getByRole('combobox', { name: '搜索页面' }).fill('workspace');
    await page.locator('#finder-workspace').click();
    await test('project-next').getByText('去分析').waitFor();
    await shot('workspace');
    await test('open-director').click();
    await click('素材');
    await page.getByText('核对原文', { exact: true }).click();
    await page.getByLabel('在已选材料中查找').fill('距离');
    await page.locator('.director-source mark').first().waitFor();
    await click('添加笔记');
    await page.getByLabel(/说话人或出处/).fill('录音一 · 00:16');
    await page.getByLabel('笔记内容').fill(quote);
    await click('保存到项目');
    await book.getByText(quote, { exact: true }).waitFor();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await shot('director');
    await click('复核历史拆解');
    await click('确认结构');
    await click('去主稿');
    const editor = test('script-editor');
    await editor.waitFor();
    assert.equal(await editor.inputValue(), '');
    const first = '这两段录音，你先听。',
      second = '手机放在桌子上。';
    const draft = first + '\n\n' + second;
    await editor.fill(draft);
    await click('上移主稿第2段');
    assert.equal(await editor.inputValue(), second + '\n\n' + first);
    await click('撤销编排');
    assert.equal(await editor.inputValue(), draft);
    await page.locator('.draft-order div').first().locator('button').first().click();
    await click('关联画面');
    await page.getByLabel('笔记内容').fill(picture);
    await click('保存到项目');
    await book.getByText(picture, { exact: true }).waitFor();
    await book.locator('.clip-anchor').click();
    await click('只改选中内容');
    const modal = test('composition-dialog');
    await modal.getByText(first, { exact: true }).waitFor();
    assert.ok(!(await modal.innerText()).includes(second));
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    await editor.focus();
    await editor.evaluate((t) => t.setSelectionRange(t.value.length, t.value.length));
    await click('插入原话');
    assert.equal(await editor.inputValue(), draft + quote);
    await click('保存版本');
    await click('专注写作');
    assert.equal(await book.isVisible(), false);
    await click('退出专注');
    await book.getByText(picture, { exact: true }).waitFor();
    const download = page.waitForEvent('download');
    await click('导出采访与画面清单');
    const content = fs.readFileSync(await (await download).path(), 'utf8');
    assert.ok(content.includes(first) && content.includes(quote) && content.includes(picture));
    await shot('manuscript');
    await page.setViewportSize({ width: 980, height: 690 });
    await shot('manuscript-compact');
    await page.setViewportSize({ width: 1440, height: 920 });
    await test('studio-prep').click();
    await page.locator('.shooting-sheet pre').filter({ hasText: picture }).waitFor();
    const shotDownload = page.waitForEvent('download');
    await click('导出拍摄单');
    const sheet = fs.readFileSync(await (await shotDownload).path(), 'utf8');
    assert.ok(
      sheet.indexOf(first) >= 0 &&
        sheet.indexOf(first) < sheet.indexOf(picture) &&
        sheet.indexOf(picture) < sheet.indexOf(second),
    );
    await shot('shooting');
    await click('用主稿排练');
    await test('teleprompter-body').waitFor();
    assert.deepEqual(await test('teleprompter-body').locator('p').allTextContents(), [first, second + quote]);
    await click('退出提词器');
    await page.keyboard.press('Escape');
    await test('prep-modal').waitFor({ state: 'hidden' });
    await click('内容编导');
    await book.getByText(quote, { exact: true }).waitFor();
    assert.equal((await app.api('director.board', id)).state, 'confirmed');
    assert.equal((await app.api('script.read', id)).content, draft + quote);
    await page.locator('.page-finder-trigger').click();
    await page.getByRole('combobox', { name: '搜索页面' }).fill('news');
    await page.locator('#finder-news').click();
    await page.locator('.trend-row').first().waitFor();
    assert.equal(await page.locator('.trend-row').count(), 8);
    await shot('trends');
    await page.setViewportSize({ width: 390, height: 800 });
    await shot('trends-narrow');
    await page.setViewportSize({ width: 1440, height: 920 });
    await click('回榜 1');
    assert.equal(await page.locator('.trend-row').count(), 1);
    await page.locator('.trend-history summary').click();
    await page.getByText(/未出现/).waitFor();
    await click('全部 8');
    await page.getByLabel('筛选榜单').fill('一扇窗');
    await click('跨榜查词');
    await page.getByText('命中 3 / 3 次', { exact: true }).waitFor();
    await click('查看该榜');
    await page.getByLabel('筛选榜单').fill('一扇窗');
    await click('新建编导项目');
    const room = test('director-desk');
    await room.locator('article').getByText('一扇窗能挡住多少车声', { exact: true }).waitFor();
    const other = await room.getByLabel('项目', { exact: true }).inputValue();
    assert.notEqual(other, id);
    assert.equal((await app.api('script.read', other)).content, '');
    assert.equal((await app.api('director.board', other)).clips?.length ?? 0, 0);
    await page.setViewportSize({ width: 1024, height: 720 });
    await shot('compact');
    assert.ok(await room.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await page.close();
    await app.start();
    const saved = await app.api('director.board', id);
    assert.equal(saved.clips[1].anchor, first);
    assert.equal(saved.clips[0].text, quote);
    assert.equal((await app.api('script.read', id)).content, draft + quote);
    assert.equal((await app.api('hotspot.trends', 'hotspot-douyin')).times.length, 3);
    assert.deepEqual(errors, []);
    console.log('PASS: source reader, notes, selection, ordering, export, isolated trend transfer and restart');
  } catch (err) {
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(directory, 'failure.png') });
    throw err;
  } finally {
    await browser?.close();
    await app.dispose();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
