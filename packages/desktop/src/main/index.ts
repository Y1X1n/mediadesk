import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import {
  app,
  BrowserWindow,
  Menu,
  session,
  type BrowserWindowConstructorOptions,
} from 'electron';
import { resolveWorkspaceRoot } from '@mediadesk/core';
import { registerIpc } from './ipc.js';
import { recordCrash } from './crash.js';

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const DEV_CSP = [
  "default-src 'self' http://localhost:* ws://localhost:*",
  "script-src 'self' 'unsafe-inline' http://localhost:*",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' http://localhost:* ws://localhost:*",
  "object-src 'none'",
].join('; ');

const here = fileURLToPath(new URL('.', import.meta.url));

function appVersion(): string {
  try {
    const manifest = JSON.parse(
      readFileSync(join(here, '../../package.json'), 'utf8'),
    ) as { version?: string };
    return manifest.version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function rootFromArgv(argv: string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--root') {
      return argv[index + 1];
    }
    if (argument !== undefined && argument.startsWith('--root=')) {
      return argument.slice('--root='.length);
    }
  }
  return undefined;
}

function configureSession(): void {
  const isDev = Boolean(process.env['ELECTRON_RENDERER_URL']);
  const policy = isDev ? DEV_CSP : PRODUCTION_CSP;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [policy],
      },
    });
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);
}

function createWindow(): BrowserWindow {
  const isDev = Boolean(process.env['ELECTRON_RENDERER_URL']);
  const options: BrowserWindowConstructorOptions = {
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 800,
    show: false,
    skipTaskbar: process.env['MEDESK_E2E'] === '1' || process.env['MEDESK_HEADLESS'] === '1',
    title: '媒体编导台',
    backgroundColor: '#F6F3EC',
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
    },
  };
  const window = new BrowserWindow(options);
  window.once('ready-to-show', () => {
    // E2E/无头模式不调用 show()，避免抢用户前台焦点；截图由 Playwright 走 CDP 完成。
    if (process.env['MEDESK_E2E'] === '1' || process.env['MEDESK_HEADLESS'] === '1') {
      return;
    }
    window.show();
  });
  if (isDev) {
    const rendererUrl = process.env['ELECTRON_RENDERER_URL'] as string;
    void window.loadURL(rendererUrl);
  } else {
    // 显式 #/board：避免 Chromium 恢复上次会话哈希导致首屏落到其他页面。
    void window.loadFile(join(here, '../renderer/index.html'), { hash: '/board' });
  }
  return window;
}

const rootArg = rootFromArgv(process.argv);
const resolvedRoot = resolveWorkspaceRoot({ root: rootArg, env: process.env });

app.setName('MediaDesk');

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    if (url !== contents.getURL()) {
      event.preventDefault();
    }
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
});

/**
 * 崩溃捕获（S4-3）：只写本地脱敏日志（logs/crash-<ts>.jsonl），不做云端上报；
 * 记录失败不影响主流程。渲染/子进程崩溃与主进程未捕获异常均覆盖。
 */
function installCrashCapture(): void {
  const capture = (kind: Parameters<typeof recordCrash>[0], error: unknown, details?: Record<string, string | number | boolean | null>): void => {
    void recordCrash(kind, error, details ?? {}).catch(() => undefined);
  };
  app.on('render-process-gone', (_event, _contents, details) => {
    capture('render-process-gone', new Error(`renderer gone: ${details.reason}`), {
      reason: details.reason,
      exitCode: details.exitCode,
    });
  });
  app.on('child-process-gone', (_event, details) => {
    capture('child-process-gone', new Error(`child gone: ${details.reason}`), {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode ?? null,
    });
  });
  process.on('uncaughtException', (error) => {
    capture('uncaughtException', error);
  });
  process.on('unhandledRejection', (reason) => {
    capture('unhandledRejection', reason);
  });
}

installCrashCapture();

void app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  configureSession();
  await registerIpc({ root: resolvedRoot.root, version: appVersion() });
  createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});