const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { sandbox } = require('./director/workspace.cjs');

const LONG_GREETING =
  '哈喽大家好，姐妹们，家人们，今天给大家分享一个我最近每天都在用的玄关布置小方法，' +
  '不用爬高也不用买一堆装饰，直接放在门口就能看到很舒服的节日氛围，朋友来家里第一眼就会问链接，' +
  '周末想快速布置又怕麻烦的家庭用户真的可以试试看，我放在鞋柜旁、换鞋凳旁和客厅角落都很协调。';

function scriptPayload(title) {
  return JSON.stringify({
    title,
    language: 'zh',
    targetPace: 240,
    shots: [
      {
        stage: 'hook', durationSec: 3, visual: '双手松手让装饰球稳稳立在玄关地面',
        spoken: '哈喽大家好，' + LONG_GREETING, subtitle: '松手就立住', proofNote: '松手稳立特写',
        actionSec: 0.6, factKeys: ['size'],
      },
      {
        stage: 'proof', durationSec: 6, visual: '拿卷尺贴近球体实测四十厘米并展示底部配重',
        spoken: '实测直径四十厘米，放在门口很稳，提醒大家气泵不含需自备。',
        subtitle: '直径 40cm｜气泵不包含', proofNote: '卷尺与底部配重近景', actionSec: 1, factKeys: ['size', 'excluded'],
      },
    ],
  });
}

async function startFakeAi() {
  const prompts = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      prompts.push(raw);
      let content;
      if (raw.includes('详情文案原文')) {
        content = JSON.stringify({
          productName: '40cm 充气圣诞装饰球',
          market: '美国 / 英语',
          audienceNote: '周末布置玄关和客厅的家庭用户',
          facts: [
            { field: 'size', value: '直径 40cm', status: 'confirmed', source: '详情页' },
            { field: 'excluded', value: '气泵不包含', status: 'confirmed', source: '包装清单' },
            { field: 'material', value: 'PVC 材质', status: 'confirmed', source: '详情页' },
          ],
          unknownGaps: ['户外抗风等级'],
        });
      } else if (raw.includes('7 个必填维度')) {
        content = JSON.stringify({
          summary: '手部桌面实拍，结构稳定可复刻',
          presenceMode: { form: '手部桌面实拍', faceOnCamera: false, depersonifyLevel: '高', replicabilityScore: 89, note: '换普通人桌面即可拍' },
          topicAngles: [{ name: '玄关松手实测', share: 60 }, { name: '门厅多场景', share: 40 }],
          structureDist: [{ name: 'A_fast_proof', share: 70 }, { name: 'B_myth_trust', share: 20 }, { name: 'D_story_arc', share: 10 }],
          shellDist: [{ name: '实拍对比', share: 80 }, { name: '一镜到底', share: 20 }],
          hitPattern: { windowDays: 30, publishedCount: 30, hitCount: 6, hitRate: 20, isRacing: true, raceNote: '同中后段换不同前3秒' },
          visualAndCopyBank: { visualHooks: ['玄关松手立住'], openingPatterns: ['哈喽大家好，先看这一秒'] },
          commentPainGaps: ['是不是很容易倒', '气泵送不送'],
          eliminationRisks: [],
          grade: 'A',
        });
      } else if (raw.includes('5 层骨相')) {
        content = JSON.stringify({
          summary: '跨类目松手视觉反差留人', angle: '结果前置', format: '桌面实拍',
          shellStatus: 'shootable', shellReason: '桌面即可复刻',
          hookAnatomy: {
            hookCategory: 'visual_contrast', firstFrameVisual: '玄关近景松手球稳稳立住',
            openingCopy: '哈喽大家好，松手它竟然自己站住了', overlayText: '松手就立住',
            stopScrollWhy: '打破必须挂树的常识', payoffTimeSec: 3,
          },
          structureBeats: {
            structureType: 'A_fast_proof', totalSec: 28, avgShotSec: 2.8,
            beats: [
              { stage: 'hook', timeHint: '0-3s', shotCount: 1, visualMove: '松手立球', copyFunction: '反常识开场' },
              { stage: 'proof', timeHint: '3-12s', shotCount: 2, visualMove: '卷尺实测', copyFunction: '规格锚定' },
            ],
          },
          proofEngine: { proofType: '现场实测', keyProofAction: '松手站立即刻推倒再复立', reproducibility: 'desktop_easy' },
          copyAndRetention: { toneFeatures: ['像邻居聊天'], retentionHooks: ['中段反问为什么不会滚'], commentPainPoints: ['是不是很容易倒'] },
          hookSix: { firstFrame: '松手立住', whyStay: '反常识' },
          progression: [{ stage: 'hook', timeHint: '0-3s', visualMove: '松手', copyMove: '反问' }],
          commentPainPoints: ['气泵送不送'],
          migration: {
            borrowLayer: 'structure', adaptationNotes: '换成自家 40cm 球实测',
            segmentMapping: [
              { origMove: '松手立住', ourVisual: '自家球松手立住', ourFactKeys: ['size'], ourCopyIntent: '反常识开场' },
              { origMove: '卷尺实测', ourVisual: '卷尺贴边实测 40cm', ourFactKeys: ['size', 'excluded'], ourCopyIntent: '规格锚定并标注不含气泵' },
            ],
            factRedlines: ['标注气泵不包含'], factWarnings: ['标明不含气泵'],
          },
          suggestedCorpus: [
            { category: 'hook', title: '松手站立钩子', content: '哈喽大家好，松手它竟然自己站住了', tags: ['反差'] },
            { category: 'proof', title: '松手推倒复立实证', content: '同一镜头松手立住再轻推复立', tags: ['实测'] },
          ],
        });
      } else if (raw.includes('母片 5 维控制变量')) {
        content = JSON.stringify({
          variants: ['V1 换视觉第一帧', 'V2 换痛点场景', 'V3 换情绪切口', 'V4 倒叙高潮前置', 'V5 评论区高频追问开场'].map((suffix, i) => ({
            titleSuffix: suffix,
            testVariable: suffix,
            hookShot: {
              stage: 'hook', durationSec: 3,
              visual: `倒叙从高处松手球落地稳停第${i + 1}版`, spoken: '哈喽大家好，先看它落地这一秒',
              subtitle: '松手稳立', proofNote: '落地稳停特写', actionSec: 0.6, factKeys: ['size'],
            },
          })),
        });
      } else {
        content = scriptPayload('跨类目迁移长问候脚本');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, prompts, close: () => new Promise((r) => server.close(r)) };
}

async function configureFakeModel(app, baseUrl) {
  await app.api('settings.saveCustomProviders', [{ id: 'e2efixture', name: 'E2E Fixture', baseUrl, modelIds: ['fixture-v21'] }]);
  await app.api('settings.saveKey', { providerId: 'e2efixture', key: 'synthetic-only-v21' });
  await app.api('settings.saveDefaults', {
    chat: { provider: 'e2efixture', id: 'fixture-v21' },
    utility: { provider: 'e2efixture', id: 'fixture-v21' },
  });
}

async function poll(fn, timeoutMs = 6000, intervalMs = 80) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('poll timeout');
}

async function main() {
  const app = sandbox(path.resolve(process.argv[2] || 'build/director/candidate'));
  const out = path.resolve('build/director/playbook');
  fs.mkdirSync(out, { recursive: true });
  const fakeAi = await startFakeAi();
  let browser, page;
  const errors = [];
  try {
    const { origin } = await app.start();
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
    page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
    page.setDefaultTimeout(7000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) =>
      route.request().url().startsWith(origin + '/') ? route.continue() : route.abort(),
    );

    const test = (id) => page.getByTestId(id);
    const navTo = async (key) => {
      const nav = test('nav-' + key);
      if (await nav.count()) {
        if (!await nav.isVisible()) await test('auxiliary-nav').locator('summary').click();
        await nav.click();
      } else {
        await page.locator('.page-finder-trigger').click();
        await page.getByRole('combobox', { name: '搜索页面' }).fill(key);
        await page.locator('#finder-' + key).click();
      }
    };
    await page.goto(origin);
    await navTo('playbook');
    await test('page-playbook').waitFor();

    // 1. Create product archive
    await test('playbook-new-product').click();
    const form = test('playbook-create-form');
    await form.locator('input').nth(0).fill('40cm 充气圣诞装饰球');
    await form.locator('input').nth(1).fill('美国 / 英语');
    await test('playbook-create-submit').click();
    await test('fact-edit-size').waitFor();

    // 2. Record confirmed facts (size + excluded accessory)
    await test('fact-edit-size').click();
    await page.locator('.pb-fact-form textarea').fill('直径 40cm，实测误差 ±1cm');
    await page.getByRole('button', { name: '保存事实', exact: true }).click();
    await page.getByText('直径 40cm，实测误差 ±1cm').waitFor();

    await test('fact-edit-excluded').click();
    await page.locator('.pb-fact-form textarea').fill('气泵不包含，需自备或单独购买');
    await page.getByRole('button', { name: '保存事实', exact: true }).click();
    await page.getByText('气泵不包含，需自备或单独购买').waitFor();

    await page.screenshot({ path: path.join(out, 'playbook-facts-light.png'), animations: 'disabled' });

    // 3. Switch to matrix tab and add a P1 idea manually
    await test('playbook-tab-matrix').click();
    await test('playbook-new-idea').click();
    const dlg = test('playbook-idea-dialog');
    await dlg.waitFor();
    const inputs = dlg.locator('.pb-form-grid input');
    await inputs.nth(0).fill('周末布置玄关的家庭用户');
    await inputs.nth(1).fill('圣诞树已挂满，门厅依然空荡');
    await inputs.nth(2).fill('低成本提升多空间节日氛围');
    await inputs.nth(3).fill('不止挂树，也能独立立在地面');
    await inputs.nth(4).fill('40cm 可挂可立双用法');
    await inputs.nth(5).fill('使用方式拓展');
    await inputs.nth(8).fill('松手让球稳稳立在玄关地板上');
    await inputs.nth(9).fill('打破圣诞球只能挂树枝的刻板印象');
    await inputs.nth(10).fill('为什么放地上不会滚走');
    await inputs.nth(11).fill('展示底部配重与顶部挂环实拍');
    await inputs.nth(12).fill('一镜到底实拍松手站立与门框对比');
    await inputs.nth(15).fill('画面出现打气筒时标注气泵不包含');
    await dlg.getByRole('button', { name: '尺寸 / 规格', exact: true }).click();
    await dlg.getByRole('button', { name: '不包含的配件', exact: true }).click();
    // Score 2 across all 5 dimensions -> 10/10 P1
    const scoreItems = dlg.locator('.pb-score-item');
    for (let i = 0; i < 5; i++) {
      await scoreItems.nth(i).getByRole('button', { name: '2', exact: true }).click();
    }
    await test('playbook-idea-save').click();
    await dlg.waitFor({ state: 'hidden' });

    const ideaRow = test('playbook-idea-C01');
    await ideaRow.waitFor();
    assert.ok((await ideaRow.innerText()).includes('10分'));
    await page.screenshot({ path: path.join(out, 'playbook-matrix-light.png'), animations: 'disabled' });

    // 4. Test dark warm-amber theme toggle
    await test('theme-toggle').click();
    assert.equal(await page.evaluate(() => document.body.dataset.theme), 'amber-dark');
    await page.screenshot({ path: path.join(out, 'playbook-matrix-dark.png'), animations: 'disabled' });
    await test('theme-toggle').click();
    assert.equal(await page.evaluate(() => document.body.dataset.theme), 'amber-light');

    // 5. Promote P1 idea to director project -> lands on workspace with new project
    await ideaRow.click();
    await test('playbook-promote-btn').click();
    await page.getByTestId('page-workspace').waitFor();

    // 6. M2: Sourcing 3-tier pool -> intake reference -> frosted breakdown dialog -> jump to Shot Scripts
    await navTo('sourcing');
    await test('page-sourcing').waitFor();
    await test('sourcing-open-add').click();
    const addForm = test('sourcing-add-form');
    await addForm.locator('input').nth(0).fill('跨类目松手立球强钩子参考');
    await addForm.locator('input').nth(1).fill('家居实测号');
    await addForm.locator('textarea').nth(0).fill('圣诞球不一定非要挂树上，直接立在玄关门口也能出氛围');
    await test('sourcing-add-submit').click();
    await test('sourcing-item').first().waitFor();
    await page.screenshot({ path: path.join(out, 'sourcing-light.png'), animations: 'disabled' });

    await test('sourcing-item').first().click();
    await test('sourcing-breakdown-dialog').waitFor();
    await test('sourcing-to-script').click();

    // 7. M2: Shot Scripts workbench -> create blank script -> verify live duration budget table
    await test('page-scripts').waitFor();
    await test('script-new-blank').click();
    await test('script-item-S01').waitFor();
    await test('script-duration-audit').waitFor();
    assert.ok((await test('script-duration-audit').innerText()).includes('通过时长与密度校验'));
    await page.screenshot({ path: path.join(out, 'scripts-light.png'), animations: 'disabled' });

    // 8. M3: Video Review workbench -> submit V1 cut -> approve
    await navTo('review');
    await test('page-review').waitFor();
    await test('review-submit-form').locator('textarea').fill('初剪 V1：前 3 秒松手稳立特写，第 6 秒已加不含气泵花字');
    await test('review-create-btn').click();
    await test('review-item-V1').waitFor();
    await test('review-approve-btn').click();
    await page.screenshot({ path: path.join(out, 'review-light.png'), animations: 'disabled' });

    // 9. M4: Performance & Retro -> bind published script -> import CSV -> promote mother back to sourcing
    await navTo('performance');
    await test('page-performance').waitFor();
    await test('perf-open-bind').click();
    const bindForm = test('perf-bind-form');
    await bindForm.locator('input').nth(0).fill('7499999999999999');
    await bindForm.locator('input').nth(1).fill('https://www.tiktok.com/@shop/video/7499999999999999');
    await test('perf-bind-submit').click();
    await test('perf-row-S01').waitFor();

    await test('perf-open-csv').click();
    await test('perf-csv-form')
      .locator('textarea')
      .fill('脚本编号,播放,点赞,评论,3秒留存,完播率,点击率\nS01,42000,2800,310,46,25,3.1');
    await test('perf-csv-submit').click();
    await page.getByText('起量母片 · 裂变3–5变体').waitFor();
    await page.screenshot({ path: path.join(out, 'performance-light.png'), animations: 'disabled' });

    await test('perf-row-S01').click();
    await test('perf-retro-dialog').waitFor();
    await test('perf-promote-mother').click();
    await page.getByText('★ 已晋升自营母片').waitFor();
    await page.keyboard.press('Escape');
    await test('perf-retro-dialog').waitFor({ state: 'hidden' });

    // ================= V21 full business loop =================
    await configureFakeModel(app, fakeAi.url);
    await page.reload();
    await page.getByTestId('page-home').waitFor();
    const productList = await app.api('playbook.list');
    const productId = productList[0].id;
    const settle = async () => {
      await page.locator('.toast:visible').first().waitFor({ state: 'hidden', timeout: 2500 }).catch(() => {});
    };

    // 1) Paste raw product copy -> one-click AI fact extraction (never auto-confirms) -> SOP rules center
    await navTo('playbook');
    await test('page-playbook').waitFor();
    await test('playbook-extract-facts').click();
    await test('fact-extract-dialog').waitFor();
    await test('fact-extract-text').fill('详情文案原文：40cm 圣诞装饰球，PVC 材质，单个装，气泵不包含需自备。');
    await test('fact-extract-submit').click();
    await test('fact-extract-dialog').waitFor({ state: 'hidden' });
    const extractedDetail = await app.api('playbook.get', productId);
    const extractedMaterial = extractedDetail.facts.find((f) => f.field === 'material');
    assert.ok(extractedMaterial && extractedMaterial.status !== 'confirmed', 'AI 提取事实不得自动标 confirmed');
    await page.getByText('PVC 材质').first().waitFor();

    await test('playbook-tab-rules').click();
    await test('rules-panel').waitFor();
    assert.equal(await page.locator('[data-testid^="rules-structure-"]').count(), 4, '应展示 4 套视频结构骨架');
    assert.equal(await page.locator('.v21-hook-grid .v21-edit-card').count(), 6, '应展示 6 类钩子模板');
    const hypeValue = await test('rules-hype-words').inputValue();
    assert.ok(hypeValue.includes('全网第一') && hypeValue.includes('必火'), '默认禁词应包含夸大承诺词');
    assert.ok(!/哈喽|大家好|姐妹们|家人们/.test(hypeValue), '禁词库绝不能包含问候语');
    const rulesText = await test('rules-panel').innerText();
    assert.ok(rulesText.includes('不限字数') && rulesText.includes('允许自然口播问候语'));
    assert.ok((await test('rules-greeting-chips').innerText()).includes('哈喽大家好'));
    await test('rules-save-btn').click();
    await page.getByText(/SOP 规则已保存/).waitFor();
    await settle();
    await page.screenshot({ path: path.join(out, 'rules-light-v21.png'), animations: 'disabled' });

    // 2) Add benchmark account -> 7-dimension CT breakdown -> markdown export in workspace
    await test('playbook-tab-accounts').click();
    await test('accounts-panel').waitFor();
    await test('account-new-toggle').click();
    await test('account-name-input').fill('家居实拍研究所');
    await test('account-handle-input').fill('home_lab');
    await test('account-followers-input').fill('36000');
    await test('account-works-input').fill('玄关松手立球实测 | 120000 | 9800\n门厅对比实验 | 86000 | 5200');
    await test('account-notes-input').fill('近30天手部桌面实拍，结构稳定反复用');
    await test('account-save-btn').click();
    const accountCard = test('account-card-home_lab');
    await accountCard.waitFor();
    assert.ok((await accountCard.innerText()).includes('待拆解'));
    await test('account-analyze-home_lab').click();
    await test('account-ct-drawer').waitFor();
    const drawerText = await test('account-ct-drawer').innerText();
    assert.ok(drawerText.includes('A_fast_proof') && drawerText.includes('89') && drawerText.includes('可复刻评级'), '账号 7 维 CT 展示不完整');
    await page.screenshot({ path: path.join(out, 'accounts-light-v21.png'), animations: 'disabled' });
    await test('account-ct-drawer').locator('.v21-modal-foot button').click();
    await test('account-ct-drawer').waitFor({ state: 'hidden' });
    const accountExportDir = path.join(app.workspace, '02_拆解档案_breakdowns', 'accounts');
    const accountMdFile = fs.readdirSync(accountExportDir).find((f) => f.endsWith('.md'));
    assert.ok(accountMdFile, '账号 CT 应导出 .md 到 02_拆解档案_breakdowns/accounts/');
    const accountMd = fs.readFileSync(path.join(accountExportDir, accountMdFile), 'utf8');
    assert.ok(accountMd.includes('7 维内容 CT') && accountMd.includes('A_fast_proof') && accountMd.includes('一票淘汰红线'));

    // 3) Simulated Chrome extension delivery -> auto 5-layer breakdown + corpus + migration draft in inbox
    const ingest = await app.api('extension.ingestNetworkPayload', {
      sourceType: 'radar_drop',
      platform: 'douyin',
      productId,
      url: 'https://www.douyin.com/video/777123456',
      title: '跨类目刷感片：玄关松手立住',
      externalId: 'dy-777123456',
      accountHandle: 'radar_creator',
      transcript: '哈喽大家好，把一个圆球放在门口松手，它居然稳稳站住了，推一下也不倒。',
      comments: [{ text: '这个底座是不是很重？', likes: 88 }],
      metrics: { views: 520000, likes: 88000 },
    });
    assert.equal(ingest.dispatched, true, 'radar_drop 应自动异步派发跨类目迁移');
    const crossRefId = ingest.reference.id;
    const migrated = await poll(async () => {
      const scs = await app.api('playbook.listScripts', { productId });
      return scs.items.find((s) => s.referenceId === crossRefId) || null;
    }, 9000);
    assert.equal(migrated.saveState, 'draft');
    assert.equal(migrated.audit.passed, true);
    assert.ok(migrated.citations.length >= 2, '迁移脚本应自动带拆片/语料引用快照');
    const refsAfterCross = await app.api('playbook.listReferences', { productId });
    const crossRef = refsAfterCross.items.find((r) => r.id === crossRefId);
    assert.ok(crossRef.breakdown.hookAnatomy && crossRef.breakdown.structureBeats && crossRef.breakdown.proofEngine && crossRef.breakdown.copyAndRetention, '5 层骨相不完整');
    assert.ok(crossRef.breakdown.suggestedCorpus.length >= 2, '应自动提炼候选语料');
    const corpusAfterCross = await app.api('corpus.list', { productId });
    const autoCorpus = corpusAfterCross.items.filter((c) => c.sourceId === crossRefId && c.sourceType === 'breakdown');
    assert.ok(autoCorpus.length >= 2, '自动提炼语料应已收入语料库');
    const alreadyCitedCorpusIds = new Set(migrated.citations.filter((c) => c.kind === 'corpus').map((c) => c.id));
    const citedCorpus = autoCorpus.find((c) => !alreadyCitedCorpusIds.has(c.id)) || autoCorpus[0];
    await navTo('inbox');
    await test('page-inbox').waitFor();
    const inboxScriptCard = test(`inbox-script-${migrated.code}`);
    await inboxScriptCard.waitFor();
    assert.ok((await inboxScriptCard.innerText()).includes('底线门禁通过'));
    await page.screenshot({ path: path.join(out, 'inbox-light-v21.png'), animations: 'disabled' });

    // 4) Local asset import + basket, @ citations on script -> long greeting AI script -> save final -> V1–V5 variants
    const fixturesDir = path.join(app.workspace, 'fixtures');
    fs.mkdirSync(fixturesDir, { recursive: true });
    const fixturePath = path.join(fixturesDir, 'proof-clip.mp4');
    fs.writeFileSync(fixturePath, 'synthetic-proof-clip-bytes-v21');
    await navTo('assets');
    await test('page-assets').waitFor();
    await test('asset-import-toggle').click();
    await test('asset-path-input').fill(fixturePath);
    await test('asset-title-input').fill('卷尺实测证明镜头');
    await test('asset-kind-select').selectOption('broll_proof');
    await test('asset-duration-input').fill('4.2');
    await test('asset-import-submit').click();
    const asset = await poll(async () => {
      const res = await app.api('asset.list', { productId });
      return res.items.find((a) => a.title === '卷尺实测证明镜头') || null;
    });
    const assetCard = test(`asset-card-${asset.id}`);
    await assetCard.waitFor();
    assert.ok((await assetCard.innerText()).includes('broll_proof') || (await assetCard.innerText()).includes('实拍证明'));
    await test(`asset-cite-${asset.id}`).click();
    await test('lib-tab-corpus').click();
    const corpusCard = test(`corpus-card-${citedCorpus.id}`);
    await corpusCard.waitFor();
    await test(`corpus-cite-${citedCorpus.id}`).click();
    await settle();
    await page.screenshot({ path: path.join(out, 'assets-light-v21.png'), animations: 'disabled' });

    await navTo('inbox');
    await test('page-inbox').waitFor();
    await test(`inbox-script-${migrated.code}`).getByRole('button', { name: '编辑', exact: true }).click();
    await test('page-scripts').waitFor();
    await test('script-citation-open').click();
    await test('citation-picker').waitFor();
    await test('citation-tab-fact').click();
    await test('citation-item-fact-size').waitFor();
    await test('citation-item-fact-size').click();
    await test('citation-tab-corpus').click();
    await test(`citation-item-corpus-${citedCorpus.id}`).waitFor();
    await test(`citation-item-corpus-${citedCorpus.id}`).click();
    await test('citation-tab-asset').click();
    await test(`citation-item-asset-${asset.id}`).waitFor();
    await test(`citation-item-asset-${asset.id}`).click();
    await test('citation-picker-done').click();
    await test('citation-picker').waitFor({ state: 'hidden' });
    const citationBarText = await test('script-citations-bar').innerText();
    assert.ok(citationBarText.includes('尺寸 / 规格') && citationBarText.includes(citedCorpus.title) && citationBarText.includes('卷尺实测证明镜头'), '@引用栏未展示事实/语料/素材: ' + citationBarText);

    const beforeGen = await app.api('playbook.listScripts', { productId });
    const beforeGenIds = new Set(beforeGen.items.map((s) => s.id));
    await test('script-open-ai').click();
    await test('script-gen-structure').selectOption('A_fast_proof');
    await test('script-gen-hook').selectOption('visual_contrast');
    await page.getByRole('button', { name: '确认发送生成脚本', exact: true }).click();
    const generated = await poll(async () => {
      const res = await app.api('playbook.listScripts', { productId });
      return res.items.find((s) => !beforeGenIds.has(s.id)) || null;
    }, 9000);
    assert.equal(generated.audit.passed, true, '长问候语脚本不得被字数/问候语阻断');
    assert.equal(generated.audit.blockers.length, 0);
    assert.ok(generated.script.shots[0].spoken.startsWith('哈喽大家好') && generated.script.shots[0].spoken.length > 100, '脚本应保留自然问候语与长口播');
    assert.ok(generated.citations.some((c) => c.kind === 'fact') && generated.citations.some((c) => c.kind === 'corpus') && generated.citations.some((c) => c.kind === 'asset'), '引用快照应包含事实/语料/素材');
    await page.waitForFunction(() => document.querySelector('[data-testid="script-save-state"]')?.textContent?.includes('草稿区'));
    await test('script-info-reference').waitFor();
    assert.ok((await test('script-info-reference').innerText()).includes('参考朗读约'));
    assert.equal(await test('script-blockers').count(), 0, '不应出现字数/问候阻断');

    await test('script-save-final-btn').click();
    const saved = await poll(async () => {
      const row = await app.api('playbook.getScript', generated.id);
      return row.saveState === 'saved' ? row : null;
    }, 7000);
    await page.waitForFunction(() => document.querySelector('[data-testid="script-save-state"]')?.textContent?.includes('已保存定稿'));
    assert.ok(saved.audit.passed && saved.saveState === 'saved');
    const finalDir = path.join(app.workspace, '03_已保存成品_outputs', 'scripts_final');
    const finalFiles = fs.readdirSync(finalDir);
    const finalMdName = finalFiles.find((f) => f.startsWith(saved.code + '_') && f.endsWith('.md'));
    assert.ok(finalMdName, '保存定稿应同步导出 .md 到 03_已保存成品_outputs/scripts_final/');
    const finalMd = fs.readFileSync(path.join(finalDir, finalMdName), 'utf8');
    assert.ok(finalMd.includes('哈喽大家好') && finalMd.includes('松手'));
    await test('script-save-final-btn').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(out, 'scripts-light-v21.png'), animations: 'disabled' });

    await test('script-fork-hooks').click();
    const variants = await poll(async () => {
      const res = await app.api('playbook.listScripts', { productId });
      const list = res.items.filter((s) => s.variantType === 'hook_variant' && s.parentScriptId === saved.id);
      return list.length >= 5 ? list : null;
    }, 9000);
    assert.equal(variants.length, 5, '应生成 V1–V5 共 5 版控制变量变体');
    for (const v of variants) {
      assert.equal(v.audit.passed, true, `变体 ${v.code} 底线门禁应通过`);
      assert.deepEqual(v.script.shots.slice(1), saved.script.shots.slice(1), '变体第 2 镜起后段必须与母片完全一致');
    }

    // 5) Draft delete -> trash -> restore; delete source corpus & verify citation snapshot survives; archive failed -> anti_pattern
    const beforeBlank = await app.api('playbook.listScripts', { productId });
    const beforeBlankIds = new Set(beforeBlank.items.map((s) => s.id));
    await test('script-new-blank').click();
    const waste = await poll(async () => {
      const res = await app.api('playbook.listScripts', { productId });
      return res.items.find((s) => !beforeBlankIds.has(s.id)) || null;
    }, 7000);
    await test(`script-item-${waste.code}`).waitFor();
    await test('script-delete-btn').click();
    await poll(async () => {
      const trashRes = await app.api('trash.list', { productId });
      return trashRes.items.some((it) => it.kind === 'script' && it.id === waste.id) || null;
    });
    await navTo('assets');
    await test('page-assets').waitFor();
    await test('lib-tab-trash').click();
    await test(`trash-item-script-${waste.id}`).waitFor();
    await test(`trash-restore-script-${waste.id}`).click();
    await poll(async () => {
      const res = await app.api('playbook.listScripts', { productId });
      return res.items.some((s) => s.id === waste.id) || null;
    });

    await test('lib-tab-corpus').click();
    await test(`corpus-card-${citedCorpus.id}`).waitFor();
    await test(`corpus-delete-${citedCorpus.id}`).click();
    await test(`corpus-card-${citedCorpus.id}`).waitFor({ state: 'detached' });
    await test('lib-tab-trash').click();
    await test(`trash-item-corpus-${citedCorpus.id}`).waitFor();
    await test(`trash-purge-corpus-${citedCorpus.id}`).click();
    await test(`trash-item-corpus-${citedCorpus.id}`).waitFor({ state: 'detached' });
    const snapshotAfterPurge = await app.api('playbook.getScript', saved.id);
    const survived = snapshotAfterPurge.citations.find((c) => c.kind === 'corpus' && c.id === citedCorpus.id);
    assert.ok(survived && survived.title && survived.content, '删除原始语料后已保存脚本引用快照必须完整');
    await navTo('scripts');
    await test('page-scripts').waitFor();
    await test(`script-item-${saved.code}`).click();
    await test(`script-citation-corpus-${citedCorpus.id}`).waitFor();
    assert.ok((await test(`script-citation-corpus-${citedCorpus.id}`).innerText()).includes(citedCorpus.title));

    await test('script-archive-failed-btn').click();
    const archived = await poll(async () => {
      const row = await app.api('playbook.getScript', saved.id);
      return row.saveState === 'archived_fail' ? row : null;
    }, 7000);
    assert.equal(archived.saveState, 'archived_fail');
    const antiList = await app.api('corpus.list', { productId, category: 'anti_pattern' });
    const antiCard = antiList.items.find((c) => c.sourceId === saved.id);
    assert.ok(antiCard && antiCard.content.length > 5, '跑输脚本应自动进入 anti_pattern 语料');
    await navTo('assets');
    await test('page-assets').waitFor();
    await test('lib-tab-corpus').click();
    await page.getByRole('button', { name: '避坑反例', exact: true }).click();
    await page.getByText(/反例：/).first().waitFor();
    await page.screenshot({ path: path.join(out, 'anti-pattern-light-v21.png'), animations: 'disabled' });

    // 6) Dual theme visual screenshots (warm amber light + dark)
    await test('theme-toggle').click();
    assert.equal(await page.evaluate(() => document.body.dataset.theme), 'amber-dark');
    await navTo('inbox');
    await test('page-inbox').waitFor();
    await test(`inbox-script-${migrated.code}`).waitFor();
    await page.screenshot({ path: path.join(out, 'inbox-dark-v21.png'), animations: 'disabled' });
    await navTo('assets');
    await test('page-assets').waitFor();
    await test('lib-tab-assets').click();
    await test(`asset-card-${asset.id}`).waitFor();
    await page.screenshot({ path: path.join(out, 'assets-dark-v21.png'), animations: 'disabled' });
    await navTo('playbook');
    await test('page-playbook').waitFor();
    await test('playbook-tab-accounts').click();
    await test('accounts-panel').waitFor();
    await test('account-card-home_lab').waitFor();
    await page.screenshot({ path: path.join(out, 'accounts-dark-v21.png'), animations: 'disabled' });
    await test('theme-toggle').click();
    assert.equal(await page.evaluate(() => document.body.dataset.theme), 'amber-light');

    assert.deepEqual(errors, []);
    console.log('PASS: full G7 browser loop (extract facts -> rules -> account CT -> extension cross migrate -> @ citations long greeting script -> final export -> V1-V5 variants -> trash restore -> citation snapshot -> anti_pattern -> dual theme screenshots)');
  } finally {
    if (browser) await browser.close();
    await fakeAi.close();
    await app.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
