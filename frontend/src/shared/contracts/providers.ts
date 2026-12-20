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
  protocol?: string;
  headers?: Record<string, string>;
}

export interface ProviderCardDto {
  id: string;
  name: string;
  kind: 'builtin' | 'custom' | 'file';
  configured: boolean;
  authType: 'api_key' | 'oauth' | 'none';
  supportsOAuth: boolean;
  maskedKey: string;
  baseUrl?: string;
  models: string[];
  imageModels: string[];
  hidden: boolean;
  protocol: string;
  headers: Record<string, string>;
}

export interface UsageRowDto {
  providerId: string;
  modelId: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  lastUsedAt: string;
}

export interface UsageLedgerDto {
  rows: UsageRowDto[];
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  days: number;
}

export interface ProviderOAuthEventDto {
  requestId: string;
  event: {
    type: string;
    message?: string;
    url?: string;
    instructions?: string;
    userCode?: string;
    verificationUri?: string;
    promptId?: string;
    promptType?: 'text' | 'secret' | 'select' | 'manual_code';
    promptMessage?: string;
    placeholder?: string;
    options?: Array<{ id: string; label: string; description?: string }>;
  };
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
  workspacePinned?: boolean;
  workspacePicker?: boolean;
  nextWorkspaceRoot?: string | null;
  restartRequired?: boolean;
  version: string;
  workspaceRoot: string;
  dbPath: string;
  schemaVersion: number;
  sqlite: boolean;
}

export interface UpdateStatusDto {
  currentVersion: string;
  latestVersion: string | null;
  available: boolean;
  checkedAt: string | null;
  releaseUrl: string | null;
}

export interface AppInfoDto {
  cancelled?: boolean;
  engine: EngineInfoDto;
  encryption: { available: boolean; warning: string | null };
}
