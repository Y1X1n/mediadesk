import { IPC } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import { asRecord, handle, readString } from './util.js';
import { getPortalSessionStatus, openOfficialPortal } from '../portal-window.js';
import { resolvePortalUrl } from '../portal-urls.js';

export function registerPortalIpc(ctx: IpcContext): void {
  handle(IPC.portalOpen, async (payload) => {
    const record = asRecord(payload);
    const platform = readString(record, 'platform');
    if (resolvePortalUrl(platform) === null) {
      throw new Error(`不在官方创作者后台白名单内的平台：${platform}`);
    }
    openOfficialPortal(platform);
    return { opened: true, platform };
  });

  handle(IPC.portalSessionStatus, async () => getPortalSessionStatus());
  void ctx;
}
