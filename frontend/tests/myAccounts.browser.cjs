// 我的账号 page: a logged-in channel account shows its collected works.
// Real Go process and browser; the workspace is disposable.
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
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'my-accounts-journey-'));
  const workspace = path.join(temp, 'workspace');
  const profile = path.join(temp, 'profile');
  const addr = '127.0.0.1:' + await port();
  const origin = 'http://' + addr;
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, 'bridge.json'), JSON.stringify({
    port: await port(), token: 'MyAccountsBrowserTestOnly00000000000000',
  }));
  const child = spawn(path.resolve(process.argv[2]), ['--serve', addr], {
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH, HOME: temp, TMPDIR: temp,
      MEDIADESK_WORKSPACE: workspace, MEDIADESK_USER_DATA: profile, MEDIADESK_NO_UPDATE_CHECK: '1',
    },
  });
  let browser, db;
  try {
    for (let i = 0; ; i++) {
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
    const channel = await api('analytics.upsertChannel', {
      platform: 'channels', handleName: '视频号账号1', authMode: 'portal_manual', followers: 235,
    });
    assert.ok(channel.id);
    db = new DatabaseSync(path.join(workspace, 'mediadesk.db'));
    db.exec('PRAGMA busy_timeout=3000');
    const now = '2026-12-18T03:15:38.633Z';
    const insert = db.prepare(`INSERT INTO channel_works
      (id, channel_account_id, platform_item_id, title, url, published_at, views, likes, collects,
       shares, comments, extra_json, collected_at, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`);
    insert.run('w1', channel.id, 'v1', '视频号作品一：开店第一周', 'https://channels.weixin.qq.com/x',
      '2026-12-17T02:00:00.000Z', 12000, 310, 45, 12, 8, '{"coverUrl":"https://example.test/cover-1.jpg"}', now, now, now);
    insert.run('w2', channel.id, 'v2', '视频号作品二：菜单怎么定价', 'https://channels.weixin.qq.com/y',
      null, null, 56, null, null, 3, '{}', now, now, now);
    db.close();
    db = null;

    // 我的账号 lives in the sidebar (账号与设置 group), not only in PageFinder.
    const listed = await api('analytics.listChannels');
    assert.equal(listed.length, 1);
    assert.equal(listed[0].worksCount, 2);

    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const t = (id) => page.getByTestId(id);

    await page.goto(origin);
    // 我的账号 is a top-level sidebar entry: visible without expanding anything.
    await t('nav-selfmedia').waitFor();
    assert.ok(await t('nav-selfmedia').isVisible(), '我的账号 must be visible in the primary sidebar');
    await t('nav-selfmedia').click();
    await t('page-selfmedia').waitFor();
    await page.getByText('视频号账号1').first().waitFor();
    await page.getByText('视频号作品一：开店第一周').waitFor();

    const meta = await page.locator('.channel-meta').first().textContent();
    assert.ok(meta.includes('已采集 2 条作品'), 'channel card must show works count: ' + meta);
    const preview = t('channel-works-preview');
    const text = await preview.textContent();
    assert.ok(text.includes('已采集作品（2 条）'), 'preview title wrong: ' + text);
    assert.ok(text.includes('视频号作品二：菜单怎么定价'), 'preview must list all captured works: ' + text);
    assert.ok(text.includes('播放 12,000') && text.includes('赞 310') && text.includes('评 8') && text.includes('藏 45'), 'preview metrics wrong: ' + text);
    assert.ok(text.includes('2026-12-17'), 'preview must show publish date: ' + text);
    assert.equal(await preview.locator('img[src="https://example.test/cover-1.jpg"]').count(), 1, 'preview must show the captured cover');

    // Works detail opens from the same account page and lists the same captured works.
    await t('channel-works-open').click();
    await t('page-works').waitFor();
    await page.getByText('视频号作品一：开店第一周').waitFor();

    assert.deepEqual(errors, []);
    console.log('PASS 我的账号: sidebar entry, works count on channel card, captured works preview, works detail link');
  } finally {
    db?.close();
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    fs.rmSync(temp, { force: true, recursive: true });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
