import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type IpcResult,
  type MediadeskApi,
  type CopilotEventDto,
  type CreationEventDto,
  type ProviderOAuthEventDto,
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
    startProviderOAuth: (providerId) => invoke(IPC.settingsStartProviderOAuth, { providerId }),
    submitProviderOAuthInput: (promptId, value) =>
      invoke(IPC.settingsProviderOAuthInput, { promptId, value }),
    logoutProvider: (providerId) => invoke(IPC.settingsLogoutProvider, { providerId }),
    onProviderOAuthEvent: (callback: (event: ProviderOAuthEventDto) => void) => {
      const listener = (_event: IpcRendererEvent, payload: ProviderOAuthEventDto): void => {
        callback(payload);
      };
      ipcRenderer.on(IPC.settingsProviderOAuthEvent, listener);
      return () => {
        ipcRenderer.removeListener(IPC.settingsProviderOAuthEvent, listener);
      };
    },
    pickWorkspace: () => invoke(IPC.settingsPickWorkspace),
    openWorkspace: () => invoke(IPC.settingsOpenWorkspace),
    deepseekTools: () => invoke(IPC.settingsDeepseekTools),
    saveDeepseekTools: (input) => invoke(IPC.settingsSaveDeepseekTools, input),
    asrTools: () => invoke(IPC.settingsAsrTools),
    saveAsrTools: (input) => invoke(IPC.settingsSaveAsrTools, input),
    saveAsrKey: (key) => invoke(IPC.settingsSaveAsrKey, { key }),
    resolverInfo: () => invoke(IPC.settingsResolverInfo),
    saveResolver: (input) => invoke(IPC.settingsSaveResolver, input),
    saveResolverToken: (token) => invoke(IPC.settingsSaveResolverToken, { token }),
    testParser: () => invoke(IPC.settingsTestParser),
    youtubeInfo: () => invoke(IPC.settingsYoutubeInfo),
    saveYoutubeKey: (key) => invoke(IPC.settingsSaveYoutubeKey, { key }),
    testYoutube: () => invoke(IPC.settingsTestYoutube),
    saveYtdlpPath: (path) => invoke(IPC.settingsSaveYtdlp, { path }),
    mcpInfo: () => invoke(IPC.settingsMcpInfo),
    saveMcp: (input) => invoke(IPC.settingsSaveMcp, input),
    rotateMcpToken: () => invoke(IPC.settingsRotateMcpToken),
    copyMcpConfig: () => invoke(IPC.settingsCopyMcpConfig),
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
  media: {
    list: (projectId) => invoke(IPC.mediaList, { projectId }),
    import: (projectId) => invoke(IPC.mediaImport, { projectId }),
    transcribe: (input) => invoke(IPC.mediaTranscribe, input),
    abortTranscribe: (requestId) => invoke(IPC.mediaAbortTranscribe, { requestId }),
    saveSubtitles: (assetId, cues) => invoke(IPC.mediaSaveSubtitles, { assetId, cues }),
    readSrt: (assetId) => invoke(IPC.mediaReadSrt, { assetId }),
    exportSrt: (assetId) => invoke(IPC.mediaExportSrt, { assetId }),
    readImage: (assetId) => invoke(IPC.mediaReadImage, { assetId }),
    setCover: (projectId, assetId) => invoke(IPC.mediaSetCover, { projectId, assetId }),
    suggestCoverPrompt: (projectId) => invoke(IPC.mediaSuggestCover, { projectId }),
    generateCover: (input) => invoke(IPC.mediaGenerateCover, input),
    plan: (projectId, preferences) => invoke(IPC.mediaPlan, { projectId, preferences }),
    readPlan: (projectId) => invoke(IPC.mediaReadPlan, { projectId }),
    savePlan: (projectId, plan) => invoke(IPC.mediaSavePlan, { projectId, plan }),
    exportJianying: (projectId, copyToDraftRoot) =>
      invoke(IPC.mediaExportJianying, { projectId, copyToDraftRoot }),
    toolsStatus: () => invoke(IPC.mediaToolsStatus),
    refreshTools: () => invoke(IPC.mediaRefreshTools),
    pickJianyingRoot: () => invoke(IPC.mediaPickJianyingRoot),
    clearJianyingRoot: () => invoke(IPC.mediaClearJianyingRoot),
    openPath: (projectId, relPath) => invoke(IPC.mediaOpenPath, { projectId, relPath }),
  },
  analytics: {
    overview: (metric, rangeDays) => invoke(IPC.analyticsOverview, { metric, rangeDays }),
    platforms: () => invoke(IPC.analyticsPlatforms),
    listChannels: () => invoke(IPC.analyticsListChannels),
    upsertChannel: (input) => invoke(IPC.analyticsUpsertChannel, input),
    oauthConnect: (input) => invoke(IPC.analyticsOauthConnect, input),
    inspectProfile: (input) => invoke(IPC.analyticsInspectProfile, input),
    deleteChannel: (id) => invoke(IPC.analyticsDeleteChannel, { id }),
    listSnapshots: (id) => invoke(IPC.analyticsListSnapshots, { id }),
    recordSnapshot: (input) => invoke(IPC.analyticsRecordSnapshot, input),
    importFile: () => invoke(IPC.analyticsImportFile),
    syncOfficial: (id) => invoke(IPC.analyticsSyncOfficial, { id }),
    diagnose: (id) => invoke(IPC.analyticsDiagnose, { id }),
  },
  portal: {
    open: (platform) => invoke(IPC.portalOpen, { platform }),
    sessionStatus: () => invoke(IPC.portalSessionStatus),
    onSessionChanged: (callback: () => void) => {
      const listener = (): void => callback();
      ipcRenderer.on(IPC.portalSessionChanged, listener);
      return () => {
        ipcRenderer.removeListener(IPC.portalSessionChanged, listener);
      };
    },
  },
  resolver: {
    parse: (rawInput) => invoke(IPC.resolverParse, { rawInput }),
    resolve: (rawInput, extractTranscript) =>
      invoke(IPC.resolverResolve, { rawInput, extractTranscript }),
    resolveCreator: (rawInput) => invoke(IPC.resolverCreator, { rawInput }),
  },
  discover: {
    columns: () => invoke(IPC.discoverColumns),
    list: (filter) => invoke(IPC.discoverList, filter),
    sync: (column, query) => invoke(IPC.discoverSync, { column, query }),
    setStatus: (id, status) => invoke(IPC.discoverSetStatus, { id, status }),
    importResolved: (item) => invoke(IPC.discoverImportResolved, item),
    exportCsv: (filter) => invoke(IPC.discoverExportCsv, filter),
  },
  news: {
    feeds: () => invoke(IPC.newsFeeds),
    upsertFeed: (input) => invoke(IPC.newsUpsertFeed, input),
    deleteFeed: (id) => invoke(IPC.newsDeleteFeed, { id }),
    refresh: (feedIds) => invoke(IPC.newsRefresh, feedIds === undefined ? {} : { feedIds }),
    items: (filter) => invoke(IPC.newsItems, filter ?? {}),
    searchHot: (query) => invoke(IPC.newsSearchHot, { query }),
    toggleBookmark: (id) => invoke(IPC.newsToggleBookmark, { id }),
    sendToTopic: (id) => invoke(IPC.newsSendToTopic, { id }),
    sendToShortCopy: (id) => invoke(IPC.newsSendToShortCopy, { id }),
  },
  copy: {
    state: (projectId) => invoke(IPC.copyState, { projectId }),
    scan: (input) => invoke(IPC.copyScan, input),
    applyFixes: (input) => invoke(IPC.copyApplyFixes, input),
    score: (projectId) => invoke(IPC.copyScore, { projectId }),
    optimize: (projectId) => invoke(IPC.copyOptimize, { projectId }),
    setStep: (projectId, step) => invoke(IPC.copySetStep, { projectId, step }),
  },
  cards: {
    list: (projectId) => invoke(IPC.cardsList, projectId === undefined ? {} : { projectId }),
    get: (id) => invoke(IPC.cardsGet, { id }),
    create: (input) => invoke(IPC.cardsCreate, input),
    generate: (input) => invoke(IPC.cardsGenerate, input),
    update: (id, patch) => invoke(IPC.cardsUpdate, { id, ...patch }),
    delete: (id) => invoke(IPC.cardsDelete, { id }),
    preview: (input) => invoke(IPC.cardsPreview, input),
    exportPng: (id) => invoke(IPC.cardsExportPng, { id }),
    exportMarkdown: (id) => invoke(IPC.cardsExportMd, { id }),
  },
  breakdown: {
    list: () => invoke(IPC.breakdownList),
    get: (referenceId) => invoke(IPC.breakdownGet, { referenceId }),
    runFromText: (input) => invoke(IPC.breakdownRunText, input),
    runFromInput: (rawInput) => invoke(IPC.breakdownRunInput, { rawInput }),
    rewriteForProduct: (input) => invoke(IPC.breakdownRewrite, input),
    exportMarkdown: (referenceId) => invoke(IPC.breakdownExportMd, { referenceId }),
    sendToCopy: (referenceId) => invoke(IPC.breakdownSendCopy, { referenceId }),
    analyzeComments: (input) => invoke(IPC.breakdownComments, input),
  },
  topics: {
    collections: () => invoke(IPC.topicsCollections),
    createCollection: (input) => invoke(IPC.topicsCreateCollection, input),
    deleteCollection: (id) => invoke(IPC.topicsDeleteCollection, { id }),
    list: (filter) => invoke(IPC.topicsList, filter),
    assign: (referenceId, collectionId) => invoke(IPC.topicsAssign, { referenceId, collectionId }),
    remove: (referenceId, collectionId) => invoke(IPC.topicsRemove, { referenceId, collectionId }),
  },
  creators: {
    list: (platform) => invoke(IPC.creatorsList, platform === undefined ? {} : { platform }),
    detail: (id, metric) => invoke(IPC.creatorsDetail, { id, metric }),
    addFromUrl: (url) => invoke(IPC.creatorsAddFromUrl, { url }),
    addManual: (input) => invoke(IPC.creatorsAddManual, input),
    delete: (id) => invoke(IPC.creatorsDelete, { id }),
    syncWorks: (id) => invoke(IPC.creatorsSyncWorks, { id }),
    importWorksCsv: (id) => invoke(IPC.creatorsImportWorks, { id }),
  },
  publish: {
    themes: () => invoke(IPC.publishThemes),
    wechatInfo: () => invoke(IPC.publishWechatInfo),
    saveWechatConfig: (input) => invoke(IPC.publishSaveWechatConfig, input),
    render: (input) => invoke(IPC.publishRender, input),
    suggestTitles: (projectId) => invoke(IPC.publishSuggestTitles, { projectId }),
    exportHtml: (input) => invoke(IPC.publishExportHtml, input),
    pushDraft: (input) => invoke(IPC.publishPushDraft, input),
    platforms: () => invoke(IPC.publishPlatforms),
    prepareVideo: (projectId) => invoke(IPC.publishPrepareVideo, { projectId }),
    exportPlatform: (projectId, platform) =>
      invoke(IPC.publishExportPlatform, { projectId, platform }),
    records: (projectId) =>
      invoke(IPC.publishRecords, projectId === undefined ? {} : { projectId }),
    createRecord: (input) => invoke(IPC.publishCreateRecord, input),
    updateRecord: (id, patch) => invoke(IPC.publishUpdateRecord, { id, ...patch }),
    analyze: (recordId) => invoke(IPC.publishAnalyze, { recordId }),
    confirm: (recordId, rules) => invoke(IPC.publishConfirm, { recordId, rules }),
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
