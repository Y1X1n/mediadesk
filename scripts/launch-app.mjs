#!/usr/bin/env node
/**
 * MediaDesk v6 一键启动器：
 * 1. 确保 server / web 已构建；
 * 2. 拉起纯 Node 本地服务（默认 127.0.0.1:8790，占用时顺延）；
 * 3. 用本机 Chrome/Edge 的 --app 独立窗口打开，专用 app profile 与采集 profile 隔离；
 * 4. 终端只打印访问地址，不打印 webToken。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const homeDir = process.env.MEDIADESK_HOME?.trim() || join(homedir(), '.mediadesk');
const serverEntry = join(repoRoot, 'packages', 'server', 'dist', 'main.js');
const webIndex = join(repoRoot, 'packages', 'web', 'dist', 'index.html');
const appProfile = join(homeDir, 'chrome-app-profile');
const forceBuild = process.argv.includes('--build');

function log(message) {
  console.log(`[MediaDesk] ${message}`);
}

function runBuild() {
  log('首次启动或产物缺失，正在构建 server + web …');
  const isWindows = process.platform === 'win32';
  const result = isWindows
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'pnpm build'], {
        cwd: repoRoot,
        stdio: 'inherit',
        windowsHide: false,
      })
    : spawnSync('pnpm', ['build'], { cwd: repoRoot, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error('构建失败，请先在仓库根目录执行 pnpm install && pnpm build。');
  }
}

function detectBrowser() {
  const candidates =
    process.platform === 'win32'
      ? [
          join(
            process.env.PROGRAMFILES || 'C:\\Program Files',
            'Google',
            'Chrome',
            'Application',
            'chrome.exe',
          ),
          join(
            process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
            'Google',
            'Chrome',
            'Application',
            'chrome.exe',
          ),
          join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          join(
            process.env.PROGRAMFILES || 'C:\\Program Files',
            'Microsoft',
            'Edge',
            'Application',
            'msedge.exe',
          ),
          join(
            process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
            'Microsoft',
            'Edge',
            'Application',
            'msedge.exe',
          ),
          join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/microsoft-edge',
          ];
  return candidates.find((candidate) => candidate.length > 0 && existsSync(candidate)) || null;
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

async function probeHealthOnce() {
  for (let port = 8790; port <= 8799; port += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(500),
      });
      if (!response.ok) {
        continue;
      }
      const payload = await response.json();
      if (payload?.ok === true && payload?.data?.status === 'ok') {
        return port;
      }
    } catch {
      // 未运行。
    }
  }
  return null;
}

async function waitForHealth() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const port = await probeHealthOnce();
    if (port !== null) {
      return port;
    }
    await delay(300);
  }
  throw new Error('本地服务启动超时（30s）。');
}

async function readToken() {
  const raw = await readFile(join(homeDir, 'server-secret.json'), 'utf8');
  const parsed = JSON.parse(raw);
  if (typeof parsed.webToken !== 'string' || parsed.webToken.length < 32) {
    throw new Error('server-secret.json 中的 webToken 无效。');
  }
  return parsed.webToken;
}

async function main() {
  if (forceBuild || !existsSync(serverEntry) || !existsSync(webIndex)) {
    runBuild();
  }
  const alreadyRunningPort = await probeHealthOnce();
  let child = null;
  let port = alreadyRunningPort;
  if (port === null) {
    log('正在启动本地引擎服务 …');
    child = spawn(process.execPath, [serverEntry], {
      cwd: repoRoot,
      env: { ...process.env, MEDIADESK_HOME: homeDir },
      stdio: 'inherit',
      windowsHide: false,
    });
    child.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        log(`服务进程退出（code=${code}）。`);
      }
      process.exit(code ?? 0);
    });
    port = await waitForHealth();
  }
  const token = await readToken();
  const browser = detectBrowser();
  const url = `http://127.0.0.1:${port}`;
  if (browser === null) {
    log('未检测到 Chrome / Edge / Chromium。请手动在浏览器打开：' + url);
    const secret = await readToken();
    console.log(
      `首次访问请追加 ?token=<本地口令>（口令见 ${join(homeDir, 'server-secret.json')}）。`,
    );
    void secret;
  } else {
    log('正在打开 MediaDesk 独立桌面窗口 …');
    const appUrl = `${url}/?token=${encodeURIComponent(token)}`;
    const app = spawn(
      browser,
      [
        `--app=${appUrl}`,
        `--user-data-dir=${appProfile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900',
        '--disable-features=Translate',
        '--disable-sync',
      ],
      { detached: true, stdio: 'ignore', windowsHide: false },
    );
    app.unref();
  }
  log(`MediaDesk 已启动：${url}`);
  if (child === null) {
    log('复用已在运行的服务进程。');
  }
}

main().catch((error) => {
  console.error(`[MediaDesk] 启动失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
