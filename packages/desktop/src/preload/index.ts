import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type IpcResult, type MediadeskApi, type CopilotEventDto } from '../shared/types.js';

function invoke<T>(channel: string, payload?: unknown): Promise<IpcResult<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<IpcResult<T>>;
}

const api: MediadeskApi = {
  settings: {
    info: () => invoke(IPC.settingsInfo),
    catalog: () => invoke(IPC.settingsCatalog),
    saveDefaults: (config) => invoke(IPC.settingsSaveDefaults, config),
    saveCustomProviders: (list) => invoke(IPC.settingsSaveCustomProviders, list),
    saveKey: (input) => invoke(IPC.settingsSaveKey, input),
    deleteKey: (providerId) => invoke(IPC.settingsDeleteKey, { providerId }),
    testProvider: (input) => invoke(IPC.settingsTestProvider, input),
    pickWorkspace: () => invoke(IPC.settingsPickWorkspace),
    openWorkspace: () => invoke(IPC.settingsOpenWorkspace),
  },
  accounts: {
    list: () => invoke(IPC.accountsList),
    create: (input) => invoke(IPC.accountsCreate, input),
    update: (id, patch) => invoke(IPC.accountsUpdate, { id, patch }),
    delete: (id) => invoke(IPC.accountsDelete, { id }),
  },
  projects: {
    list: () => invoke(IPC.projectsList),
    create: (input) => invoke(IPC.projectsCreate, input),
    updateStage: (id, stage) => invoke(IPC.projectsUpdateStage, { id, stage }),
    delete: (id) => invoke(IPC.projectsDelete, { id }),
    openFolder: (id) => invoke(IPC.projectsOpenFolder, { id }),
  },
  script: {
    read: (projectId) => invoke(IPC.scriptRead, { projectId }),
    save: (input) => invoke(IPC.scriptSave, input),
    versions: (projectId) => invoke(IPC.scriptVersions, { projectId }),
    readVersion: (projectId, relPath) => invoke(IPC.scriptReadVersion, { projectId, relPath }),
    applyVersion: (projectId, relPath) => invoke(IPC.scriptApplyVersion, { projectId, relPath }),
  },
  copilot: {
    startSession: (input) => invoke(IPC.copilotStartSession, input),
    sessions: (projectId) => invoke(IPC.copilotSessions, { projectId }),
    history: (sessionId) => invoke(IPC.copilotHistory, { sessionId }),
    send: (input) => invoke(IPC.copilotSend, input),
    abort: (sessionId) => invoke(IPC.copilotAbort, { sessionId }),
    onEvent: (callback: (event: CopilotEventDto) => void) => {
      const listener = (_event: IpcRendererEvent, payload: CopilotEventDto): void => {
        callback(payload);
      };
      ipcRenderer.on(IPC.copilotEvent, listener);
      return () => {
        ipcRenderer.removeListener(IPC.copilotEvent, listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld('mediadesk', api);
