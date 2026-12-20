const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');

async function freePort() {
  const server = http.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function prepareProfile(profile) {
  fs.mkdirSync(profile, { mode: 0o700 });
  fs.writeFileSync(path.join(profile, 'bridge.json'), JSON.stringify({
    port: await freePort(), token: randomBytes(24).toString('hex'),
  }), { mode: 0o600 });
}

function sandbox(binary, cli = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'director-acceptance-'));
  const workspace = path.join(root, 'workspace');
  const profile = path.join(root, 'profile');
  let child, origin;
  async function api(method, ...args) {
    const response = await fetch(origin + '/api/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, args }), signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    assert.ok(result.ok, method + ': ' + result.error?.message);
    return result.data;
  }
  async function stop() {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
    child = undefined;
  }
  async function start() {
    await stop();
    if (!fs.existsSync(profile)) await prepareProfile(profile);
    const addr = '127.0.0.1:' + await freePort();
    origin = 'http://' + addr;
    const started = performance.now();
    child = spawn(binary, ['--serve', addr], { stdio: ['ignore', 'ignore', 'inherit'],
      env: { MEDIADESK_DISABLE_CLI: cli ? "0" : "1", MEDIADESK_CLI_DIR:cli ? path.join(root,"bin") : "", PATH: cli ? path.join(root, "bin")+":"+process.env.PATH : process.env.PATH, HOME: root, TMPDIR: root, MEDIADESK_WORKSPACE: workspace,
        MEDIADESK_USER_DATA: profile, MEDIADESK_NO_UPDATE_CHECK: '1' } });
    await once(child, 'spawn');
    while (performance.now() - started < 9000 && child.exitCode === null) {
      const health = await fetch(origin + '/api/health', {signal: AbortSignal.timeout(1000)})
        .then(r => r.json()).catch(() => null);
      if (health?.ok) {
        assert.equal(health.data.workspaceRoot, workspace);
        assert.equal((await api('settings.info')).engine.workspaceRoot, workspace);
        return { origin, started, version: health.data.version, schema: health.data.schemaVersion };
      }
      await delay(35);
    }
    throw Error('Isolated workspace did not start');
  }
  async function dispose() {
    await stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
  return { start, api, dispose, workspace };
}

module.exports = { sandbox, prepareProfile, freePort };
