// Real Go process and browser; the douyin-dl CLI is replaced by a disposable
// fake script that follows the same JSON envelope contract as the real tool.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function port() {
  const server = http.createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const n = server.address().port;
  await new Promise((done) => server.close(done));
  return n;
}

const FAKE_CLI = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const state = process.env.DY_FAKE_STATE;
const args = process.argv.slice(2);
const read = () => { try { return JSON.parse(fs.readFileSync(state, 'utf8')); } catch { return {}; } };
const write = (o) => fs.writeFileSync(state, JSON.stringify(o));
const cookiePath = path.join(process.env.HOME, '.douyin-dl', 'cookies.json');
const loggedIn = () => fs.existsSync(cookiePath);
const out = (o) => { process.stdout.write(JSON.stringify(o) + '\\n'); process.exit(o.ok ? 0 : 2); };
if (args[0] === 'agent') {
  const verb = args[1];
  const logged = loggedIn();
  if (verb === 'doctor') out({ schema: 1, ok: true, verb: 'doctor', data: { version: '2.1.1', cookies: { login_status: logged ? 'logged_in' : 'none', exists: logged }, deps: { ffmpeg: { available: true }, playwright: { available: true }, whisper: { available: false, install: { command: 'uv pip install openai-whisper' } } }, capabilities: { verbs: {} } } });
  if (verb === 'login') { fs.mkdirSync(path.dirname(cookiePath), { recursive: true }); fs.writeFileSync(cookiePath, JSON.stringify({ sessionid: 'fake-session', ttwid: 't' })); out({ schema: 1, ok: true, verb: 'login', data: { saved_to: cookiePath, login_status: 'logged_in', keys_present: ['sessionid'] } }); }
  if (verb === 'hot') out({ schema: 1, ok: true, verb: 'hot', data: { items: [{ rank: 1, word: '测试热榜一' }, { rank: 2, word: '测试热榜二' }] } });
  if (verb === 'search') {
    if (!logged) out({ schema: 1, ok: false, error: { code: 'LOGIN_REQUIRED', message: 'Search needs a logged-in session; none is saved.' } });
    out({ schema: 1, ok: true, verb: 'search', data: { items: [{ aweme_id: '7300000000000000001', desc: '露营装备清单', author: { nickname: '山野同学' }, stats: { digg: 1234, comment: 56, share: 7, collect: 89 }, media_type: 'video', share_url: 'https://www.douyin.com/video/7300000000000000001' }] } });
  }
  if (verb === 'user') out({ schema: 1, ok: true, verb: 'user', data: { sec_uid: 'MS4wLjABAAAA', nickname: '测试博主', unique_id: 'test123', signature: '每天更新', follower_count: 2350, total_favorited: 12000, aweme_count: 56, ip_location: '浙江' } });
  if (verb === 'inspect') out({ schema: 1, ok: true, verb: 'inspect', data: { input: args[2], resolved_url: args[2], url_type: 'user', capability: 'cookie', suggested_verb: 'user', note: 'Profile info is available via user.' } });
  if (verb === 'live') out({ schema: 1, ok: true, verb: 'live', data: { files: ['room_1.mp4'], segments: 1, duration_s: 30, stopped_reason: 'max_duration' } });
  if (verb === 'transcribe') out({ schema: 1, ok: true, verb: 'transcribe', data: { items: [{ input: args[2], transcript_path: args[2] + '.txt' }], count: 1, failed: 0 } });
  process.exit(2);
}
if (args[0] === '-c') {
  const cfg = fs.readFileSync(args[1], 'utf8');
  write({ ...read(), lastConfig: cfg });
  const m = cfg.match(/^path: "(.*)"$/m);
  if (m) {
    const dir = m[1];
    fs.mkdirSync(path.join(dir, 'post'), { recursive: true });
    if (cfg.includes('video: false')) {
      fs.writeFileSync(path.join(dir, 'post', '9001_data.json'), JSON.stringify({ aweme_id: '9001', desc: 'douyin-dl 同步作品', create_time: 1765900000, aweme_type: 0, statistics: { digg_count: 5, comment_count: 1, share_count: 0, collect_count: 0 }, author: { nickname: '测试博主', sec_uid: 'MS4wLjABAAAA', follower_count: 2350, total_favorited: 100, aweme_count: 1 } }));
    } else {
      fs.writeFileSync(path.join(dir, 'post', '001.mp4'), 'v');
      fs.writeFileSync(path.join(dir, 'post', '001_data.json'), '{}');
    }
  }
  process.stdout.write('=== Overall Summary ===\\n2 files saved\\n');
  process.exit(0);
}
process.exit(3);
`;

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'douyin-tools-journey-'));
  const workspace = path.join(temp, 'workspace');
  const profile = path.join(temp, 'profile');
  const addr = '127.0.0.1:' + await port();
  const origin = 'http://' + addr;
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'bridge.json'), JSON.stringify({
    port: await port(), token: 'DouyinToolsBrowserTestOnly00000000000000',
  }));
  const cli = path.join(temp, 'fake-douyin-dl.js');
  fs.writeFileSync(cli, FAKE_CLI, { mode: 0o755 });
  const fakeState = path.join(temp, 'dy-state.json');
  const child = spawn(path.resolve(process.argv[2]), ['--serve', addr], {
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH, HOME: temp, TMPDIR: temp,
      MEDIADESK_WORKSPACE: workspace, MEDIADESK_USER_DATA: profile, MEDIADESK_NO_UPDATE_CHECK: '1',
      MEDIADESK_DOUYIN_DL: cli, DY_FAKE_STATE: fakeState,
      MEDIADESK_PARSE_VIDEO_URL: 'http://127.0.0.1:' + await port(),
    },
  });
  let browser;
  try {
    for (let i = 0; ; i++) {
      if (await fetch(origin + '/api/health').then((r) => r.ok).catch(() => false)) break;
      if (i >= 60) throw new Error('isolated backend did not start');
      await new Promise((done) => setTimeout(done, 100));
    }
    fs.mkdirSync(workspace, { recursive: true });
    fs.writeFileSync(path.join(workspace, 'clip.mp4'), 'x');
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const req = route.request();
      if (!req.url().startsWith(origin + '/')) return route.abort();
      if (req.method() === 'POST' && req.url() === origin + '/api/call') {
        const body = req.postDataJSON();
        if (body.method === 'douyinTools.login' && !(body.args && body.args[0] && body.args[0].fromFile)) {
          // Browser login now rides on the shared MediaDesk Chrome tab; the test
          // stands in for it by writing the agent cookie file the real flow saves.
          fs.mkdirSync(path.join(temp, '.douyin-dl'), { recursive: true });
          const cookiePath = path.join(temp, '.douyin-dl', 'cookies.json');
          fs.writeFileSync(cookiePath, JSON.stringify({ sessionid: 'fake-session', ttwid: 't' }));
          return route.fulfill({ json: { ok: true, data: { via: 'mediadesk-chrome', saved_to: cookiePath, login_status: 'logged_in', keys_present: ['sessionid'] } } });
        }
      }
      return route.continue();
    });
    const t = (id) => page.getByTestId(id);
    const button = (name) => page.getByRole('button', { name, exact: true });

    await page.goto(origin);
    if (!await t('nav-system').isVisible()) await t('auxiliary-nav').locator('summary').click();
    await t('nav-system').click();
    await t('page-system').waitFor();
    const panel = t('douyin-panel');
    await panel.scrollIntoViewIfNeeded();
    await panel.waitFor();

    // doctor: not logged in, deps visible, whisper install hint shown
    await t('dt-login-badge').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="dt-login-badge"]')?.textContent?.includes('未登录'));
    assert.ok(await panel.getByText('playwright ✓', { exact: false }).count() > 0);
    assert.ok(await panel.getByText('whisper ✗', { exact: false }).count() > 0);
    assert.ok(await panel.getByText('uv pip install openai-whisper').count() > 0);

    // search before login -> translated login-required error, no raw envelope
    await t('dt-search-input').fill('露营');
    await t('dt-search-submit').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await t('dt-search-submit').click();
    await t('dt-error').waitFor();
    const loginMsg = await t('dt-error').textContent();
    assert.ok(loginMsg.includes('扫码登录'), 'login error should point at 扫码登录: ' + loginMsg);
    assert.ok(!loginMsg.includes('"schema"'), 'raw envelope must not leak: ' + loginMsg);

    // login -> badge flips to 已登录
    await t('dt-login-btn').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="dt-login-badge"]')?.textContent?.includes('已登录'));

    // hot board
    await t('dt-hot-btn').click();
    await t('dt-hot-list').waitFor();
    assert.ok((await t('dt-hot-list').textContent()).includes('测试热榜一'));

    // search after login
    await t('dt-search-input').fill('露营');
    await t('dt-search-submit').click();
    await t('dt-search-list').waitFor();
    const hit = await t('dt-search-list').textContent();
    assert.ok(hit.includes('露营装备清单') && hit.includes('山野同学'), 'search result wrong: ' + hit);
    // search hit -> reference library
    await t('dt-import-7300000000000000001').click();
    await t('dt-imported-7300000000000000001').waitFor();
    await t('dt-notice').waitFor();
    assert.ok((await t('dt-notice').textContent()).includes('已加入参考素材'));

    // user profile
    await t('dt-user-input').fill('https://www.douyin.com/user/MS4wLjABAAAA');
    await t('dt-user-submit').click();
    await t('dt-user-result').waitFor();
    const profileText = await t('dt-user-result').textContent();
    assert.ok(profileText.includes('测试博主') && profileText.includes('2,350') && profileText.includes('56'), 'user card wrong: ' + profileText);
    // creator profile -> 对标博主 + works synced through douyin-dl
    await t('dt-user-add-creator').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="dt-notice"]')?.textContent?.includes('已加入对标博主'));
    const addText = await t('dt-notice').textContent();
    assert.ok(addText.includes('同步 1 条作品') && addText.includes('douyin-dl'), 'add creator notice wrong: ' + addText);

    // inspect
    await t('dt-inspect-input').fill('https://www.douyin.com/user/MS4wLjABAAAA');
    await t('dt-inspect-submit').click();
    await t('dt-inspect-result').waitFor();
    assert.ok((await t('dt-inspect-result').textContent()).includes('user · cookie'));

    // batch download (CLI mode)
    await t('dt-download-url').fill('https://www.douyin.com/user/MS4wLjABAAAA');
    await t('dt-download-submit').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await t('dt-download-submit').click();
    await t('dt-download-result').waitFor();
    const dlText = await t('dt-download-result').textContent();
    assert.ok(dlText.includes('2 个文件 · post'), 'download summary wrong: ' + dlText);
    assert.ok(dlText.includes('post/001.mp4'), 'download files wrong: ' + dlText);
    const dlState = JSON.parse(fs.readFileSync(fakeState, 'utf8'));
    assert.ok(dlState.lastConfig.includes('link:'), 'config must contain link');
    assert.ok(dlState.lastConfig.includes('mode: ["post"]'), 'config must contain mode');
    assert.ok(dlState.lastConfig.includes('post: 10'), 'config must contain limit');
    assert.ok(dlState.lastConfig.includes('video: true'), 'config must contain video flag');

    // live record
    await t('dt-live-url').fill('https://live.douyin.com/123456');
    await t('dt-live-seconds').fill('30');
    await t('dt-live-submit').click();
    await t('dt-live-result').waitFor();
    const liveText = await t('dt-live-result').textContent();
    assert.ok(liveText.includes('1 段') && liveText.includes('room_1.mp4'), 'live result wrong: ' + liveText);

    // local transcribe (path relative to workspace)
    await t('dt-transcribe-path').fill('clip.mp4');
    await t('dt-transcribe-submit').click();
    await t('dt-transcribe-result').waitFor();
    const trText = await t('dt-transcribe-result').textContent();
    assert.ok(trText.includes('1 个文件') && trText.includes('clip.mp4.txt'), 'transcribe result wrong: ' + trText);

    // cross-check persisted state through the API
    const api = async (method, ...args) => {
      const r = await (await page.request.post(origin + '/api/call', { data: { method, args } })).json();
      assert.ok(r.ok, method + ': ' + (r.error && r.error.message));
      return r.data;
    };
    const refs = await api('radar.list', { keyword: '露营装备清单' });
    assert.equal(refs.length, 1);
    assert.equal(refs[0].url, 'https://www.douyin.com/video/7300000000000000001');
    const creatorsNow = await api('creators.list');
    const added = creatorsNow.find((c) => c.platform === 'douyin' && c.name === '测试博主');
    assert.ok(added, 'creator should be tracked after add-creator action');
    assert.equal(added.profileUrl, 'https://www.douyin.com/user/MS4wLjABAAAA');

    if (process.env.DOUYIN_SCREENSHOTS) {
      const shots = [['dt-doctor', 'douyin-top.png'], ['dt-search-card', 'douyin-mid.png'], ['dt-download-card', 'douyin-low.png']];
      for (const [id, name] of shots) {
        await t(id).evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.waitForTimeout(120);
        await page.screenshot({ path: path.join(process.env.DOUYIN_SCREENSHOTS, name) });
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS douyin-dl panel: doctor, login gate, login, hot, search, import ref, user, add creator+sync, inspect, download, live, transcribe');
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
    fs.rmSync(temp, { force: true, recursive: true });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
