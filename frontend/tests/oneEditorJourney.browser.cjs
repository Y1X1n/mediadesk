// Uses the built Go app, an isolated workspace and the installed test browser.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function freePort() {
  const probe = http.createServer();
  await new Promise((done) => probe.listen(0, '127.0.0.1', done));
  const port = probe.address().port;
  await new Promise((done) => probe.close(done));
  return port;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'one-editor-journey-'));
  const workspace = path.join(tmp, 'workspace');
  const profile = path.join(tmp, 'profile');
  let child, browser, page;
  try {
    fs.mkdirSync(profile);
    fs.writeFileSync(path.join(profile, 'bridge.json'), JSON.stringify({ port: await freePort(), token: 'DirectorFixtureOnly0000000000000000000000' }));
    const port = await freePort();
    const origin = 'http://127.0.0.1:' + port;
    child = spawn(path.resolve(process.argv[2]), ['--serve', '127.0.0.1:' + port], {
      stdio: 'ignore',
      env: { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp, MEDIADESK_WORKSPACE: workspace,
        MEDIADESK_USER_DATA: profile, MEDIADESK_NO_UPDATE_CHECK: '1' },
    });
    const api = async (method, ...args) => {
      const r = await fetch(origin + '/api/call', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, args }),
      }).then((res) => res.json());
      assert.ok(r.ok, method + ': ' + r.error?.message);
      return r.data;
    };
    for (let i = 0; i < 60; i++) {
      const health = await fetch(origin + '/api/health').then((res) => res.json()).catch(() => null);
      if (health?.ok) break;
      if (i === 59) throw Error('isolated backend did not start');
      await new Promise((done) => setTimeout(done, 100));
    }
    const actual = await api('settings.info');
    assert.equal(actual.engine.workspaceRoot, workspace);
    const project = await api('projects.create', { title: '主稿合并验收' });
    const initial = '测试初稿。保证收益。内容仍需核对。';
    await api('script.save', { projectId: project.id, content: initial, forceSnapshot: true });
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
    const errors = [];
    const newPage = async () => {
      const result = await browser.newPage({ viewport: { width: 1120, height: 780 } });
      result.setDefaultTimeout(9000);
      result.on('pageerror', (err) => errors.push(err.message));
      result.on('dialog', (dlg) => dlg.accept());
      await result.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      await result.goto(origin);
      return result;
    };
    const commonEditor = (p) => p.locator('[data-testid="script-editor"]:enabled');
    const finderGo = async (p, key) => {
      await p.locator('.page-finder-trigger').click();
      await p.getByRole('combobox', { name: '搜索页面' }).fill(key);
      await p.locator('#finder-' + key).click();
    };
    const openOld = async (p) => {
      await finderGo(p, 'shortcopy');
      await p.getByLabel('关联项目', { exact: true }).selectOption(project.id);
      await commonEditor(p).waitFor();
    };
    const openStudio = async (p) => {
      await finderGo(p, 'workspace');
      await p.locator('#workspace-project-' + project.id).click();
      await commonEditor(p).waitFor();
    };
    page = await newPage();
    await openOld(page);
    assert.equal(await commonEditor(page).inputValue(), initial);
    await page.getByTestId('studio-review').click();
    const panel = page.getByTestId('studio-review-panel');
    await panel.getByRole('button', { name:'本地扫描', exact:true }).click();
    await panel.getByTestId('studio-review-hits').getByText('保证收益', { exact:true }).waitFor();
    await panel.getByRole('button', { name:'文案评分', exact:true }).click();
    await panel.getByRole('button', { name:'5 维爆款打分', exact:true }).waitFor();
    await panel.getByRole('button', { name:'确认定稿', exact:true }).click();
    await panel.getByRole('button', { name:'定稿前检查', exact:true }).click();
    await panel.getByRole('button', { name:'已核对风险，确认定稿', exact:true }).click();
    await panel.getByText('已记录这份主稿为定稿。没有发布。', { exact:true }).waitFor();
    await panel.getByRole('button', { name:'返回主稿', exact:true }).click();
    await page.getByTestId('studio-prep').waitFor();
    const other = await newPage();
    await openStudio(other);
    assert.equal(await commonEditor(other).inputValue(), initial);
    const newText = '第二个窗口保存的新主稿。';
    await commonEditor(other).fill(newText);
    const save = other.waitForResponse((resp) => resp.url().endsWith('/api/call') && resp.request().postDataJSON().method === 'script.save');
    await other.getByRole('button', { name:'保存版本', exact:true }).click();
    assert.ok((await (await save).json()).ok);
    const stale = '第一个窗口还没有保存的文字。';
    await commonEditor(page).fill(stale);
    await page.getByRole('button', { name:'保存版本', exact:true }).click();
    await page.getByTestId('conflict-banner').waitFor();
    assert.equal(await commonEditor(page).inputValue(), stale);
    assert.equal((await api('script.read', project.id)).content, newText);
    assert.deepEqual(errors, []);
    console.log('Verified same editor from both routes, local compliance, final approval, version history, and stale window rejection without losing its text.');
  } catch (err) {
    if (page) console.error((await page.locator('body').innerText()).slice(-1800));
    throw err;
  } finally {
    await browser?.close();
    if (child?.exitCode === null) {
      const done = once(child, 'exit');
      child.kill(); await done;
    }
    if (path.dirname(tmp) === path.resolve(os.tmpdir()) && path.basename(tmp).startsWith('one-editor-journey-')) fs.rmSync(tmp, { recursive: true, force: true });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
