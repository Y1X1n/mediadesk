const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const axe = require('axe-core');

const sha = value => createHash('sha256').update(value).digest('hex');
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function report(output, binary) {
  fs.mkdirSync(output, { recursive: true });
  const run = { binary: sha(fs.readFileSync(binary)), bytes: fs.statSync(binary).size,
    axe: axe.version, steps: [], hashes: {}, passed: false };
  const file = name => path.join(output, name);
  const save = () => fs.writeFileSync(file('results.json'), JSON.stringify(run, null, 2));
  save();
  fs.writeFileSync(file('index.html'), '<meta charset="utf-8"><p>编导界面检查尚未通过，查看 results.json。</p>');
  async function capture(page, title, check, scope = '[data-testid="director-desk"]') {
    await page.locator(scope).waitFor();
    await page.locator('.toast:visible').first().waitFor({ state: 'hidden' });
    await page.evaluate(() => document.fonts.ready);
    const image = String(run.steps.length + 1).padStart(2, '0') + '.png';
    await page.screenshot({ path: file(image), animations: 'disabled' });
    if (!await page.evaluate(() => !!window.axe)) await page.addScriptTag({ content: axe.source });
    const result = await page.evaluate(async selector => {
      const { violations, passes, incomplete } = await window.axe.run(selector, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      });
      return { rulesPassed: passes.length, manual: incomplete.map(rule => rule.id),
        violations: violations.map(v => ({ rule: v.id, impact: v.impact,
          nodes: v.nodes.map(n => [n.target, n.failureSummary]) })) };
    }, scope);
    run.steps.push({ title, check, image, scope, ...result });
    save();
    assert.ok(result.rulesPassed > 0);
    assert.deepEqual(result.violations, []);
    console.log('PASS', title);
  }
  function finish(draft) {
    fs.writeFileSync(file('script.md'), draft);
    const cards = run.steps.map(({ title, check, image, rulesPassed }, index) => {
      const data = fs.readFileSync(file(image)).toString('base64');
      return `<article id="step-${index + 1}"><div><small>检查 ${String(index + 1).padStart(2, '0')}</small>
      <h2>${escape(title)}</h2><p>${escape(check)}</p><small>可访问性 · 通过 ${rulesPassed} 条规则</small></div>
      <img src="data:image/png;base64,${data}" alt="${escape(title)}时的实际界面"></article>`;
    }).join('');
    const links = run.steps.map((step, i) => `<a href="#step-${i + 1}">${i + 1} · ${escape(step.title)}</a>`).join('');
    const hashes = Object.entries(run.hashes).map(([label, hash]) =>
      `<li>${escape(label)}<code>${hash}</code></li>`).join('');
    const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>MediaDesk · 口播编导界面检查</title>
      <style>
      *{box-sizing:border-box}body{margin:0;color:#19352c;background:#f2f4ee;font:16px/1.7 system-ui,sans-serif}
      main{max-width:1240px;padding:clamp(16px,4vw,52px);margin:auto}
      header,article,section{padding:clamp(18px,3vw,40px);background:#fff;border-radius:16px;margin:0 0 22px}
      header{background:#1c362d;color:#fff}header small{color:#d3f48b}h1,h2,p{margin:6px 0 12px}
      h1{font-size:clamp(24px,4vw,42px);line-height:1.35}small{color:#466255;font-weight:600}
      nav{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:22px}a{color:#deefde;text-underline-offset:4px;font-size:14px}
      article{display:grid;grid-template-columns:minmax(180px,1fr) minmax(0,3fr);gap:24px;align-items:start}
      img{width:auto;max-width:100%;max-height:710px;justify-self:center;border:1px solid #dce5da;border-radius:9px}
      code{display:block;overflow-wrap:anywhere;font-size:13px}pre{white-space:pre-wrap;font:inherit;max-width:42em}
      @media(max-width:810px){article{grid-template-columns:1fr}ul{padding-left:16px}}@media print{article{break-inside:avoid}}
      </style><main><header><small>MediaDesk · ${escape(run.version)} · ${run.steps.length} 项通过</small>
      <h1>录口播，先换麦还是先挪手机？</h1>
      <p>检查模型选择、取消发送、历史拆解与主稿保存。使用隔离项目，未调用在线模型。</p>
      <nav>${links}<a href="#draft">重开后的主稿</a></nav></header>${cards}
      <section id="draft"><h2>重开后的主稿</h2><pre>${escape(draft)}</pre></section>
      <section><h2>复核记录</h2><p>Chrome ${escape(run.chrome)} · SQLite 结构 v${run.schema} · 分析请求 ${run.requests} 次</p>
      <p>启动隔离服务至浏览器工作台可操作 ${run.readyMs} ms，浏览器已预启。axe-core ${run.axe} 检查各步骤的操作区域，人工复核项见 results.json。</p>
      <ul>${hashes}</ul><small>程序 SHA-256</small><code>${run.binary}</code></section></main></html>`;
    fs.writeFileSync(file('index.html'), html);
    run.passed = true;
    save();
  }
  async function failure(page, err) {
    run.error = err.message;
    save();
    await page?.screenshot({ path: file('failure.png') }).catch(() => {});
  }
  return { run, capture, finish, failure };
}
module.exports = { report, sha };
