// Node 22+ with node:sqlite, Chromium via Playwright. Never attaches to a running workspace.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { DatabaseSync } = require('node:sqlite');
const exe = path.resolve(process.argv[2] || 'build/mediadesk-dashboard.exe');
assert.ok(fs.statSync(exe).isFile());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-journey-'));
const workspace = path.join(tmp, 'workspace');
let base;
const shots = [];
let db;
async function main() {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(6000);
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(base + '/')
      ? route.continue()
      : route.abort(),
  );
  const api = async (method, ...args) => {
    const result = await (
      await page.request.post(base + '/api/call', { data: { method, args } })
    ).json();
    if (!result.ok) throw Error(method + ': ' + result.error?.message);
    return result.data;
  };
  const err = [];
  page.on('pageerror', (e) => err.push(e.message));
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/call')) shots.push(r.postDataJSON().method);
  });
  const t = (id) => page.getByTestId(id);
  const go = async (key) => {
    if (!await t('nav-' + key).isVisible()) await t('auxiliary-nav').locator('summary').click();
    await t('nav-' + key).click();
    await t('page-' + key).waitFor();
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const rpcAfter = (method, click) =>
    Promise.all([
      page
        .waitForResponse(
          (r) => r.url().endsWith('/api/call') && r.request().postDataJSON().method === method,
        )
        .then((r) => r.json()),
      click(),
    ]).then(([res]) => res);
  try {
    const info = await api('settings.info');
    assert.equal(
      path.resolve(info.engine.workspaceRoot),
      workspace,
      'Only run this against the isolated dashboard test workspace',
    );
    db = new DatabaseSync(path.join(workspace, 'mediadesk.db'), { open: true });
    db.exec('PRAGMA busy_timeout=2000');
    const now = new Date().toISOString(),
      old = new Date(Date.now() - 9 * 86400000).toISOString();
    const row = (sql, ...args) => db.prepare(sql).get(...args);
    const count = (table, condition = '1=1') =>
      row('SELECT COUNT(*) AS n FROM ' + table + ' WHERE ' + condition).n;
    const period = await api('analytics.overview', 'followers', 30);
    const channel = await api('analytics.upsertChannel', {
      platform: 'douyin',
      handleName: '合成小组',
      authMode: 'manual',
    });
    for (const [index, n] of [
      [0, 43],
      [16, 12],
      [23, 5],
      [29, 0],
    ]) {
      await api('analytics.recordSnapshot', {
        channelAccountId: channel.id,
        statDate: period.series[index].date,
        followers: 3000 + n,
        newFollowers: n,
        reads: 60 + n,
        plays: 850 + n,
      });
    }
    // Historic imports can contain signed changes; manual entry now validates nonnegative counts.
    db.prepare(
      'UPDATE channel_daily_snapshots SET new_followers=-new_followers WHERE channel_account_id=?',
    ).run(channel.id);
    const title = '合成资讯：城市花园的春天',
      url = 'https://x.com/fixture/status/127';
    db.prepare(
      'INSERT INTO news_items (id,title,url,source_name,summary,category,published_at,fetched_at,first_seen_at,last_seen_at,appear_count) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ).run(
      'hot',
      title,
      url,
      '样本月刊',
      '在河流旁边，有一座城市花园，春天来时，樱花次第开放。',
      '时事',
      now,
      now,
      now,
      now,
      3,
    );
    const low = await api('radar.importText', {
      title: '合成低粉爆款',
      url: 'https://www.tiktok.com/@fixture/video/1002',
      text: '这里使用不联网的合成作品记录。',
    });
    db.prepare('UPDATE references_items SET views=40000, fans=100 WHERE id=?').run(low.id);
    db.prepare(
      "INSERT INTO tracked_creators(id,platform,name,created_at,updated_at) VALUES ('creator','douyin','样本博主',?,?)",
    ).run(now, now);
    for (let i = 0; i < 6; i++) {
      db.prepare(
        "INSERT INTO creator_works(id,creator_id,title,views,published_at,created_at,updated_at,transcript) VALUES (?,'creator',?,?,?,?,?,?)",
      ).run(
        'work' + i,
        '合成突围作品' + i,
        i === 5 ? 5000 : 90,
        old,
        now,
        now,
        '已有的合成文字记录。',
      );
    }
    const initial = await api('topics.todayPicks');
    assert.deepEqual(
      [initial.hotspots.length, initial.lowFanRefs.length, initial.outlierWorks.length],
      [1, 1, 1],
    );
    const freshProject = await api('projects.create', { title: '关联项目', sourceRefId: low.id });
    const wrongProject = await api('projects.create', { title: '无关置顶项目' });
    db.prepare(
      "INSERT INTO publish_records(id,project_id,platform,status,created_at,updated_at) VALUES ('pub',?,'douyin','published',?,?)",
    ).run(freshProject.id, now, now);
    await page.goto(base);
    await t('page-home').waitFor();
    await go('home');
    const picks = t('today-picks'),
      trend = page.getByLabel('趋势指标');
    await picks.getByText(title, { exact: false }).first().waitFor();
    const chart = page.locator('.trend-card svg.trend-svg');
    await chart.waitFor();
    const pickButton = (name) => picks.getByRole('button', { name, exact: true });
    const hot = t('pick-hotspot:hot'),
      lowPick = t('pick-reference:' + low.id),
      work = t('pick-work:work5');
    const act = (where, name) => where.getByRole('button', { name, exact: true });
    const saveInto = (where, name) =>
      rpcAfter('topics.useTodayPick', () => act(where, name).click());
    const back = async () => {
      await go('home');
      await hot.waitFor();
      await chart.waitFor();
    };
    const author = page.locator('#script-draft:enabled');
    for (const [metric, range, n, values] of [
      ['reads', 14, 3, [72, 65, 60]],
      ['plays', 30, 4, [893, 862, 855, 850]],
      ['followers', 7, 2, [3005, 3000]],
      ['new_followers', 14, 3, [-12, -5, 0]],
    ]) {
      const m = await rpcAfter('analytics.overview', () => trend.selectOption(metric));
      const r = await rpcAfter('analytics.overview', () => button(range + ' 天').click());
      assert.equal(m.data.metric, metric);
      assert.equal(r.data.series.length, range);
      await chart.waitFor();
      const labels = await chart.locator('circle title').allTextContents();
      assert.deepEqual(
        labels.map((x) => Number(x.split('：').pop())),
        values,
      );
      assert.equal(labels.length, n);
    }
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const slow = async (route) => {
      const { method, args } = route.request().postDataJSON();
      if (method === 'analytics.overview' && args[1] === 30) {
        const response = await route.fetch();
        await gate;
        return route.fulfill({ response });
      }
      return route.continue();
    };
    await page.route('**/api/call', slow);
    const late = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/call') &&
        r.request().postDataJSON().method === 'analytics.overview' &&
        r.request().postDataJSON().args[1] === 30,
    );
    await button('30 天').click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[aria-label="统计区间"] button:last-child')
          .getAttribute('aria-pressed') === 'true',
    );
    const fast = await rpcAfter('analytics.overview', () => button('7 天').click());
    release();
    assert.equal((await (await late).json()).data.series.length, 30);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.unroute('**/api/call', slow);
    assert.equal(fast.data.series.length, 7);
    await page.locator('.trend-summary').filter({ hasText: '2/7' }).waitFor();
    assert.equal(await chart.locator('circle').count(), 2);
    console.log(
      'PASS: four real metrics, three ranges, missing dates, negatives, true zero, late result ignored',
    );
    for (const width of [320, 390, 820, 1120, 1366]) {
      await page.setViewportSize({ width, height: 768 });
      const clipped = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.overview-canvas,.overview-analysis,.overview-picks .card-body,.overview-pick,.trend-card',
          ),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 2)
          .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
      );
      assert.deepEqual(clipped, [], 'width ' + width + ': ' + JSON.stringify(clipped));
    }
    await page.getByRole('button', { name: /今日候选/ }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'overview-candidates');
    const initialHot = await saveInto(hot, '加入选题库');
    assert.ok(initialHot.data.imported);
    const refId = initialHot.data.referenceId;
    const reused = await api('news.sendToTopic', 'hot');
    assert.equal(reused.referenceId, refId);
    await hot.getByText('已入库').waitFor();
    assert.equal(await act(hot, '加入选题库').count(), 0);
    const raced = await Promise.all(
      Array.from({ length: 6 }, () =>
        api('topics.useTodayPick', { kind: 'hotspot', id: 'hot', toPool: true }),
      ),
    );
    assert.equal(raced.filter((r) => r.added).length, 1);
    assert.ok(raced.every((r) => r.referenceId === refId && r.inPool));
    assert.equal(count('references_items', "title='" + title + "'"), 1);
    assert.equal(count('topic_collections', "name='今日选题池'"), 1);
    assert.equal(count('topic_collection_items'), 1);
    await rpcAfter('topics.todayPicks', () => pickButton('刷新').click());
    await hot.getByText('已在今日池').waitFor();
    const joined = await saveInto(lowPick, '加入今日池');
    assert.equal(joined.data.referenceId, low.id);
    assert.ok(joined.data.added);
    await lowPick.getByText('已在今日池').waitFor();
    assert.equal(count('topic_collection_items'), 2);
    db.exec(
      "CREATE TRIGGER pool_block BEFORE INSERT ON topic_collection_items BEGIN SELECT RAISE(ABORT,'test-only failure'); END",
    );
    const rejected = await saveInto(work, '加入今日池');
    assert.equal(rejected.ok, false);
    await picks.getByRole('alert').waitFor();
    assert.equal(count('references_items', "title='合成突围作品5'"), 0);
    db.exec('DROP TRIGGER pool_block');
    const ok = await saveInto(work, '加入今日池');
    assert.ok(ok.data.imported && ok.data.added);
    assert.equal((await api('radar.get', ok.data.referenceId)).contentText, '已有的合成文字记录。');
    assert.equal(count('topic_collection_items'), 3);
    console.log(
      'PASS: one canonical news ref, concurrent/repeated pool action, low fan ref, outlier transcript, rollback and retry',
    );
    let portalFault = true;
    const sessionError = async (route) => {
      if (route.request().postDataJSON().method === 'portal.sessionStatus' && portalFault) {
        return route.fulfill({
          json: { ok: false, error: { code: 'ERR_DB', message: 'isolated portal failure' } },
        });
      }
      return route.continue();
    };
    await page.route('**/api/call', sessionError);
    await page.reload();
    await go('home');

    await page.getByText(/暂时无法确认官方后台登录状态/).waitFor();
    portalFault = false;
    await button('重查登录状态').click();
    await page.getByText(/暂时无法确认官方后台登录状态/).waitFor({ state: 'hidden' });
    await page.unroute('**/api/call', sessionError);
    await hot.getByText('已在今日池').waitFor();
    await act(hot, '去拆解').click();
    await t('page-breakdown').getByText(title, { exact: true }).first().waitFor();
    assert.equal(count('references_items', "title='" + title + "'"), 1);
    await back();
    await act(lowPick, '打开项目：关联项目').click();
    await author.waitFor();
    await t('page-studio').getByRole('heading', { name: '关联项目', exact: true }).waitFor();
    await author.fill('合成：关联项目未保存文字。');
    await back();
    await t('recent-publish-pub').click();
    await t('page-publish')
      .getByText(/关联项目 · /)
      .first()
      .waitFor();
    await back();
    await act(hot, '用它建项目').click();
    const modal = t('today-project');
    await modal.waitFor();
    await act(modal, '取消').click();
    assert.equal(count('projects'), 2);
    await act(hot, '用它建项目').click();
    await modal.waitFor();
    db.prepare("UPDATE references_items SET content_text='经修订的选题文本' WHERE id=?").run(refId);
    await act(modal, '创建并写稿').click();
    await picks.getByText(/选题在预览后有改动/).waitFor();
    assert.equal(count('projects'), 2);
    db.prepare('UPDATE references_items SET content_text=? WHERE id=?').run(
      '在河流旁边，有一座城市花园，春天来时，樱花次第开放。',
      refId,
    );
    await act(hot, '用它建项目').click();
    await modal.waitFor();
    const projectTitle = '花园创作草案';
    await page.locator('#pick-project-title').fill(projectTitle);
    await act(modal, '创建并写稿').click();
    await author.waitFor();
    assert.equal(await author.inputValue(), '在河流旁边，有一座城市花园，春天来时，樱花次第开放。');
    const created = (await api('projects.list')).find((x) => x.sourceRefId === refId);
    assert.equal(created.title, projectTitle);
    assert.equal((await api('script.read', created.id)).content, '');
    await author.fill('合成：来自新闻的未保存改稿。');
    await back();
    await act(lowPick, '打开项目：关联项目').click();
    await author.waitFor();
    assert.equal(await author.inputValue(), '合成：关联项目未保存文字。');
    await back();
    await act(hot, '打开项目：' + projectTitle).click();
    await author.waitFor();
    assert.equal(await author.inputValue(), '合成：来自新闻的未保存改稿。');
    assert.equal(count('projects'), 3);
    assert.equal(shots.includes('script.save'), false);
    await back();
    console.log(
      'PASS: 5 viewport widths, reload, jump to existing breakdown, correct project and publish, create/cancel, return with isolated drafts and no script writes',
    );
    db.exec('ALTER TABLE news_items RENAME TO test_news_items');
    const broken = await rpcAfter('topics.todayPicks', () => pickButton('刷新').click());
    assert.equal(broken.ok, false);
    await picks.getByText('候选加载失败，请刷新重试。').waitFor();
    db.exec('ALTER TABLE test_news_items RENAME TO news_items');
    await pickButton('刷新').click();
    await hot.waitFor();
    db.exec('ALTER TABLE channel_daily_snapshots RENAME TO test_snapshots');
    const overview = await rpcAfter('analytics.overview', () => trend.selectOption('reads'));
    assert.equal(overview.ok, false);
    await page.getByText('未能读取趋势数据', { exact: false }).first().waitFor();
    assert.equal(await t('platform-connect-douyin').count(), 0);
    assert.equal(await page.getByText('还没有发布记录').isVisible(), false);
    await page.getByText(/账号状态读取失败/).waitFor();
    await page.getByText(/发布动态读取失败/).waitFor();
    db.exec('ALTER TABLE test_snapshots RENAME TO channel_daily_snapshots');
    await button('重新载入').click();
    await chart.waitFor();
    assert.equal(await t('platform-connect-douyin').innerText(), '管理');
    await t('recent-publish-pub').waitFor();
    assert.deepEqual(err, []);
    console.log(
      'PASS: real database faults, clear failure state for candidates/accounts/history, local recovery',
    );
  } catch (e) {
    console.error(
      'visible:',
      ((await page.locator('dialog[open]').count())
        ? await page.locator('dialog[open]').last().innerText()
        : await page.locator('body').innerText()
      ).slice(-650),
      err,
      shots.slice(-14),
    );
    throw e;
  } finally {
    db?.close();
    await browser.close();
  }
}
async function launch() {
  const portProbe = http.createServer();
  await new Promise((r) => portProbe.listen(Number(process.argv[3]) || 0, '127.0.0.1', r));
  const port = Number(process.argv[3]) || portProbe.address().port;
  await new Promise((r) => portProbe.close(r));
  base = 'http://127.0.0.1:' + port;
  const env = { ...process.env };
  await require('./director/workspace.cjs').prepareProfile(path.join(tmp, 'profile'));
  for (const name of Object.keys(env))
    if (/^MEDIADESK_|^OPENAI_|^DEEPSEEK_/i.test(name)) delete env[name];
  const child = spawn(exe, ['--serve', '127.0.0.1:' + port], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...env,
      MEDIADESK_WORKSPACE: workspace,
      MEDIADESK_USER_DATA: path.join(tmp, 'profile'),
      MEDIADESK_NO_UPDATE_CHECK: '1',
      MEDIADESK_PORT: String(port),
    },
  });
  const done = once(child, 'exit');
  try {
    for (let i = 0; i < 80; i++) {
      if (child.exitCode !== null) throw Error('Fresh test service exited before initialization');
      const health = await fetch(base).catch(() => null);
      if (health?.ok) {
        await health.text();
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    await main();
  } finally {
    if (child.exitCode === null) child.kill();
    await done;
    if (
      path.dirname(tmp) === path.resolve(os.tmpdir()) &&
      path.basename(tmp).startsWith('dashboard-journey-')
    ) {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
launch().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
