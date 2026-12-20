const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { sandbox } = require('./workspace.cjs');

const platforms = {
  douyin: 'www.douyin.com/video/', tiktok: 'www.tiktok.com/@fixture/video/',
  channels: 'weixin.qq.com/sph/', x: 'x.com/fixture/status/',
};
function seed(workspace) {
  const db = new DatabaseSync(path.join(workspace, 'mediadesk.db'));
  try {
    const insert = db.prepare(`INSERT INTO references_items
      (id,source,url,title,observed_at,created_at,updated_at,platform,content_text)
      VALUES(?,'manual',?,?,'2026-01-01',?,'2026-01-01',?,?)`);
    const names = Object.keys(platforms);
    db.exec('BEGIN');
    for (let i = 0; i < 50000; i++) {
      const name = names[i % names.length];
      const title = i % 100 < 4 ? '手机收音' : '练习片段';
      insert.run('source-' + i, 'https://' + platforms[name] + (100000 + i), title + i,
        new Date(1767225600000 + i * 1000).toISOString(), name,
        '同一组场地和道具保留，用不同的说话距离做两次对比。这里是样例编号 ' + i);
    }
    db.exec('COMMIT');
    assert.equal(db.prepare('SELECT count(*) AS n FROM references_items').get().n, 50000);
  } finally {
    db.close();
  }
}

async function main() {
  const app = sandbox(path.resolve(process.argv[2]));
  const results = [];
  try {
    const { version } = await app.start();
    seed(app.workspace);
    async function measure(label, method, args, expected) {
      const samples = [];
      for (let i = 0; i <= 30; i++) {
        const start = performance.now();
        const rows = await app.api(method, args);
        const ms = performance.now() - start;
        assert.equal(rows.length, expected);
        if (args.platform) assert.ok(rows.every(row => row.platform === args.platform));
        if (i) samples.push(ms);
      }
      samples.sort((a,b) => a - b);
      const percentile = p => Number(samples[Math.ceil(p * samples.length) - 1].toFixed(2));
      results.push({ label, p50: percentile(0.50), p95: percentile(0.95) });
    }
    for (const keyword of ['收音', '手机收音']) {
      await measure(keyword, 'radar.list', { keyword, limit: 20 }, 20);
    }
    for (const platform of Object.keys(platforms)) {
      await measure(platform, 'director.candidates', { keyword: '手机收音', platform }, 20);
    }
    const project = await app.api('projects.create', { title: '同题推荐', goal: '手机收音' });
    await measure('按项目找对标', 'director.candidates', { projectId: project.id }, 12);
    console.table(results);
    const dir = path.resolve('build/director');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'search.json'), JSON.stringify({ version, rows: 50000, samples: 30, unit: 'ms', results }, null, 2));
    for (const r of results) assert.ok(r.p95 <= 200, r.label + ' p95 > 200 ms');
  } finally {
    await app.dispose();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
