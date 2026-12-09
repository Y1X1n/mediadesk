import { BrowserWindow, session, shell } from 'electron';
import { PORTAL_ALLOWED_DOMAINS, isAllowedPortalUrl, resolvePortalUrl } from './portal-urls.js';

const portalWindows = new Map<string, BrowserWindow>();

function broadcastSessionChanged(): void {
  const portalSet = new Set([...portalWindows.values()]);
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || portalSet.has(window)) {
      continue;
    }
    window.webContents.send('portal:session-changed');
  }
}

/** 只返回本机官方后台分区是否存在非空会话 Cookie 的布尔值，绝不暴露 Cookie 内容。 */
export async function getPortalSessionStatus(): Promise<Record<string, boolean>> {
  const portalSession = session.fromPartition('persist:creator-portals');
  const result: Record<string, boolean> = {};
  for (const [platform, domains] of Object.entries(PORTAL_ALLOWED_DOMAINS)) {
    let present = false;
    for (const domain of domains) {
      try {
        const cookies = await portalSession.cookies.get({ domain });
        if (cookies.some((cookie) => typeof cookie.value === 'string' && cookie.value.length > 0)) {
          present = true;
          break;
        }
      } catch {
        // 单域读取失败按无会话处理，不向渲染层泄露底层错误细节。
      }
    }
    result[platform] = present;
  }
  return result;
}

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
    if (isAllowedPortalUrl(targetUrl, platform)) {
      void window.loadURL(targetUrl);
      return { action: 'deny' };
    }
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
  window.webContents.on('did-navigate', () => {
    broadcastSessionChanged();
  });
  // 合规红线：绝不向该窗口注入任何脚本，所有登录/查看/发布由用户手动完成。
  void window.loadURL(url);
  portalWindows.set(platform, window);
  window.on('closed', () => {
    portalWindows.delete(platform);
    broadcastSessionChanged();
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
