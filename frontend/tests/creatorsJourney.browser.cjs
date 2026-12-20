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
const exe = path.resolve(process.argv[2] || 'build/mediadesk-creators.exe');
assert.ok(fs.statSync(exe).isFile());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'creators-journey-'));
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
  const blocked = [];
  const platformRuns = [];
  let onceFail = '';
  await page.route('**/*', (route) => {
    const req = route.request();
    if (!req.url().startsWith(base + '/')) {
      blocked.push('external');
      return route.abort();
    }
    if (req.url() === base + '/api/call') {
      const { method } = req.postDataJSON();
      if (onceFail === method) {
        onceFail = '';
        return route.fulfill({
          json: { ok: false, error: { code: 'ERR_DB', message: '读取暂时不可用' } },
        });
      }
      if (/^creators\.(addFromUrl|syncWorks)|^portal\.(open|collect)|^resolver\./.test(method)) {
        platformRuns.push(method);
        return route.fulfill({
          json: {
            ok: false,
            error: { code: 'ERR_PROVIDER_REQUEST', message: '合成同步失败，请导入 CSV。' },
          },
        });
      }
    }
    return route.continue();
  });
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
    if (key === 'creators') {
      await page.locator('.page-finder-trigger').click();
      await page.getByRole('combobox', {name:'搜索页面'}).fill('discover');
      await page.locator('#finder-discover').click();
      await page.getByRole('button', { name: '选择采集账号', exact: true }).click();
      await t('page-creators').waitFor();
      return;
    }
    if (!await t('nav-' + key).isVisible()) await t('auxiliary-nav').locator('summary').click();
    await t('nav-' + key).click();
    await t('page-' + key).waitFor();
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const click = async (name) => {
    const b = button(name);
    await b.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await b.click();
  };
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
      'Only run this against the isolated creators test workspace',
    );
    db = new DatabaseSync(path.join(workspace, 'mediadesk.db'), { open: true });
    db.exec('PRAGMA busy_timeout=2000');
    const A = '合成江南早市',
      B = '合成雾中湖畔',
      C = '合成空白样本';
    const label = (s) => page.getByLabel(s, { exact: true });
    const creators = t('page-creators');
    const select = (name) => creators.locator('.creator-choice button').filter({ hasText: name });
    const row = (name) => creators.locator('.creator-choice').filter({ hasText: name });
    const named = (name) =>
      page.getByRole('checkbox', { name: '勾选 ' + name + ' 参与横向对比', exact: true });
    const add = async (name, platform = 'douyin', followers = '') => {
      await click('添加对标博主');
      const platforms = label('博主平台');
      assert.deepEqual(await platforms.locator('option').evaluateAll(opts => opts.map(o => o.value)), ['douyin', 'channels', 'tiktok', 'x']);
      await platforms.selectOption(platform);
      if (platform === 'douyin') await label('公开主页链接（可选）').fill('https://www.douyin.com/user/fixture-source');
      await label('博主名称').fill(name);
      if (followers) await label('粉丝数量').fill(followers);
      const r = await rpcAfter('creators.addManual', () => button('添加').click());
      assert.ok(r.ok, JSON.stringify(r.error));
      await creators.locator('.creator-head-card').filter({ hasText: name }).waitFor();
      return r.data;
    };
    const input = async (txt) =>
      t('creator-works-file').setInputFiles({
        name: '合成试验.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('\uFEFF' + txt),
      });
    const csv =
      '标题,播放,点赞,评论,收藏,发布时间,链接,逐字稿\n' +
      Array.from({ length: 32 }, (_, i) =>
        [
          '早市镜头' + String(i).padStart(2, '0'),
          i === 31 ? 98000 : 420 + i,
          100 + i,
          3,
          15,
          new Date(Date.now() - (i + 1) * 86400000).toISOString(),
          'https://synth.invalid/garden/' + i,
          '晨光中的街道记录。',
        ].join(','),
      ).join('\n');
    const count = (query) => db.prepare('SELECT COUNT(*) AS n FROM ' + query).get().n;
    await page.goto(base);
    onceFail = 'creators.list';
    await go('creators');
    await click('重试名单');
    const a = await add(A, 'douyin', '1300');

    const show = (s) => page.getByText(s, { exact: false }).first().waitFor();
    const dialog = page.locator('dialog[open]').last();
    const imported = async (text) => {
      await input(text);
      await dialog.getByText(/将「合成试验/).waitFor();
      return rpcAfter('creators.importWorksCsv', () => button('确认导入').click());
    };
    await input(csv);
    await click('取消');
    assert.equal(count('creator_works'), 0);
    const first = await imported(csv);
    assert.equal(first.data.inserted, 32);
    await creators.locator('.creator-work-card').first().waitFor();
    assert.equal(
      await creators.locator('.creator-work-card .material-title').first().textContent(),
      '早市镜头31',
    );
    await click('显示更多作品（剩 2）');
    assert.equal(await creators.locator('.creator-record').count(), 32);
    const second = await imported(csv);
    assert.equal(second.data.skipped, 32);
    assert.equal(count('creator_works'), 32);
    await show('跳过重复 32 条');
    const bad = await imported('不是标题,播放\n别名,10');
    assert.equal(bad.ok, false);
    await dialog.getByRole('alert').waitFor();
    await click('取消');
    const partial = await imported('标题,点赞,评论\n,0,0\n非法数,wrong,3\n真实零,0,');
    assert.deepEqual([partial.data.failed, partial.data.inserted], [2, 1]);
    await show('失败 2 条');
    await label('搜索作品').fill('早市镜头31');
    const hideBtn = button('隐藏作品 早市镜头31');
    await hideBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await hideBtn.click();
    await click('已隐藏作品 1');
    await button('恢复作品 早市镜头31').waitFor();
    await page.reload();
    await go('creators');
    await click('已隐藏作品 1');
    await click('恢复作品 早市镜头31');
    await click('跟踪作品 33');
    await click('数据概览');
    await label('作品对比指标').selectOption('likes');
    await show('作品点赞');
    await show('有效样本 33');
    await click('作品集合');
    await click('表格');
    await label('搜索作品').fill('逐字稿未匹配');
    await click('重置作品搜索');
    await label('搜索作品').fill('晨光中的街道记录');
    await show('筛选结果 · 32');
    await rpcAfter('creators.detail', () => button('同步作品').click());
    await show('合成同步失败');
    await rpcAfter('creators.detail', () => button('同步作品').click());
    console.log(
      'CSV cancel/dedup/partial errors, 32 visible via paging, TOP 5 by metric, hide/restore persisted, overview, transcript search, failed sync retry: passed',
    );
    onceFail = 'creators.detail';
    const failedDetail = rpcAfter('creators.detail', () =>
      label('作品对比指标').selectOption('views'),
    );
    await failedDetail;
    await click('重新读取');
    await click('作品集合');
    const b = await add(B, 'tiktok', '3500');
    await show('仅导入作品，当前对标账号不支持同步。');
    assert.equal(await button('同步作品').count(), 0);
    assert.equal(await button('采集主页作品').count(), 0);
    await button('导入作品 CSV').waitFor();
    await named(A).check();
    await named(B).check();
    onceFail = 'benchmark.matrix';
    await t('creators-compare').click();
    await dialog.getByText(/读取暂时不可用/).waitFor();
    const m = await rpcAfter('benchmark.matrix', () => button('重试读取').click());
    assert.equal(m.ok, true);
    assert.equal(m.data.rows[0].sampleSize, 33);
    assert.equal(m.data.rows[1].sampleSize, 0);
    assert.equal(m.data.rows[1].monthlyCount, null);
    assert.equal(m.data.rows[1].hitRate, null);
    await dialog.getByText(/请先为/).waitFor();
    assert.ok(await button('生成 AI 对比报告').isDisabled());
    await page.keyboard.press('Escape');
    await click('隐藏博主');
    await click('已隐藏 1');
    await button('恢复跟踪').waitFor();
    await page.reload();
    await go('creators');
    await click('已隐藏 1');
    await click('恢复跟踪');
    await click('跟踪中 2');
    await label('搜索博主').fill('雾中');
    assert.equal(await row(A).count(), 0);
    await creators.locator('.creator-head-card').filter({ hasText: B }).waitFor();
    await label('搜索博主').fill('不存在的名称');
    await click('重置名单筛选');
    await select(B).click();
    const last = await imported(
      '标题,点赞,评论,链接\n湖畔001,280,2,https://synth.invalid/garden/0\n湖畔002,80,1,\n湖畔003,50,0,',
    );
    assert.equal(last.data.inserted, 3);
    await show('新增 3 条');
    await named(A).check();
    await named(B).check();
    await t('creators-compare').click();
    await button('生成 AI 对比报告').waitFor();
    assert.ok(await button('生成 AI 对比报告').isEnabled());
    console.log(
      'Two-creator matrix opened, missing data prevented generation, creators hidden/restored after reload, list filter, per-creator source scope: passed',
    );

    const provider = 'fixture',
      id = 'test-model';
    const frameworks = await api('frameworks.list');
    assert.ok(frameworks.length);
    const report = {
      commonPatterns: ['合成构图', '合成城市', '合成纪实'],
      eachCreatorEdge: [a, b].map(({ id, name }) => ({
        name,
        creatorId: id,
        moat: '本地取材',
        copyable: ['构图'],
        notCopyable: ['个人经历'],
      })),
      blueOceanGaps: [1, 2, 3].map((x) => ({
        gap: '空白' + x,
        evidence: '模拟证据' + x,
        angle: '模拟切口' + x,
      })),
      actionableTopics: [1, 2, 3, 4, 5].map((x) => ({
        title: '合成选题' + x,
        angle: '街道记录',
        whyItWorks: '合成可持续样本',
        frameworkId: frameworks[0].id,
        factHints: ['合成地点', '合成日期'],
      })),
    };
    let mode = 'delay',
      reply;
    const modelBodies = [];
    const fake = http.createServer(async (req, res) => {
      let body = '';
      for await (const piece of req) body += piece;
      modelBodies.push(body);
      const respond = () => {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: JSON.stringify(
                    mode === 'broken' ? { ...report, commonPatterns: null } : report,
                  ),
                },
              },
            ],
          }),
        );
      };
      if (mode === 'delay') {
        reply = respond;
        return;
      }
      respond();
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    try {
      await api('settings.saveCustomProviders', [
        {
          id: provider,
          name: '本机合成测试',
          baseUrl: 'http://127.0.0.1:' + fake.address().port,
          modelIds: [id],
        },
      ]);
      await api('settings.saveKey', { providerId: provider, key: 'synthetic-local-only' });
      await api('settings.saveDefaults', { chat: { provider, id } });
      const generate = () => button('生成 AI 对比报告').click();
      const waitModel = async () => {
        for (let i = 0; i < 100 && !reply; i++) await new Promise((r) => setTimeout(r, 30));
        assert.ok(reply, 'no local model request');
      };
      const hiddenID = db.prepare('SELECT id FROM creator_works WHERE title=?').get('湖畔001').id;
      await api('creators.setHidden', { id: b.id, workId: hiddenID, hidden: true });
      const pending = rpcAfter('benchmark.compare', generate);
      await waitModel();
      assert.equal(modelBodies[0].includes('湖畔001'), false);
      assert.equal(modelBodies[0].includes('湖畔002'), true);
      const cancelled = await rpcAfter('benchmark.cancel', () => button('取消生成').click());
      assert.equal(cancelled.data.cancelled, true);
      reply();
      reply = null;
      const stopped = await pending;
      assert.equal(stopped.ok, false);
      assert.equal(stopped.error.code, 'ERR_CANCELLED');
      assert.equal(count('benchmark_comparisons'), 0);
      const changing = rpcAfter('benchmark.compare', generate);
      await waitModel();
      await api('creators.setHidden', { id: a.id, hidden: true });
      reply();
      reply = null;
      const changed = await changing;
      assert.equal(changed.error.code, 'ERR_CONFLICT');
      assert.equal(count('benchmark_comparisons'), 0);
      await api('creators.setHidden', { id: a.id, hidden: false });
      await rpcAfter('benchmark.matrix', () => button('刷新对比').click());
      mode = 'broken';
      const failed = await rpcAfter('benchmark.compare', generate);
      assert.equal(failed.ok, false);
      assert.equal(count('benchmark_comparisons'), 0);
      await dialog.getByText(/报告字段不完整/).waitFor();
      mode = 'valid';
      db.exec(
        "CREATE TRIGGER prevent_save BEFORE INSERT ON benchmark_comparisons BEGIN SELECT RAISE(ABORT,'fixture'); END;",
      );
      const writeError = await rpcAfter('benchmark.compare', generate);
      assert.equal(writeError.error.code, 'ERR_DB');
      assert.equal(count('benchmark_comparisons'), 0);
      db.exec('DROP TRIGGER prevent_save');
      const ok = await rpcAfter('benchmark.compare', generate);
      assert.ok(ok.ok, JSON.stringify(ok.error));
      assert.equal(count('benchmark_comparisons'), 1);
      await dialog.getByText(/合成选题5/).waitFor();
      await click('完成');
      await page.reload();
      await go('creators');
      await click('历史报告');
      await dialog.getByText(/合成选题5/).waitFor();
      assert.equal(count('benchmark_comparisons'), 1);
      assert.equal(shots.filter((m) => m === 'benchmark.compare').length, 5);
      for (const width of [390, 1120, 1440]) {
        await page.setViewportSize({ width, height: 750 });
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        );
        assert.ok(await dialog.evaluate((x) => x.scrollWidth <= x.clientWidth + 1));
      }
      await page.keyboard.press('Escape');
      await button('历史报告').waitFor();
      assert.equal(await t('creators-add-url').count(), 0);
      assert.equal(platformRuns.filter((x) => x === 'creators.syncWorks').length, 3);
      assert.equal(platformRuns.filter((x) => x === 'creators.addFromUrl').length, 0);
      await click('删除');
      assert.equal(count('tracked_creators'), 2);
      assert.equal(shots.includes('creators.delete'), false);
      const legacy = '合成历史频道';
      const stamp = new Date().toISOString();
      db.prepare("INSERT INTO tracked_creators (id,platform,name,created_at,updated_at) VALUES ('legacy-x-platform','youtube',?,?,?)").run(legacy, stamp, stamp);
      db.prepare("INSERT INTO creator_works (id,creator_id,title,created_at,updated_at) VALUES ('legacy-work','legacy-x-platform','历史合成作品',?,?)").run(stamp, stamp);
      await page.reload();
      await go('creators');
      await select(legacy).click();
      await show('范围外历史账号');
      await show('历史合成作品');
      assert.equal(await button('导入作品 CSV').count(), 0);
      assert.equal(await button('同步作品').count(), 0);
      assert.deepEqual(err, []);
      assert.deepEqual(blocked, []);
      console.log(
        'Model (loopback): cancel, concurrent change, malformed report, DB failure, retry, one saved report, reopen without regeneration; 390/1120/1440; local-only profile failures: passed',
      );
    } finally {
      fake.close();
      fake.closeAllConnections();
    }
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
  for (const name of Object.keys(env))
    if (/^MEDIADESK_|^OPENAI_|^DEEPSEEK_/i.test(name)) delete env[name];
  const profile = path.join(tmp, 'profile');
  fs.mkdirSync(profile);
  const semaphore = http.createServer();
  await new Promise((r) => semaphore.listen(0, '127.0.0.1', r));
  fs.writeFileSync(
    path.join(profile, 'bridge.json'),
    JSON.stringify({
      port: semaphore.address().port,
      token: require('node:crypto').randomBytes(32).toString('hex'),
    }),
  );
  await new Promise((r) => semaphore.close(r));
  const child = spawn(exe, ['--serve', '127.0.0.1:' + port], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...env,
      MEDIADESK_WORKSPACE: workspace,
      MEDIADESK_USER_DATA: path.join(tmp, 'profile'),
      MEDIADESK_NO_UPDATE_CHECK: '1',
      MEDIADESK_PORT: String(port),
      HTTP_PROXY: 'http://127.0.0.1:1',
      HTTPS_PROXY: 'http://127.0.0.1:1',
      NO_PROXY: 'localhost,127.0.0.1',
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
      path.basename(tmp).startsWith('creators-journey-')
    ) {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
launch().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
