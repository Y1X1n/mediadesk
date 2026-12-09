import { join } from 'node:path';
import { openDatabase, runMigrations, type Db } from './storage/db.js';
import { SettingsStore } from './storage/settings.js';
import { Workspace } from './storage/workspace.js';
import { AccountsService } from './accounts/service.js';
import { ProjectsService } from './projects/service.js';
import {
  DEFAULT_MODELS_CONFIG,
  ModelRegistry,
  generateCustomProviderId,
  type CustomProviderConfig,
  type ModelCatalog,
  type ModelsConfig,
  type ProviderTestResult,
} from './pi/models.js';
import { PersistentCredentialStore, type CredentialPersistence } from './pi/credentials.js';
import { CopilotService } from './pi/copilot.js';
import { createCopilotTools } from './pi/tools/index.js';
import { DeepseekTools } from './integrations/deepseek-tools.js';
import { RadarService } from './radar/service.js';
import { DeconstructService } from './deconstruct/service.js';
import { WritingService } from './writing/service.js';
import { MediaDeskError } from './infra/errors.js';
import { logger } from './infra/logger.js';

export * from './infra/errors.js';
export * from './infra/logger.js';
export * from './infra/ssrf.js';
export * from './infra/path-guard.js';
export * from './infra/atomic-write.js';
export * from './storage/db.js';
export * from './storage/workspace.js';
export * from './storage/settings.js';
export * from './accounts/service.js';
export * from './projects/service.js';
export * from './pi/models.js';
export * from './pi/credentials.js';
export * from './pi/copilot.js';
export * from './pi/tools/index.js';
export * from './prompts/copilot.js';
export * from './integrations/deepseek-tools.js';
export * from './radar/import.js';
export * from './radar/service.js';
export * from './deconstruct/service.js';
export * from './writing/deai.js';
export * from './writing/service.js';

export interface CreateEngineOptions {
  workspaceRoot: string;
  credentialPersistence: CredentialPersistence;
}

export interface EngineDescription {
  version: string;
  workspaceRoot: string;
  dbPath: string;
  schemaVersion: number;
  sqlite: boolean;
}

const ENGINE_VERSION = '4.0.0';
const SETTING_CUSTOM_PROVIDERS = 'models.custom_providers';
const SETTING_DEFAULT_MODELS = 'models.default';
const SETTING_DEEPSEEK_TOOLS = 'tools.deepseek';

export interface DeepseekToolsSettings {
  enabled: boolean;
  baseUrl: string;
}

export interface DeepseekToolsInfo {
  enabled: boolean;
  baseUrl: string;
  keyConfigured: boolean;
}

const DEFAULT_DEEPSEEK_TOOLS: DeepseekToolsSettings = {
  enabled: false,
  baseUrl: 'https://api.deepseek.com',
};

function validateCustomProvider(config: CustomProviderConfig): CustomProviderConfig {
  const name = config.name.trim();
  if (name.length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '自定义厂商名称不能为空。');
  }
  let url: URL;
  try {
    url = new URL(config.baseUrl);
  } catch {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `自定义厂商 Base URL 无效：${config.baseUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'Base URL 仅支持 http/https 协议。');
  }
  const modelIds = config.modelIds.map((id) => id.trim()).filter((id) => id.length > 0);
  if (modelIds.length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '自定义厂商至少需要一个模型 ID。');
  }
  const id = config.id.trim().length > 0 ? config.id.trim() : generateCustomProviderId();
  if (/^(deepseek|google|openrouter|openai|anthropic)$/.test(id)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `自定义厂商 ID 不能与内置厂商冲突：${id}`);
  }
  return {
    id,
    name,
    baseUrl: config.baseUrl.replace(/\/+$/, ''),
    modelIds: [...new Set(modelIds)],
  };
}

export class MediaDeskEngine {
  readonly workspace: Workspace;
  readonly db: Db;
  readonly settings: SettingsStore;
  readonly credentials: PersistentCredentialStore;
  readonly models: ModelRegistry;
  readonly accounts: AccountsService;
  readonly projects: ProjectsService;
  readonly deepseek: DeepseekTools;
  readonly radar: RadarService;
  readonly deconstruct: DeconstructService;
  readonly writing: WritingService;
  readonly copilot: CopilotService;
  private readonly schemaVersion: number;

  constructor(private readonly options: CreateEngineOptions) {
    this.workspace = new Workspace(options.workspaceRoot);
    this.db = openDatabase(this.workspace.dbPath);
    const migration = runMigrations(this.db);
    this.schemaVersion = migration.to;
    this.settings = new SettingsStore(this.db);
    this.credentials = new PersistentCredentialStore(options.credentialPersistence);
    this.models = new ModelRegistry(this.credentials);
    this.models.setCustomProviders(
      this.settings.get<CustomProviderConfig[]>(SETTING_CUSTOM_PROVIDERS, []),
    );
    this.models.setConfig(
      this.settings.get<ModelsConfig>(SETTING_DEFAULT_MODELS, DEFAULT_MODELS_CONFIG),
    );
    this.accounts = new AccountsService(this.db, this.workspace);
    this.projects = new ProjectsService(this.db, this.workspace);
    this.deepseek = new DeepseekTools({
      getConfig: () =>
        this.settings.get<DeepseekToolsSettings>(SETTING_DEEPSEEK_TOOLS, DEFAULT_DEEPSEEK_TOOLS),
      getApiKey: () => this.models.getProviderKey('deepseek'),
    });
    this.radar = new RadarService(this.db, this.deepseek);
    this.deconstruct = new DeconstructService(this.db, this.radar, this.models);
    this.writing = new WritingService(
      this.workspace,
      this.projects,
      this.accounts,
      this.radar,
      this.deconstruct,
      this.models,
    );
    const toolServices = {
      workspace: this.workspace,
      projects: this.projects,
      accounts: this.accounts,
      radar: this.radar,
      deconstruct: this.deconstruct,
      writing: this.writing,
    };
    this.copilot = new CopilotService({
      db: this.db,
      workspace: this.workspace,
      projects: this.projects,
      accounts: this.accounts,
      models: this.models,
      tools: createCopilotTools(toolServices),
    });
    logger.info('引擎已初始化', {
      workspaceRoot: options.workspaceRoot,
      schemaVersion: this.schemaVersion,
    });
  }

  async init(): Promise<void> {
    await this.workspace.ensureLayout();
    await this.autodetectTools();
  }

  describe(): EngineDescription {
    return {
      version: ENGINE_VERSION,
      workspaceRoot: this.workspace.root,
      dbPath: this.workspace.dbPath,
      schemaVersion: this.schemaVersion,
      sqlite: true,
    };
  }

  async settingsSnapshot(): Promise<ModelCatalog> {
    return this.models.buildCatalog();
  }

  async saveDefaultModels(config: ModelsConfig): Promise<ModelCatalog> {
    this.settings.set(SETTING_DEFAULT_MODELS, config);
    this.models.setConfig(config);
    return this.models.buildCatalog();
  }

  async saveCustomProviders(list: CustomProviderConfig[]): Promise<ModelCatalog> {
    const validated = list.map((config) => validateCustomProvider(config));
    this.settings.set(SETTING_CUSTOM_PROVIDERS, validated);
    this.models.setCustomProviders(validated);
    return this.models.buildCatalog();
  }

  async saveProviderKey(providerId: string, key: string): Promise<{ maskedKey: string }> {
    const maskedKey = await this.models.saveProviderKey(providerId, key);
    return { maskedKey };
  }

  async deleteProviderKey(providerId: string): Promise<ModelCatalog> {
    await this.models.deleteProviderKey(providerId);
    return this.models.buildCatalog();
  }

  async testProvider(input: { provider?: string; modelId?: string }): Promise<ProviderTestResult> {
    return this.models.testConnection(input);
  }

  async deepseekToolsInfo(): Promise<DeepseekToolsInfo> {
    const config = this.settings.get<DeepseekToolsSettings>(
      SETTING_DEEPSEEK_TOOLS,
      DEFAULT_DEEPSEEK_TOOLS,
    );
    const key = await this.models.getProviderKey('deepseek');
    return {
      enabled: config.enabled,
      baseUrl: config.baseUrl,
      keyConfigured: key !== undefined && key.trim().length > 0,
    };
  }

  async saveDeepseekTools(input: DeepseekToolsSettings): Promise<DeepseekToolsInfo> {
    let url: URL;
    try {
      url = new URL(input.baseUrl);
    } catch {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        `DeepSeek 工具 Base URL 无效：${input.baseUrl}`,
      );
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        'DeepSeek 工具 Base URL 仅支持 http/https。',
      );
    }
    this.settings.set(SETTING_DEEPSEEK_TOOLS, {
      enabled: input.enabled,
      baseUrl: input.baseUrl.replace(/\/+$/, ''),
    });
    return this.deepseekToolsInfo();
  }

  /** 预留的工具检测：记录 FFmpeg/ffprobe 与剪映草稿目录探测结果，供设置页展示。 */
  private async autodetectTools(): Promise<void> {
    const detected = this.settings.get<Record<string, unknown>>('tools.detected', {});
    const next = {
      ffmpegPath: typeof detected['ffmpegPath'] === 'string' ? detected['ffmpegPath'] : null,
      ffprobePath: typeof detected['ffprobePath'] === 'string' ? detected['ffprobePath'] : null,
      jianyingDraftRoot:
        typeof detected['jianyingDraftRoot'] === 'string' ? detected['jianyingDraftRoot'] : null,
    };
    this.settings.set('tools.detected', next);
  }

  getSetting<T>(key: string, fallback: T): T {
    return this.settings.get(key, fallback);
  }

  setSetting(key: string, value: unknown): void {
    this.settings.set(key, value);
  }

  close(): void {
    this.db.close();
  }
}

export function createEngine(options: CreateEngineOptions): MediaDeskEngine {
  return new MediaDeskEngine(options);
}

export { join as joinPath };
