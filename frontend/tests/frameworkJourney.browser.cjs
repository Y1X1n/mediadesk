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
const exe = path.resolve(process.argv[2] || 'build/mediadesk-journey.exe');
assert.ok(fs.statSync(exe).isFile());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'framework-journey-'));
const workspace = path.join(tmp, 'workspace');
let base;
const built = 'builtin-pain-reversal-v1';
const prefix = '合成试验' + Date.now().toString().slice(-6);
const person = prefix + '讲师';
const projA = prefix + '甲',
  projB = prefix + '乙';
const origin = '原稿乙：首版需完整保留，未确认不可覆盖。';
const shots = [],
  llm = [];
let mode = 'ok';
let db;
const fake = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  llm.push(JSON.stringify(body.messages));
  res.setHeader('Content-Type', 'application/json');
  const versions = ['实操', '复盘', '比较'].map((label, i) => ({
    label,
    angle: label,
    fullText:
      '合成候选' +
      (i + 1) +
      '：' +
      label +
      '。这是为验收制作的台词，晚风中走过公园，把相机放到同一位置，前后两次取景，比较不同的光线与颜色。随后回到家中整理记录、核对时间和照片。',
  }));
  await new Promise((r) => setTimeout(r, 200));
  res.end(
    JSON.stringify({
      choices: [
        {
          message: {
            role: 'assistant',
            content: JSON.stringify({ versions: mode === 'ok' ? versions : [] }),
          },
        },
      ],
    }),
  );
});
async function main() {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(7200);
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
    const nav = t('nav-' + key);
    if (await nav.count()) {
      if (!await nav.isVisible()) await t('auxiliary-nav').locator('summary').click();
      await nav.click();
    } else {
      await page.locator('.page-finder-trigger').click();
      await page.getByRole('combobox', { name: '搜索页面' }).fill(key);
      await page.locator('#finder-' + key).click();
    }
    await t('page-' + (key === 'shortcopy' ? 'studio' : key)).waitFor();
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
      'Only run this against the isolated framework test workspace',
    );
    db = new DatabaseSync(path.join(workspace, 'mediadesk.db'), { open: true });
    db.exec('PRAGMA busy_timeout=2000');
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const provider = 'fixture',
      id = 'test-model';
    const url = 'http://127.0.0.1:' + fake.address().port;
    await api('settings.saveCustomProviders', [
      { id: provider, name: '本机合成测试', baseUrl: url, modelIds: [id] },
    ]);
    await api('settings.saveKey', { providerId: provider, key: 'synthetic-local-only' });
    await api('settings.saveDefaults', { chat: { provider, id } });
    await page.goto(base);
    await go('accounts');
    await t('new-account').click();
    await t('account-name').fill(person);
    await page.locator('#account-role').fill('合成光影教室讲师');
    await t('save-account').click();
    await page.locator('[data-testid^="account-item-"]').filter({ hasText: person }).waitFor();
    await go('workspace');
    for (const [name, linked] of [
      [projA, false],
      [projB, true],
    ]) {
      await t('new-project').click();
      await t('create-project-title').fill(name);
      if (linked) await page.locator('#project-account').selectOption({ label: person });
      await t('create-project-submit').click();
      await t('create-project-modal').waitFor({ state: 'hidden' });
    }
    const projects = await api('projects.list');
    const A = projects.find((p) => p.title === projA),
      B = projects.find((p) => p.title === projB);
    assert.ok(A && B && B.accountId);
    await go('shortcopy');
    await page.locator('#script-draft:enabled').fill(origin);
    const save = await rpcAfter('script.save', () => button('保存版本').click());
    assert.ok(save.ok);
    assert.equal((await api('script.read', B.id)).content, origin);
    console.log('Chrome accounts and two projects; original B saved OK');
    await go('frameworks');
    await t('framework-grid').waitFor();
    const card = t('framework-' + built);
    const keyword = page.getByRole('searchbox', { name: '搜索框架名称或用途' });
    await keyword.fill('单案例实操法');
    await card.waitFor();
    await page.getByLabel('筛选平台', { exact: true }).selectOption('douyin');
    await button('痛点反转').click();
    await card.waitFor();
    await button('列表视图').click();
    const duplicated = await rpcAfter('frameworks.duplicate', () =>
      card.getByRole('button', { name: /^复制/ }).click(),
    );
    assert.ok(duplicated.ok, duplicated.error?.message);
    const copy = duplicated.data;
    const duplicate = t('framework-' + copy.id);
    const editor = t('framework-editor');
    await editor.waitFor();
    const template = prefix + '副本';
    assert.match(await page.locator('#fw-1').inputValue(), /副本/);
    await page.locator('#fw-1').fill(template);
    await page.locator('#fw-7-0').selectOption('pain');
    assert.match(copy.id, /^[a-f0-9-]+$/i);
    db.exec(
      "CREATE TRIGGER IF NOT EXISTS simulate_framework_editor_failure BEFORE UPDATE ON copy_frameworks WHEN OLD.id='" +
        copy.id +
        "' BEGIN SELECT RAISE(ABORT,'合成编辑失败'); END;",
    );
    try {
      const blockedSave = await rpcAfter('frameworks.update', () => button('保存修改').click());
      assert.equal(blockedSave.ok, false);
      await editor.locator('.fw-failure').waitFor();
      assert.equal(await page.locator('#fw-1').inputValue(), template);
    } finally {
      db.exec('DROP TRIGGER IF EXISTS simulate_framework_editor_failure');
    }
    const edited = await rpcAfter('frameworks.update', () => button('保存修改').click());
    assert.ok(edited.ok, edited.error?.message);
    await editor.waitFor({ state: 'hidden' });
    assert.equal(edited.data.slots[0].roleTag, 'pain');
    assert.equal((await api('frameworks.get', built)).slots[0].roleTag, 'hook');
    await duplicate.waitFor();
    assert.equal(await page.getByLabel('框架来源').inputValue(), 'mine');
    assert.match(await duplicate.innerText(), /副本/);
    console.log(
      'PASS: filtered duplicate -> auto-edit, SQLite save rejection retains fields, retry, original untouched',
    );
    const use = async () => {
      await t('framework-use-' + copy.id).click();
      await t('framework-generator').waitFor();
    };
    const dialog = t('framework-generator');
    const select = page.locator('#framework-project');
    const fact = (i) => page.locator('#source-fact-' + i);
    await use();
    await select.selectOption(A.id);
    await fact(0).fill('合成甲独有的第一项素材');
    await page.locator('#framework-persona').selectOption(B.accountId);
    await select.selectOption(B.id);
    assert.equal(await fact(0).inputValue(), '');
    assert.equal(await page.locator('#framework-persona').inputValue(), '');
    assert.match(await dialog.innerText(), new RegExp(person));
    await select.selectOption(A.id);
    assert.equal(await fact(0).inputValue(), '合成甲独有的第一项素材');
    assert.equal(await page.locator('#framework-persona').inputValue(), B.accountId);
    await select.selectOption(B.id);
    assert.equal(await button('核对后生成').isDisabled(), true);
    const values = ['合成乙素材：光影对照', '合成乙素材：周末教学', '合成乙素材：前后两张'];
    for (let i = 0; i < 3; i++) await fact(i).fill(values[i]);
    await button('稍后继续').click();
    await use();
    assert.equal(await select.inputValue(), B.id);
    assert.equal(await fact(2).inputValue(), values[2]);
    const before = (await api('script.versions', B.id)).length;
    await button('核对后生成').click();
    assert.equal(llm.length, 0);
    assert.match(await dialog.innerText(), /合成乙素材/);
    await button('返回修改').click();
    assert.equal(llm.length, 0);
    await button('核对后生成').click();
    mode = 'bad';
    const failed = await rpcAfter('frameworks.generate', () => button('确认生成 3 版候选').click());
    assert.ok(!failed.ok);
    await dialog.locator('.fw-failure').waitFor();
    assert.equal((await api('script.read', B.id)).content, origin);
    mode = 'ok';
    const result = await rpcAfter('frameworks.generate', () => button('确认生成 3 版候选').click());
    assert.ok(result.ok, result.error?.message);
    const resp = result.data;
    assert.equal(resp.versions.length, 3);
    assert.equal(llm.length, 2);
    assert.ok(
      llm[1].includes(person) && llm[1].includes(values[2]) && !llm[1].includes('合成甲独有'),
    );
    assert.equal((await api('script.read', B.id)).content, origin);
    assert.equal((await api('script.versions', B.id)).length, before);
    assert.equal((await api('frameworks.get', copy.id)).usageCount, 0);
    await dialog.locator('.fw-choices button').nth(1).click();
    await button('稍后继续').click();
    await go('workspace');
    await go('frameworks');
    await use();
    assert.match(await dialog.locator('.fw-candidate').innerText(), /合成候选2/);
    await button('采用第 2 版').click();
    await button('返回选稿').click();
    assert.equal((await api('script.read', B.id)).content, origin);
    await button('采用第 2 版').click();
    console.log(
      'PASS: A/B facts + roles, review before model, bad model response, only preview, close and reopen, no writes',
    );
    db.exec(
      "CREATE TRIGGER IF NOT EXISTS simulate_framework_apply_failure BEFORE UPDATE ON projects WHEN OLD.id='" +
        B.id +
        "' BEGIN SELECT RAISE(ABORT,'合成写入失败'); END;",
    );
    try {
      const rollback = await rpcAfter('frameworks.apply', () => button('确认写入第 2 版').click());
      assert.equal(rollback.ok, false);
      await dialog.locator('.fw-failure').waitFor();
      assert.equal((await api('script.read', B.id)).content, origin);
      assert.equal((await api('script.versions', B.id)).length, before);
      assert.equal((await api('frameworks.get', copy.id)).usageCount, 0);
    } finally {
      db.exec('DROP TRIGGER IF EXISTS simulate_framework_apply_failure');
    }
    await button('采用第 2 版').click();
    const applied = await rpcAfter('frameworks.apply', () => button('确认写入第 2 版').click());
    assert.ok(applied.ok, applied.error?.message);
    await page.locator('#open-generated:enabled').waitFor();
    const script = await api('script.read', B.id);
    assert.equal(script.content, resp.versions[1].fullText);
    assert.equal((await api('script.read', A.id)).content, '');
    const versions = await api('script.versions', B.id);
    assert.equal(versions.length, before + 4);
    const backup = versions.find((v) => v.label === '框架写入前的主稿');
    assert.equal(await api('script.readVersion', B.id, backup.relPath), origin);
    const duplicateResult = await (
      await page.request.post(base + '/api/call', {
        data: {
          method: 'frameworks.apply',
          args: [
            {
              projectId: B.id,
              frameworkId: copy.id,
              previewId: resp.previewId,
              choice: 1,
              confirmed: true,
            },
          ],
        },
      })
    ).json();
    assert.equal(duplicateResult.ok, false);
    assert.equal((await api('frameworks.get', copy.id)).usageCount, 1);
    await page.locator('#open-generated').click();
    await page.locator('#script-draft:enabled').waitFor();
    assert.equal(await page.locator('#script-draft').inputValue(), script.content);
    console.log(
      'PASS: late SQLite rollback, explicit retry selected #2, backup + three versions, duplicate rejected and main editor verified',
    );
    await page.locator('#script-draft').fill('未保存的乙稿');
    await go('frameworks');
    await use();
    await button('先处理未保存的稿件').waitFor();
    assert.equal(await button('核对后生成').isVisible(), false);
    await button('先处理未保存的稿件').click();
    await page.locator('#script-draft:enabled').waitFor();
    assert.equal(await page.locator('#script-draft').inputValue(), '未保存的乙稿');
    console.log('PASS: dirty script blocked, return preserves unsaved copy', { calls: llm.length });
    assert.deepEqual(err, []);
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
    fake.close();
  }
}
async function launch() {
  const portProbe = http.createServer();
  await new Promise((r) => portProbe.listen(0, '127.0.0.1', r));
  const { port } = portProbe.address();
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
      path.basename(tmp).startsWith('framework-journey-')
    ) {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
launch().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
