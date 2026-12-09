import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type IpcResult,
  type MediadeskApi,
  type CopilotEventDto,
  type CreationEventDto,
} from '../shared/types.js';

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
    deepseekTools: () => invoke(IPC.settingsDeepseekTools),
    saveDeepseekTools: (input) => invoke(IPC.settingsSaveDeepseekTools, input),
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
  radar: {
    list: (filter) => invoke(IPC.radarList, filter ?? {}),
    get: (id) => invoke(IPC.radarGet, { id }),
    importCsv: () => invoke(IPC.radarImportCsv),
    importJson: () => invoke(IPC.radarImportJson),
    importUrl: (url) => invoke(IPC.radarImportUrl, { url }),
    importText: (input) => invoke(IPC.radarImportText, input),
    search: (query, count) => invoke(IPC.radarSearch, { query, count }),
    importSearch: (items) => invoke(IPC.radarImportSearch, items),
    toggleStar: (id) => invoke(IPC.radarToggleStar, { id }),
  },
  deconstruct: {
    run: (referenceId) => invoke(IPC.deconstructRun, { referenceId }),
    extractAngles: (referenceId) => invoke(IPC.anglesExtract, { referenceId }),
  },
  angles: {
    list: (filter) => invoke(IPC.anglesList, filter ?? {}),
    create: (input) => invoke(IPC.anglesCreate, input),
    update: (id, patch) => invoke(IPC.anglesUpdate, { id, ...patch }),
    delete: (id) => invoke(IPC.anglesDelete, { id }),
    createProject: (angleId, title) => invoke(IPC.anglesCreateProject, { angleId, title }),
  },
  writing: {
    variants: (input) => invoke(IPC.writingVariants, input),
    abort: (requestId) => invoke(IPC.writingAbort, { requestId }),
    onVariantEvent: (callback: (event: CreationEventDto) => void) => {
      const listener = (_event: IpcRendererEvent, payload: CreationEventDto): void => {
        callback(payload);
      };
      ipcRenderer.on(IPC.creationEvent, listener);
      return () => {
        ipcRenderer.removeListener(IPC.creationEvent, listener);
      };
    },
    deaiScan: (projectId, content) =>
      invoke(IPC.writingDeaiScan, {
        projectId,
        ...(content === undefined ? {} : { content }),
      }),
    deaiRewrite: (projectId, content) =>
      invoke(IPC.writingDeaiRewrite, {
        projectId,
        ...(content === undefined ? {} : { content }),
      }),
    prepDocs: (projectId) => invoke(IPC.writingPrepDocs, { projectId }),
    readPrepDocs: (projectId) => invoke(IPC.writingPrepRead, { projectId }),
  },
};

contextBridge.exposeInMainWorld('mediadesk', api);
