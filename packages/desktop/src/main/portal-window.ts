import { BrowserWindow, shell } from 'electron';
import { isAllowedPortalUrl, resolvePortalUrl } from './portal-urls.js';

const portalWindows = new Map<string, BrowserWindow>();

export function openOfficialPortal(platform: string): BrowserWindow {
  const url = resolvePortalUrl(platform);
  if (url === null) {
    throw new Error(`不在官方创作者后台白名单内的平台：${platform}`);
  }
  const existing = portalWindows.get(platform);
  if (existing !== undefined && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return existing;
  }
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'MediaDesk 官方创作者后台',
    autoHideMenuBar: true,
    webPreferences: {
      partition: 'persist:creator-portals',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
    },
  });
  window.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https:\/\//.test(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedPortalUrl(targetUrl, platform)) {
      event.preventDefault();
    }
  });
  // 合规红线：绝不向该窗口注入任何脚本，所有登录/查看/发布由用户手动完成。
  void window.loadURL(url);
  portalWindows.set(platform, window);
  window.on('closed', () => {
    portalWindows.delete(platform);
  });
  return window;
}

export function closeAllPortalWindows(): void {
  for (const window of portalWindows.values()) {
    if (!window.isDestroyed()) {
      window.close();
    }
  }
  portalWindows.clear();
}
