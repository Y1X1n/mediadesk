import { app, BrowserWindow, dialog, session, shell } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine, logger, type MediaDeskEngine } from '@mediadesk/engine';
import { registerIpc } from './ipc/index.js';
import type { IpcContext } from './ipc/context.js';
import { SecretStore } from './secret-store.js';
import { resolveWorkspaceRoot } from './workspace-root.js';
import { detectLocalTools } from './tool-detect.js';

const userDataOverride = process.env.MEDIADESK_USER_DATA;
if (userDataOverride !== undefined && userDataOverride.trim().length > 0) {
  app.setPath('userData', userDataOverride);
}

app.setName('MediaDesk');

const rootDir = fileURLToPath(new URL('.', import.meta.url));

process.on('uncaughtException', (error) => {
  logger.error('主进程未捕获异常', error);
});
process.on('unhandledRejection', (reason) => {
  logger.error('主进程未处理 Promise 拒绝', reason);
});

let mainWindow: BrowserWindow | undefined;

function createWindow(): void {
  const window = new BrowserWindow({
    title: 'MediaDesk',
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#f7f7f8',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(rootDir, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  mainWindow = window;
  window.setMenuBarVisibility(false);

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl !== undefined && devUrl.length > 0) {
    window.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith(devUrl)) {
        event.preventDefault();
      }
    });
    void window.loadURL(devUrl);
  } else {
    window.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('file://')) {
        event.preventDefault();
      }
    });
    void window.loadFile(join(rootDir, '../renderer/index.html'));
  }

  window.once('ready-to-show', () => {
    window.show();
  });

  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = undefined;
    }
  });
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData');
  const workspaceRoot = await resolveWorkspaceRoot(userDataDir);

  const secretStore = new SecretStore(join(userDataDir, 'secrets.json'));
  secretStore.init();

  const createAndInit = async (root: string): Promise<MediaDeskEngine> => {
    const engine = createEngine({
      workspaceRoot: root,
      credentialPersistence: {
        load: () => secretStore.loadMap(),
        save: (map) => secretStore.saveMap(map),
      },
      openExternal: (url) => shell.openExternal(url),
    });
    await engine.init();
    engine.setDetectedTools(await detectLocalTools());
    return engine;
  };

  let engine = await createAndInit(workspaceRoot);
  let currentWorkspaceRoot = workspaceRoot;

  const ctx: IpcContext = {
    getEngine: () => engine,
    getWindow: () => mainWindow,
    secretStore,
    userDataDir,
    switchWorkspace: async (root: string) => {
      const next = await createAndInit(root);
      const previous = engine;
      engine = next;
      currentWorkspaceRoot = root;
      previous.close();
    },
  };

  registerIpc(ctx);

  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  createWindow();

  logger.info('MediaDesk 桌面端已启动', {
    workspaceRoot: currentWorkspaceRoot,
    electron: process.versions.electron,
    node: process.versions.node,
  });
}

app
  .whenReady()
  .then(bootstrap)
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('启动失败', error);
    dialog.showErrorBox('MediaDesk 启动失败', message);
    app.quit();
  });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (devUrl !== undefined && devUrl.length > 0 && url.startsWith(devUrl)) {
      return;
    }
    if (url.startsWith('file://')) {
      return;
    }
    event.preventDefault();
    void shell.openExternal(url);
  });
});
