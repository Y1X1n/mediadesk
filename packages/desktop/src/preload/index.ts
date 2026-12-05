import { contextBridge, ipcRenderer } from 'electron';
import type {
  AccountsDto,
  AppInfoDto,
  MediaDeskApi,
  SheetReadDto,
  SheetsDto,
  UiResult,
} from '../shared/ipc.js';

const api: MediaDeskApi = {
  app: {
    info: () =>
      ipcRenderer.invoke('mdesk:app:info', {}) as Promise<UiResult<AppInfoDto>>,
  },
  accounts: {
    list: () =>
      ipcRenderer.invoke('mdesk:accounts:list', {}) as Promise<UiResult<AccountsDto>>,
  },
  sheets: {
    list: (input) =>
      ipcRenderer.invoke('mdesk:sheets:list', input) as Promise<UiResult<SheetsDto>>,
  },
  sheet: {
    read: (input) =>
      ipcRenderer.invoke('mdesk:sheet:read', input) as Promise<UiResult<SheetReadDto>>,
  },
};

contextBridge.exposeInMainWorld('mdesk', api);