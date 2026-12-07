import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AccountsDto,
  AngleDto,
  AngleExtractResultDto,
  DecisionHistoryDto,
  DiscussionRoundDto,
  AgentInfoDto,
  AppInfoDto,
  ArtifactPreviewDto,
  ConnectorAccountDto,
  ConnectorVerifyResultDto,
  DataCenterSummaryDto,
  MetricsImportResultDto,
  DeconstructCreateSheetResult,
  DeconstructReportDto,
  MediaDeskApi,
  RewriteDeconstructSourceDto,
  RewriteFinalizeResultDto,
  RewriteReportDto,
  AboutDto,
  CrashSummaryDto,
  DiagnosticsBundleDto,
  DiagnosticsResultDto,
  LogFileDto,
  OnboardingDto,
  OnboardingUpdateInput,
  ProposalSummaryDto,
  SecureStatusDto,
  RadarConfigDto,
  RadarCsvDto,
  RadarImportResultDto,
  RadarSearchDto,
  RadarTopicDto,
  ScriptVersionListDto,
  ScriptVersionRecordResultDto,
  ScriptVersionSelectResultDto,
  SheetDeliveryDto,
  SheetReadDto,
  SheetsDto,
  PublishCapabilityDto,
  PublishExportDto,
  PublishManualCompleteDto,
  PublishTaskSummaryDto,
  WechatArticlePreviewDto,
  WechatCredentialStatusDto,
  WechatExportResultDto,
  WechatGenerateResultDto,
  WechatPublishProgressDto,
  WechatPublishResultDto,
  WechatReadbackDto,
  TaskDto,
  TaskExportDto,
  TasksDto,
  UiResult,
} from '../shared/ipc.js';

const api: MediaDeskApi = {
  files: {
    pathForFile: (file) => {
      try {
        const path = webUtils.getPathForFile(file);
        return path.length > 0 ? path : null;
      } catch {
        return null;
      }
    },
  },
  app: {
    info: () =>
      ipcRenderer.invoke('mdesk:app:info', {}) as Promise<UiResult<AppInfoDto>>,
  },
  director: {
    extractAngles: (input) =>
      ipcRenderer.invoke('mdesk:director:extract-angles', input) as Promise<UiResult<AngleExtractResultDto>>,
    extractAnglesFromReport: (input) =>
      ipcRenderer.invoke('mdesk:director:extract-angles-from-report', input) as Promise<
        UiResult<AngleExtractResultDto>
      >,
    keepReportReference: (input) =>
      ipcRenderer.invoke('mdesk:director:keep-report-reference', input) as Promise<
        UiResult<{ referenceId: string }>
      >,
    saveAngle: (input) =>
      ipcRenderer.invoke('mdesk:director:save-angle', input) as Promise<UiResult<AngleDto>>,
    listAngles: (input) =>
      ipcRenderer.invoke('mdesk:director:list-angles', input) as Promise<UiResult<{ angles: AngleDto[] }>>,
    runDiscussion: (input) =>
      ipcRenderer.invoke('mdesk:director:run-discussion', input) as Promise<UiResult<DiscussionRoundDto>>,
    listProposals: (input) =>
      ipcRenderer.invoke('mdesk:director:list-proposals', input) as Promise<
        UiResult<{ proposals: ProposalSummaryDto[] }>
      >,
    decisionHistory: (input) =>
      ipcRenderer.invoke('mdesk:director:decision-history', input) as Promise<UiResult<DecisionHistoryDto>>,
    decide: (input) =>
      ipcRenderer.invoke('mdesk:director:decide', input) as Promise<UiResult<DecisionHistoryDto>>,
    resubmit: (input) =>
      ipcRenderer.invoke('mdesk:director:resubmit', input) as Promise<UiResult<ProposalSummaryDto>>,
    adopt: (input) =>
      ipcRenderer.invoke('mdesk:director:adopt', input) as Promise<
        UiResult<{ proposalId: string; sheetId: string; created: boolean }>
      >,
    keepReference: (input) =>
      ipcRenderer.invoke('mdesk:director:keep-reference', input) as Promise<UiResult<{ referenceId: string }>>,
  },
  accounts: {
    list: () =>
      ipcRenderer.invoke('mdesk:accounts:list', {}) as Promise<UiResult<AccountsDto>>,
    create: (input) =>
      ipcRenderer.invoke('mdesk:accounts:create', input) as Promise<
        UiResult<{ accountId: string; mode: number }>
      >,
  },
  connectors: {
    list: (input) =>
      ipcRenderer.invoke('mdesk:connectors:list', input ?? {}) as Promise<
        UiResult<{ accounts: ConnectorAccountDto[] }>
      >,
    connect: (input) =>
      ipcRenderer.invoke('mdesk:connectors:connect', input) as Promise<UiResult<ConnectorAccountDto>>,
    verify: (input) =>
      ipcRenderer.invoke('mdesk:connectors:verify', input) as Promise<UiResult<ConnectorVerifyResultDto>>,
    disconnect: (input) =>
      ipcRenderer.invoke('mdesk:connectors:disconnect', input) as Promise<UiResult<ConnectorAccountDto>>,
  },
  dataCenter: {
    summary: (input) =>
      ipcRenderer.invoke('mdesk:data-center:summary', input) as Promise<UiResult<DataCenterSummaryDto>>,
    importMetrics: (input) =>
      ipcRenderer.invoke('mdesk:data-center:import-metrics', input) as Promise<
        UiResult<MetricsImportResultDto>
      >,
  },
  sheets: {
    list: (input) =>
      ipcRenderer.invoke('mdesk:sheets:list', input) as Promise<UiResult<SheetsDto>>,
  },
  sheet: {
    read: (input) =>
      ipcRenderer.invoke('mdesk:sheet:read', input) as Promise<UiResult<SheetReadDto>>,
    artifactPreview: (input) =>
      ipcRenderer.invoke('mdesk:sheet:artifact-preview', input) as Promise<UiResult<ArtifactPreviewDto>>,
    delivery: (input) =>
      ipcRenderer.invoke('mdesk:sheet:delivery', input) as Promise<UiResult<SheetDeliveryDto>>,
  },
  tasks: {
    list: (input) =>
      ipcRenderer.invoke('mdesk:tasks:list', input ?? {}) as Promise<UiResult<TasksDto>>,
    get: (input) =>
      ipcRenderer.invoke('mdesk:tasks:get', input) as Promise<UiResult<TaskDto>>,
    createSheet: (input) =>
      ipcRenderer.invoke('mdesk:tasks:create-sheet', input) as Promise<UiResult<TaskDto>>,
    generateScript: (input) =>
      ipcRenderer.invoke('mdesk:tasks:generate-script', input) as Promise<UiResult<TaskDto>>,
    selectScript: (input) =>
      ipcRenderer.invoke('mdesk:tasks:select-script', input) as Promise<UiResult<TaskDto>>,
    generatePrep: (input) =>
      ipcRenderer.invoke('mdesk:tasks:generate-prep', input) as Promise<UiResult<TaskDto>>,
    cancel: (input) =>
      ipcRenderer.invoke('mdesk:tasks:cancel', input) as Promise<UiResult<TaskDto>>,
    retry: (input) =>
      ipcRenderer.invoke('mdesk:tasks:retry', input) as Promise<UiResult<TaskDto>>,
    export: (input) =>
      ipcRenderer.invoke('mdesk:tasks:export', input) as Promise<UiResult<TaskExportDto>>,
    onEvent: (listener: (task: TaskDto) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, task: TaskDto): void => {
        listener(task);
      };
      ipcRenderer.on('mdesk:task:event', handler);
      return () => {
        ipcRenderer.removeListener('mdesk:task:event', handler);
      };
    },
  },
  agent: {
    info: () => ipcRenderer.invoke('mdesk:agent:info', {}) as Promise<UiResult<AgentInfoDto>>,
  },
  clipboard: {
    write: (input) =>
      ipcRenderer.invoke('mdesk:clipboard:write', input) as Promise<UiResult<{ copied: true }>>,
  },
  onboarding: {
    get: () => ipcRenderer.invoke('mdesk:onboarding:get', {}) as Promise<UiResult<OnboardingDto>>,
    update: (input: OnboardingUpdateInput) =>
      ipcRenderer.invoke('mdesk:onboarding:update', input) as Promise<UiResult<OnboardingDto>>,
  },
  publish: {
    capabilities: () =>
      ipcRenderer.invoke('mdesk:publish:capabilities', {}) as Promise<
        UiResult<{ capabilities: PublishCapabilityDto[] }>
      >,
    list: () =>
      ipcRenderer.invoke('mdesk:publish:list', {}) as Promise<UiResult<{ tasks: PublishTaskSummaryDto[] }>>,
    export: (input) =>
      ipcRenderer.invoke('mdesk:publish:export', input) as Promise<UiResult<PublishExportDto>>,
    manualComplete: (input) =>
      ipcRenderer.invoke('mdesk:publish:manual-complete', input) as Promise<
        UiResult<PublishManualCompleteDto>
      >,
    exportText: (input) =>
      ipcRenderer.invoke('mdesk:publish:export-text', input) as Promise<
        UiResult<{ title: string; description: string } | null>
      >,
    reveal: (input) =>
      ipcRenderer.invoke('mdesk:publish:reveal', input) as Promise<UiResult<{ opened: boolean }>>,
  },
  secure: {
    status: () => ipcRenderer.invoke('mdesk:secure:status', {}) as Promise<UiResult<SecureStatusDto>>,
    set: (input) =>
      ipcRenderer.invoke('mdesk:secure:set', input) as Promise<UiResult<SecureStatusDto>>,
    remove: (input) =>
      ipcRenderer.invoke('mdesk:secure:remove', input) as Promise<UiResult<SecureStatusDto>>,
  },
  providers: {
    status: () =>
      ipcRenderer.invoke('mdesk:providers:status', {}) as Promise<UiResult<{ configured: boolean }>>,
    bootstrap: () =>
      ipcRenderer.invoke('mdesk:providers:bootstrap', {}) as Promise<
        UiResult<{ path: string; created: boolean; configured: true }>
      >,
  },
  wechat: {
    status: (input) =>
      ipcRenderer.invoke('mdesk:wechat:status', input) as Promise<UiResult<WechatCredentialStatusDto>>,
    read: (input) =>
      ipcRenderer.invoke('mdesk:wechat:read', input) as Promise<UiResult<WechatArticlePreviewDto>>,
    generate: (input) =>
      ipcRenderer.invoke('mdesk:wechat:generate', input) as Promise<UiResult<WechatGenerateResultDto>>,
    titleCandidates: (input) =>
      ipcRenderer.invoke('mdesk:wechat:titles', input) as Promise<UiResult<{ titles: string[] }>>,
    cover: (input) =>
      ipcRenderer.invoke('mdesk:wechat:cover', input) as Promise<
        UiResult<{ svg: string; width: number; height: number; ratio: number }>
      >,
    export: (input) =>
      ipcRenderer.invoke('mdesk:wechat:export', input) as Promise<UiResult<WechatExportResultDto>>,
    readback: (input) =>
      ipcRenderer.invoke('mdesk:wechat:readback', input) as Promise<UiResult<WechatReadbackDto>>,
    publish: (input) =>
      ipcRenderer.invoke('mdesk:wechat:publish', input) as Promise<UiResult<WechatPublishResultDto>>,
    onProgress: (listener: (event: WechatPublishProgressDto) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, progress: WechatPublishProgressDto): void => {
        listener(progress);
      };
      ipcRenderer.on('mdesk:wechat:publish-progress', handler);
      return () => {
        ipcRenderer.removeListener('mdesk:wechat:publish-progress', handler);
      };
    },
  },
  diagnostics: {
    export: () =>
      ipcRenderer.invoke('mdesk:diagnostics:export', {}) as Promise<UiResult<DiagnosticsResultDto>>,
    bundle: () =>
      ipcRenderer.invoke('mdesk:diagnostics:bundle', {}) as Promise<UiResult<DiagnosticsBundleDto>>,
  },
  logs: {
    list: () =>
      ipcRenderer.invoke('mdesk:logs:list', {}) as Promise<UiResult<{ files: LogFileDto[] }>>,
    clean: () =>
      ipcRenderer.invoke('mdesk:logs:clean', {}) as Promise<UiResult<{ removed: string[]; kept: number }>>,
  },
  recovery: {
    crash: () =>
      ipcRenderer.invoke('mdesk:recovery:crash', {}) as Promise<UiResult<CrashSummaryDto | null>>,
    ackCrash: (input) =>
      ipcRenderer.invoke('mdesk:recovery:crash-ack', input) as Promise<
        UiResult<{ fileName: string }>
      >,
  },
  about: () => ipcRenderer.invoke('mdesk:about', {}) as Promise<UiResult<AboutDto>>,
  rewrite: {
    read: (input) =>
      ipcRenderer.invoke('mdesk:rewrite:read', input) as Promise<UiResult<RewriteReportDto>>,
    run: (input) =>
      ipcRenderer.invoke('mdesk:rewrite:run', input) as Promise<UiResult<RewriteReportDto>>,
    finalize: (input) =>
      ipcRenderer.invoke('mdesk:rewrite:finalize', input) as Promise<UiResult<RewriteFinalizeResultDto>>,
    deconstructSource: (input) =>
      ipcRenderer.invoke('mdesk:rewrite:deconstruct-source', input) as Promise<
        UiResult<RewriteDeconstructSourceDto>
      >,
  },
  deconstruct: {
    read: (input) =>
      ipcRenderer.invoke('mdesk:deconstruct:read', input) as Promise<UiResult<DeconstructReportDto>>,
    run: (input) =>
      ipcRenderer.invoke('mdesk:deconstruct:run', input) as Promise<UiResult<DeconstructReportDto>>,
    createSheet: (input) =>
      ipcRenderer.invoke('mdesk:deconstruct:create-sheet', input) as Promise<
        UiResult<DeconstructCreateSheetResult>
      >,
  },
  scriptVersion: {
    list: (input) =>
      ipcRenderer.invoke('mdesk:script-version:list', input) as Promise<UiResult<ScriptVersionListDto>>,
    recordHuman: (input) =>
      ipcRenderer.invoke('mdesk:script-version:record-human', input) as Promise<
        UiResult<ScriptVersionRecordResultDto>
      >,
    select: (input) =>
      ipcRenderer.invoke('mdesk:script-version:select', input) as Promise<
        UiResult<ScriptVersionSelectResultDto>
      >,
    teleprompter: (input) =>
      ipcRenderer.invoke('mdesk:script-version:teleprompter', input) as Promise<
        UiResult<{ versionId: string; text: string }>
      >,
  },
  radar: {
    config: () => ipcRenderer.invoke('mdesk:radar:config', {}) as Promise<UiResult<RadarConfigDto>>,
    search: (input) => ipcRenderer.invoke('mdesk:radar:search', input) as Promise<UiResult<RadarSearchDto>>,
    listTopics: (input) =>
      ipcRenderer.invoke('mdesk:radar:topics:list', input) as Promise<UiResult<{ topics: RadarTopicDto[] }>>,
    addTopic: (input) =>
      ipcRenderer.invoke('mdesk:radar:topics:add', input) as Promise<UiResult<RadarTopicDto>>,
    removeTopic: (input) =>
      ipcRenderer.invoke('mdesk:radar:topics:remove', input) as Promise<UiResult<{ topicId: string }>>,
    exportCsv: (input) => ipcRenderer.invoke('mdesk:radar:export-csv', input) as Promise<UiResult<RadarCsvDto>>,
    importReferences: (input) =>
      ipcRenderer.invoke('mdesk:radar:import', input) as Promise<UiResult<RadarImportResultDto>>,
  },
};

contextBridge.exposeInMainWorld('mdesk', api);