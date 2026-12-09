export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: ErrorEnvelope };

export interface ErrorEnvelope {
  code: string;
  message: string;
  detail?: string;
}

export type AccountMode = 'store_ip' | 'creator' | 'matrix' | 'general';

export interface AccountDto {
  id: string;
  slug: string;
  name: string;
  mode: AccountMode;
  roleDesc: string;
  audience: string;
  toneStyle: string;
  catchphrases: string[];
  tabooWords: string[];
  learnedNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountCreateDto {
  name: string;
  mode?: AccountMode;
  roleDesc?: string;
  audience?: string;
  toneStyle?: string;
  catchphrases?: string[];
  tabooWords?: string[];
  learnedNotes?: string;
}

export type AccountUpdateDto = Partial<AccountCreateDto>;

export type ProjectStage = 'idea' | 'drafting' | 'shooting' | 'editing' | 'published';

export interface ProjectDto {
  id: string;
  accountId: string | null;
  title: string;
  stage: ProjectStage;
  goal: string;
  folderRelPath: string;
  sourceRefId: string | null;
  sourceAngleId: string | null;
  tags: string[];
  scriptUpdatedAt: string | null;
  charCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectDto {
  title: string;
  accountId?: string | null;
  goal?: string;
}

export type ScriptOrigin = 'ai' | 'human' | 'deai' | 'import';

export interface ScriptReadDto {
  content: string;
  updatedAt: string | null;
  charCount: number;
}

export interface ScriptVersionDto {
  relPath: string;
  label: string;
  origin: ScriptOrigin;
  charCount: number;
  createdAt: string;
}

export interface SaveScriptDto {
  projectId: string;
  content: string;
  expectedUpdatedAt?: string | null;
  origin?: ScriptOrigin;
  label?: string;
  forceSnapshot?: boolean;
}

export interface SaveScriptResultDto {
  saved: boolean;
  conflict?: { currentUpdatedAt: string };
  version?: ScriptVersionDto;
  updatedAt: string;
  charCount: number;
}

export interface ModelSelectionDto {
  provider: string;
  id: string;
}

export interface ModelsConfigDto {
  chat: ModelSelectionDto | null;
  utility: ModelSelectionDto | null;
  image: ModelSelectionDto | null;
}

export interface CustomProviderDto {
  id: string;
  name: string;
  baseUrl: string;
  modelIds: string[];
}

export interface ProviderCardDto {
  id: string;
  name: string;
  kind: 'builtin' | 'custom';
  configured: boolean;
  maskedKey: string;
  baseUrl?: string;
  models: string[];
  imageModels: string[];
}

export interface ModelCatalogDto {
  providers: ProviderCardDto[];
  defaults: ModelsConfigDto;
  customProviders: CustomProviderDto[];
}

export interface ProviderTestResultDto {
  ok: true;
  latencyMs: number;
  model: string;
  sample: string;
}

export interface EngineInfoDto {
  version: string;
  workspaceRoot: string;
  dbPath: string;
  schemaVersion: number;
  sqlite: boolean;
}

export interface AppInfoDto {
  engine: EngineInfoDto;
  encryption: { available: boolean; warning: string | null };
}

export interface CopilotSessionDto {
  id: string;
  projectId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface CopilotUsageDto {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  costTotal: number;
}

export interface CopilotMessageDto {
  id: string;
  role: string;
  content: string;
  toolCalls: unknown;
  usage: CopilotUsageDto | null;
  createdAt: string;
}

export interface CopilotApplyActionDto {
  kind: 'apply_script';
  projectId: string;
  versionRelPath: string;
  label: string;
  charCount: number;
}

export type CopilotEventDto =
  | { type: 'delta'; sessionId: string; text: string }
  | { type: 'tool_start'; sessionId: string; toolName: string; argsSummary: string }
  | {
      type: 'tool_end';
      sessionId: string;
      toolName: string;
      status: 'ok' | 'error';
      summary: string;
      durationMs?: number;
      applyAction?: CopilotApplyActionDto;
    }
  | { type: 'done'; sessionId: string; text: string; usage?: CopilotUsageDto; aborted?: boolean }
  | { type: 'error'; sessionId: string; code: string; message: string; detail?: string };

export interface CopilotPageContextDto {
  page: string;
  projectId?: string | null;
  accountId?: string | null;
}

export interface CopilotSendDto {
  sessionId: string;
  text: string;
  pageContext: CopilotPageContextDto;
}

export interface MediadeskApi {
  settings: {
    info(): Promise<IpcResult<AppInfoDto>>;
    catalog(): Promise<IpcResult<ModelCatalogDto>>;
    saveDefaults(config: ModelsConfigDto): Promise<IpcResult<ModelCatalogDto>>;
    saveCustomProviders(list: CustomProviderDto[]): Promise<IpcResult<ModelCatalogDto>>;
    saveKey(input: { providerId: string; key: string }): Promise<IpcResult<{ maskedKey: string }>>;
    deleteKey(providerId: string): Promise<IpcResult<ModelCatalogDto>>;
    testProvider(input: {
      provider?: string;
      modelId?: string;
    }): Promise<IpcResult<ProviderTestResultDto>>;
    pickWorkspace(): Promise<IpcResult<AppInfoDto>>;
    openWorkspace(): Promise<IpcResult<{ opened: boolean }>>;
  };
  accounts: {
    list(): Promise<IpcResult<AccountDto[]>>;
    create(input: AccountCreateDto): Promise<IpcResult<AccountDto>>;
    update(id: string, patch: AccountUpdateDto): Promise<IpcResult<AccountDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
  };
  projects: {
    list(): Promise<IpcResult<ProjectDto[]>>;
    create(input: CreateProjectDto): Promise<IpcResult<ProjectDto>>;
    updateStage(id: string, stage: ProjectStage): Promise<IpcResult<ProjectDto>>;
    delete(id: string): Promise<IpcResult<{ deleted: boolean }>>;
    openFolder(id: string): Promise<IpcResult<{ opened: boolean }>>;
  };
  script: {
    read(projectId: string): Promise<IpcResult<ScriptReadDto>>;
    save(input: SaveScriptDto): Promise<IpcResult<SaveScriptResultDto>>;
    versions(projectId: string): Promise<IpcResult<ScriptVersionDto[]>>;
    readVersion(projectId: string, relPath: string): Promise<IpcResult<{ content: string }>>;
    applyVersion(projectId: string, relPath: string): Promise<IpcResult<SaveScriptResultDto>>;
  };
  copilot: {
    startSession(input: {
      projectId?: string | null;
      title?: string;
    }): Promise<IpcResult<CopilotSessionDto>>;
    sessions(projectId?: string | null): Promise<IpcResult<CopilotSessionDto[]>>;
    history(sessionId: string): Promise<IpcResult<CopilotMessageDto[]>>;
    send(input: CopilotSendDto): Promise<IpcResult<{ completed: boolean }>>;
    abort(sessionId: string): Promise<IpcResult<{ aborted: boolean }>>;
    onEvent(callback: (event: CopilotEventDto) => void): () => void;
  };
}

export const IPC = {
  settingsInfo: 'settings:info',
  settingsCatalog: 'settings:catalog',
  settingsSaveDefaults: 'settings:save-defaults',
  settingsSaveCustomProviders: 'settings:save-custom-providers',
  settingsSaveKey: 'settings:save-key',
  settingsDeleteKey: 'settings:delete-key',
  settingsTestProvider: 'settings:test-provider',
  settingsPickWorkspace: 'settings:pick-workspace',
  settingsOpenWorkspace: 'settings:open-workspace',
  accountsList: 'accounts:list',
  accountsCreate: 'accounts:create',
  accountsUpdate: 'accounts:update',
  accountsDelete: 'accounts:delete',
  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsUpdateStage: 'projects:update-stage',
  projectsDelete: 'projects:delete',
  projectsOpenFolder: 'projects:open-folder',
  scriptRead: 'script:read',
  scriptSave: 'script:save',
  scriptVersions: 'script:versions',
  scriptReadVersion: 'script:read-version',
  scriptApplyVersion: 'script:apply-version',
  copilotStartSession: 'copilot:start-session',
  copilotSessions: 'copilot:sessions',
  copilotHistory: 'copilot:history',
  copilotSend: 'copilot:send',
  copilotAbort: 'copilot:abort',
  copilotEvent: 'copilot:event',
} as const;

export const STAGE_LABELS: Record<ProjectStage, string> = {
  idea: '灵感',
  drafting: '写稿中',
  shooting: '拍摄筹备',
  editing: '剪辑中',
  published: '已发布',
};

export const MODE_LABELS: Record<AccountMode, string> = {
  store_ip: '门店/老板 IP',
  creator: '个人博主',
  matrix: '多号矩阵',
  general: '通用',
};

export const ORIGIN_LABELS: Record<ScriptOrigin, string> = {
  ai: 'AI 生成',
  human: '人工',
  deai: '去 AI 味',
  import: '导入',
};

export function formatDateTime(iso: string | null): string {
  if (iso === null || iso.length === 0) {
    return '未有记录';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}
