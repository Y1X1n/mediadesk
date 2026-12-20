const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('playwright');
const { sandbox, freePort } = require('./director/workspace.cjs');

async function seed(app) {
  await app.api('hotspot.sources');
  const db = new DatabaseSync(path.join(app.workspace, 'mediadesk.db'));
  try {
    const add = (id, board, title, url, hours) => {
      const at = new Date(Date.now() - hours * 3600000).toISOString();
      const feed = 'hotspot-' + board;
      db.prepare(`INSERT OR IGNORE INTO news_items
        (id,feed_id,title,url,source_name,summary,category,published_at,fetched_at,is_bookmarked)
        VALUES(?,?,?,?,?,'',?,?,?,0)`).run(id, feed, title, url, board, feed, at, at);
      const sample = db.prepare('INSERT INTO feed_samples(feed_id,sampled_at) VALUES(?,?)').run(feed, at);
      db.prepare('INSERT INTO feed_positions(sample,item,position,title) VALUES(?,?,1,?)')
        .run(sample.lastInsertRowid, id, title);
    };
    const title = '沿江步道本周六恢复开放';
    add('a', 'douyin', title, 'https://www.douyin.com/video/900001', 6);
    add('a', 'douyin', title, 'https://www.douyin.com/video/900001', 1);
    add('b', 'baidu', title, 'https://example.invalid/river', 2);
    add('c', 'weibo', '老街的第一家深夜书店开门了', 'https://example.invalid/store', 3);
    add('d', 'douyin', '港口夜航第一班船', 'https://www.douyin.com/video/900002', 49);
  } finally {
    db.close();
  }
}

async function connect(app) {
  const port = await freePort();
  const info = await app.api('settings.saveMcp', { enabled: true, port });
  assert.equal(info.actualPort, port);
  const keys = JSON.parse(fs.readFileSync(path.resolve(app.workspace, '../profile/secrets.json'), 'utf8'));
  const token = keys.entries['mcp-token'].key;
  return async (name, args) => {
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const { result } = await response.json();
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
}

async function main() {
  const app = sandbox(path.resolve(process.argv[2] || 'build/director/candidate'));
  let browser;
  try {
    const { origin } = await app.start();
    const call = await connect(app);
    assert.equal((await call('get_hotspot_digest', {})).state, 'empty');
    await seed(app);
    const digest = await call('get_hotspot_digest', {});
    assert.equal(digest.total, 2);
    assert.equal(digest.multiSource, 1);
    assert.equal(digest.groups[0].evidence.length, 2);
    const { id, revision } = digest.groups[0].evidence[0];
    assert.equal(id, 'a');
    assert.ok(revision);
    assert.equal(digest.groups[1].evidence[0].revision, undefined);
    await assert.rejects(call('shortlist_hotspot', { id: 'c', revision }), /不可加入/);
    const errors = [];
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
    page.setDefaultTimeout(6500);
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/*', (route) => {
      const req = route.request();
      if (!req.url().startsWith(origin + '/') ||
          (req.url() === origin + '/api/call' && ['hotspot.refresh','hotspot.dailyBrief'].includes(req.postDataJSON().method))) {
        errors.push('unexpected request');
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin);
    await page.locator('.page-finder-trigger').click();
    await page.getByRole('combobox', { name: '搜索页面' }).fill('news');
    await page.locator('#finder-news').click();
    await page.getByRole('button', { name: /48 小时热点/ }).click();
    await page.getByText('3 个榜有记录 · 2 组热点 · 1 组跨平台').waitFor();
    await page.locator('.digest-row summary').first().click();
    assert.equal(await page.locator('.digest-hit:visible').count(), 2);
    const shot = async (name) => {
      const directory = path.resolve('build/director/editorial');
      fs.mkdirSync(directory, { recursive: true });
      await page.screenshot({ path: path.join(directory, name + '.png'), animations: 'disabled' });
    };
    await shot('digest');
    await page.setViewportSize({ width: 390, height: 800 });
    const button = page.getByRole('button', { name: '加入今日选题池' });
    await button.scrollIntoViewIfNeeded();
    await shot('digest-narrow');
    assert.ok(await page.locator('.digest-list').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await button.click();
    await page.getByRole('button', { name: '已加入选题池' }).waitFor();
    const replay = await call('shortlist_hotspot', { id, revision });
    assert.ok(replay.referenceId && replay.inPool && !replay.added);
    await page.getByLabel('筛选热点标题').fill('书店');
    await page.getByText('3 个榜有记录 · 1 组热点 · 0 组跨平台').waitFor();
    await page.getByText('仅供浏览').waitFor();
    await app.api('hotspot.setEnabled', { id: 'hotspot-douyin', enabled: false });
    await assert.rejects(call('shortlist_hotspot', { id, revision }), /不可加入/);
    assert.deepEqual(errors, []);
    console.log('PASS: hotspot digest, responsive layout, shared selection, disabled sources');
  } finally {
    await browser?.close();
    await app.dispose();
  }
}
if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
module.exports = { seed };
