// Real Go process and browser; fixture records and Chrome profile are disposable.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function port() {
  const server = http.createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const n = server.address().port;
  await new Promise((done) => server.close(done));
  return n;
}

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'source-journey-'));
  const workspace = path.join(temp, 'workspace');
  const profile = path.join(temp, 'profile');
  const addr = '127.0.0.1:' + await port();
  const origin = 'http://' + addr;
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, 'bridge.json'), JSON.stringify({
    port: await port(), token: 'MaterialSourceBrowserTestOnly000000000000',
  }));
  const child = spawn(path.resolve(process.argv[2]), ['--serve', addr], {
    stdio: 'ignore', env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp,
      MEDIADESK_WORKSPACE: workspace, MEDIADESK_USER_DATA: profile, MEDIADESK_NO_UPDATE_CHECK: '1' },
  });
  let browser, db;
  try {
    for (let i = 0;; i++) {
      if (await fetch(origin + '/api/health').then((r) => r.ok).catch(() => false)) break;
      if (i >= 60) throw new Error('isolated backend did not start');
      await new Promise((done) => setTimeout(done, 100));
    }
    const api = async (method, ...args) => {
      const r = await fetch(origin + '/api/call', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args }),
      }).then((r) => r.json());
      assert.ok(r.ok, method + ': ' + r.error?.message);
      return r.data;
    };
    assert.equal((await api('settings.info')).engine.workspaceRoot, workspace);
    db = new DatabaseSync(path.join(workspace, 'mediadesk.db'));
    db.exec('PRAGMA busy_timeout=3000');
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO references_items(id,source,title,platform,observed_at,created_at,updated_at)
       VALUES('fixture-archived','laowangba','旧包历史样本','douyin',?,?,?)`).run(now, now, now);
    db.prepare(`INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at)
       VALUES('douyin:old','douyin','old','旧包账号样本',?,?)`).run(now, now);
    const creator = await api('creators.addManual', { platform: 'douyin', name: '城市里的晚饭', followers: 2350 });
    await api('creators.importWorksCsv', {
      id: creator.id,
      text: '标题,播放,点赞,评论,收藏,发布时间,链接,逐字稿\n下班后的小饭馆怎样留住熟客,44010,1720,286,216,2026-12-11,https://www.douyin.com/video/1001234,先听锅里的声音再看菜单。开头放最好辨认的画面。最后回到顾客为什么愿意再来。',
    });
    await api('radar.importText', { title: '阳台口播的三个开场', text: '先以反问开头，再做一次录音对比。' });
    await api('radar.importText', { title: '不用出远门的半日拍摄计划', text: '让摄像机先跟着人走，两分钟后再交代背景。' });
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(6200);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const t = (id) => page.getByTestId(id);
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.goto(origin);
    if (!await t('nav-discover').isVisible()) await t('auxiliary-nav').locator('summary').click();
    await t('nav-discover').click();
    await button('选择采集账号').waitFor();
    assert.equal(await t('discover-import-laowangba').count(), 0);
    await button('选择采集账号').click();
    await button('添加对标博主').waitFor();
    assert.equal(await t('creators-add-url').count(), 0);
    assert.equal(await page.getByText('旧包账号样本', { exact: true }).count(), 0);
    await button('选题拆解：下班后的小饭馆怎样留住熟客').click();
    const pane = t('radar-drawer');
    await pane.getByRole('heading', { name: '下班后的小饭馆怎样留住熟客' }).waitFor();
    await pane.getByRole('button', { name: 'AI 爆款拆解' }).waitFor();
    assert.ok(await page.locator('.radar-library').isVisible());
    const qty = await api('radar.list', { keyword: '下班后的小饭馆' });
    assert.equal(qty.length, 1);
    assert.equal(qty[0].collects, 216);
    if (process.env.SOURCE_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SOURCE_SCREENSHOTS, 'materials-wide.png') });
    await button('正文').click();
    await pane.getByText(/先听锅里的声音再看菜单/).waitFor();
    assert.equal(await pane.getByRole('link', { name: '打开原作品 ↗' }).getAttribute('href'), 'https://www.douyin.com/video/1001234');
    await page.setViewportSize({ width: 760, height: 760 });
    assert.ok(!(await page.locator('.radar-library').isVisible()));
    await page.setViewportSize({ width: 390, height: 760 });
    const title = await pane.getByRole('heading', { name: '下班后的小饭馆怎样留住熟客' }).boundingBox();
    assert.ok(title && title.x >= 0 && title.x + title.width <= 391);
    if (process.env.SOURCE_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SOURCE_SCREENSHOTS, 'materials-narrow.png') });
    await pane.getByRole('button', { name: '关闭详情' }).click();
    await page.getByRole('searchbox', { name: '搜索标题、作者或正文' }).waitFor();
    await page.getByLabel('来源筛选', { exact: true }).selectOption('archive');
    await button('查看参考：旧包历史样本').waitFor();
    assert.equal(await button('查看参考：下班后的小饭馆怎样留住熟客').count(), 0);
    await button('查看参考：旧包历史样本').focus();
    await page.keyboard.press('Enter');
    await pane.getByRole('heading', { name: '旧包历史样本' }).waitFor();
    await page.keyboard.press('Escape');
    await button('查看参考：旧包历史样本').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '查看参考：旧包历史样本');
    assert.deepEqual(errors, []);
    console.log('PASS account work → reference, archive isolation, mobile reading, keyboard and focus');
  } finally {
    db?.close();
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    fs.rmSync(temp, { force: true, recursive: true });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
