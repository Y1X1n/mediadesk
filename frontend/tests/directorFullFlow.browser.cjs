const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { sandbox } = require('./director/workspace.cjs');
const { addReferences, saveReviewedHistory, title, goal, original, draft, examples, quote, url } = require('./director/recording.cjs');
const { controlFileRead, importSubtitle } = require('./director/subtitle.cjs');
const { report, sha } = require('./director/report.cjs');

const desktop = { width: 1366, height: 910 };
const studio = '[data-testid="page-studio"]';
const navTo = async (page, key) => {
  const nav = page.getByTestId('nav-' + key);
  if (await nav.count()) {
    if (!await nav.isVisible()) await page.getByTestId('auxiliary-nav').locator('summary').click();
    await nav.click();
  } else {
    await page.locator('.page-finder-trigger').click();
    await page.getByRole('combobox', { name: '搜索页面' }).fill(key);
    await page.locator('#finder-' + key).click();
  }
};
const button = (area, name) => area.getByRole('button', { name, exact: true });
const text = (area, value) => area.getByText(value, { exact: true });
const editor = page => page.locator('[data-testid="script-editor"]:enabled');
const outline = page => page.getByRole('region', { name: '已确认的编导结构' });
const exactInput = (field, value) => field.evaluate((el, expected) => !el.disabled && el.value === expected, value);
const rpc = (page, method) => page.waitForResponse(res =>
  res.url().endsWith('/api/call') && res.request().method() === 'POST' && res.request().postDataJSON().method === method
).then(async response => {
  const result = await response.json();
  assert.ok(result.ok, method + ': ' + result.error?.message);
  return result.data;
});

async function save(page, content) {
  await editor(page).fill(content);
  const saved = rpc(page, 'script.save');
  await editor(page).press('Control+s');
  assert.ok((await saved).saved);
  await page.locator('[data-testid="version-list"] button:enabled').first().waitFor();
}

async function openPage(browser, origin, errors, calls) {
  const page = await browser.newPage({ viewport: desktop });
  page.setDefaultTimeout(9000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const req = route.request();
    if (!req.url().startsWith(origin + '/')) {
      errors.push('Unexpected external request');
      return route.abort();
    }
    if (req.method() === 'POST' && req.url() === origin + '/api/call') {
      const call = req.postDataJSON();
      calls.push(call);
      if (call.method === 'director.board' && call.args[1]?.action === 'analyze') {
        errors.push('Unexpected analysis request');
        return route.abort();
      }
    }
    return route.continue();
  });
  await controlFileRead(page);
  await page.goto(origin);
  await navTo(page, 'workspace');
  await page.getByTestId('new-project').waitFor();
  assert.equal(await page.locator('.app-shell,.sidebar-nav').count(), 0);
  assert.equal(await page.getByTestId('workspace-nav').count(), 1);
  for (const key of ['today','intel','editor','topics','scripts','methods','flows','options']) {
    await page.getByTestId('desk-' + key).waitFor();
  }
  await page.locator('.page-finder-trigger').click();
  for (const key of ['home', 'creators', 'discover', 'assets', 'topics', 'tasks', 'sources']) {
    await page.locator('#finder-' + key).waitFor({state:'attached'});
  }
  await page.keyboard.press('Escape');
  return page;
}

async function verifyEvidence(area) {
  const summary = text(area, '已选材料 · ' + examples[0][0]);
  await summary.focus();
  await summary.press('Enter');
  await text(area, '字幕 0:03.500–0:08.100').waitFor();
  await text(area, quote).waitFor();
  assert.equal(await area.getByRole('link', { name: '打开原片或原文' }).getAttribute('href'), url);
}

async function review(page, project, api, calls, capture, verifyDisk) {
  await page.getByTestId('open-director').click();
  const dock = page.getByTestId('director-desk');
  const click = name => button(dock, name).click();
  const primary = dock.locator('.director-footer .btn-primary');
  const sources = dock.getByLabel('当前项目素材');
  await text(dock, goal).waitFor();
  assert.equal(await dock.getByLabel('项目', { exact: true }).inputValue(), project.id);
  await click('素材');
  await text(dock, '从素材库选择').click();
  await click('按项目找对标');
  const picker = dock.getByLabel('选择本地素材');
  await text(picker, examples[0][0]).waitFor();
  await picker.getByText(/目标词/).first().waitFor();
  const recommended = await picker.locator('strong').allTextContents();
  assert.deepEqual(recommended.slice(0, 2).sort(), examples.slice(0, 2).map(row => row[0]).sort());
  assert.equal(recommended.at(-1), examples[2][0]);
  await picker.getByText(/缺少可用正文/).waitFor();
  await capture(page, '按选题找对标', '沿用项目目标。两条有正文的作品排在前面，只有标题的作品标明缺少正文。');
  await dock.getByLabel('素材关键词').fill('手机收音');
  await click('查找素材');
  for (const [title] of examples) {
    const option = picker.locator('.director-option').filter({ has: text(page, title) });
    await button(option, '加入项目').click();
    await text(sources.locator('article'), title).waitFor();
    assert.ok(await button(option, '已加入').isDisabled());
  }
  const imports = () => calls.filter(c => c.method === 'director.board' && c.args[1]?.action === 'import_source');
  await importSubtitle(page, dock, () => imports().length);
  assert.equal(imports()[0].args[0], project.id);
  await text(dock, '导入作品链接或字幕').click();
  await text(dock, '从素材库选择').click();
  await button(dock, '前往模型设置').waitFor();
  assert.equal(await button(dock, '分析对标与结构').count(), 0);
  assert.equal(await button(dock, '复核历史拆解').count(), 0);
  await capture(page, '缺少模型配置', '导入四个平台的素材后，未配置模型的项目可以进入设置，没有自动生成结构。');

  await click('前往模型设置');
  const chat = page.getByTestId('default-chat-model');
  await chat.waitFor();
  assert.doesNotMatch(await chat.innerText(), /Ollama/i);
  await chat.selectOption('deepseek:deepseek-chat');
  assert.equal(await page.locator('#model-utility').inputValue(), '');
  const saved = rpc(page, 'settings.saveDefaults');
  await page.getByTestId('save-default-models').click();
  await saved;
  await navTo(page, 'workspace');
  await page.getByTestId('open-director').click();
  await dock.getByText(/DeepSeek 尚未授权/).waitFor();
  assert.equal(await button(dock, '分析对标与结构').count(), 0);
  assert.equal(await dock.getByLabel('项目', { exact: true }).inputValue(), project.id);
  await api('settings.saveKey', { providerId: 'deepseek', key: 'not-for-network-use' });
  await click('重新载入');
  await text(dock, '分析模型 · DeepSeek / deepseek-chat（api.deepseek.com）').waitFor();
  await page.setViewportSize({ width: 460, height: 690 });
  const bounds = await dock.locator('.director-hint').first().boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 460);
  const dialog = page.waitForEvent('dialog');
  const clicked = click('分析对标与结构');
  const consent = await dialog;
  const message = consent.message();
  await consent.dismiss();
  await clicked;
  assert.match(message, /DeepSeek.*api\.deepseek\.com.*deepseek-chat.*只整理结构/);
  assert.equal((await api('director.board', project.id)).beats.length, 0);
  assert.equal(await button(dock, '确认结构').count(), 0);
  verifyDisk('取消分析后', original);
  await capture(page, '核对接收方并取消', '编导跟随明确指定的主力模型，发送前展示服务商、主机和模型。取消后项目没有新增段落。');
  await page.setViewportSize(desktop);
  await click('返回工作台');

  await saveReviewedHistory(api, project.id);
  await page.getByTestId('open-director').click();
  await click('复核历史拆解');
  await text(dock, '结构可确认').waitFor();
  const structure = dock.getByLabel('项目结构', { exact: true });
  await verifyEvidence(structure);
  verifyDisk('确认前', original);
  assert.equal(await primary.innerText(), '确认结构');
  await click('确认结构');
  await button(dock, '去主稿').waitFor();
  assert.equal(await primary.innerText(), '去主稿');
  assert.equal(await text(structure, '已确认').count(), 4);
  verifyDisk('确认后', original);
  await capture(page, '复核已保存的历史拆解', '单独检查已有拆解的项目。用键盘展开第 2 段，核对引文、原片链接和字幕区间。');
  const prompt = page.waitForEvent('dialog');
  const attempt = click('复核历史拆解');
  await (await prompt).dismiss();
  await attempt;
  assert.equal(await primary.innerText(), '去主稿');
  await click('去主稿');
  await outline(page).waitFor();
  await verifyEvidence(outline(page));
  assert.ok(await exactInput(editor(page), original));
  verifyDisk('进入主稿', original);
  assert.equal(calls.filter(c => c.method === 'script.save').length, 0);
  await capture(page, '带着依据写稿', '原稿的文件摘要没有变化。主稿旁可以直接查同一段字幕，无需退回工作台。', studio);
}

async function main() {
  const binary = path.resolve(process.argv[2]);
  const output = path.resolve(process.argv[3] || 'build/director/report');
  const { run, capture, finish, failure } = report(output, binary);
  const app = sandbox(binary);
  const errors = [], calls = [];
  let page, browser;
  try {
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
    const { origin, version, schema, started } = await app.start();
    Object.assign(run, { version, schema, chrome: browser.version() });
    page = await openPage(browser, origin, errors, calls);
    run.readyMs = Math.round(performance.now() - started);
    await page.getByTestId('new-project').click();
    await page.getByLabel('项目标题').fill(title);
    await page.getByLabel('项目目标（可选）').fill(goal);
    const created = rpc(page, 'projects.create');
    await button(page, '创建并写稿').click();
    const project = await created;
    const file = path.join(app.workspace, 'projects', project.folderRelPath, 'script.md');
    const verifyDisk = (stage, expected) => {
      const hash = sha(fs.readFileSync(file));
      assert.equal(hash, sha(expected));
      run.hashes[stage] = hash;
    };
    await save(page, original);
    await capture(page, '无模型手写', '从空工作区创建项目，填写一句目标，手写并保存开场。', studio);
    await button(page, '项目工作台').click();
    await addReferences(app.api);
    calls.length = 0;
    await review(page, project, app.api, calls, capture, verifyDisk);
    await save(page, draft);
    verifyDisk('人工保存', draft);
    await page.getByTestId('version-list').locator('button').nth(1).waitFor();
    await capture(page, '保存口播稿', '手写五段口播，使用 Ctrl+S 保存为历史版本，逐字核对项目文件。', studio);
    await button(page, '项目工作台').click();
    await button(page, '打开项目：' + title).click();
    await outline(page).waitFor();
    assert.ok(await exactInput(editor(page), draft));
    await page.close();
    const restarted = await app.start();
    page = await openPage(browser, restarted.origin, errors, calls);
    await button(page, '打开项目：' + title).click();
    await outline(page).waitFor();
    await verifyEvidence(outline(page));
    assert.ok(await exactInput(editor(page), draft));
    verifyDisk('进程重启后', draft);
    await capture(page, '重启后接着写', '关闭原浏览器上下文和 Go 服务。重新打开同一项目，主稿、已确认的结构和定位仍在。', studio);
    const versions = page.getByTestId('version-list').locator('button');
    await versions.last().click();
    const preview = page.getByRole('dialog', { name: /版本预览/ });
    await text(preview, original).waitFor();
    await page.getByTestId('apply-version').click();
    await preview.waitFor({ state: 'hidden' });
    assert.ok(await exactInput(editor(page), original));
    verifyDisk('恢复原稿', original);
    await versions.filter({hasText:'恢复历史前备份'}).first().click();
    assert.equal(await preview.locator('pre').textContent(), draft);
    await page.getByTestId('apply-version').click();
    await preview.waitFor({ state: 'hidden' });
    assert.ok(await exactInput(editor(page), draft));
    verifyDisk('找回口播稿', draft);
    await capture(page, '从备份找回新版', '先恢复开场原稿，再从恢复前的自动备份取回口播稿。两次恢复都核对磁盘内容。', studio);
    const board = await app.api('director.board', project.id);
    const ref = board.materials.find(item => item.url === url).id.slice('ref:'.length);
    await app.api('discover.setStatus', ref, 'hidden');
    await page.getByRole('status').filter({ hasText: '请在工作台' }).waitFor();
    assert.equal(await outline(page).count(), 0);
    await app.api('discover.setStatus', ref, 'active');
    await outline(page).waitFor();
    await verifyEvidence(outline(page));
    verifyDisk('素材隐藏并恢复后', draft);
    await app.api('director.board', project.id, { action: 'set_goal', revision: board.revision, goal: '这次只听房间里的环境声' });
    await page.getByRole('status').filter({ hasText: '请在工作台' }).waitFor();
    assert.equal(await outline(page).count(), 0);
    verifyDisk('目标变更后', draft);
    await capture(page, '目标变更后停止引用', '模拟另一窗口修改编导目标。编辑器撤下旧结构并提示复核，保留主稿。', studio);
    assert.deepEqual(errors, []);
    run.requests = calls.filter(c => c.method === 'director.board' && c.args[1]?.action === 'analyze').length;
    assert.equal(run.requests, 0);
    assert.ok(run.bytes <= 50 * 1024 ** 2);
    finish(fs.readFileSync(file, 'utf8'));
    console.log('PASS', path.join(output, 'index.html'));
  } catch (err) {
    await failure(page, err);
    throw err;
  } finally {
    await browser?.close();
    await app.dispose();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
