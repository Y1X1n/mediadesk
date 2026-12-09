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
import { MediaService, type ImportMediaResult, type MediaAsset } from './media/service.js';
import { AsrService, DEFAULT_ASR_SETTINGS, type AsrSettings } from './media/asr.js';
import type { MediaToolPaths } from './media/ffprobe.js';
import { EditDirectorService, EditPlanSchema, type EditPlan } from './media/edit-director.js';
import { ImageGenerationService } from './integrations/image-gen.js';
import { JianyingService, type JianyingExportResult } from './media/jianying.js';
import type { SubtitleCue } from './media/subtitle.js';
import {
  WechatService,
  type WechatCredentials,
  type RenderWechatInput,
  type RenderWechatResult,
  type WechatExportResult,
} from './publish/wechat.js';
import {
  ExportPackService,
  PLATFORMS,
  type ExportPackResult,
  type PlatformId,
} from './publish/export-pack.js';
import {
  ReviewService,
  type PublishMetrics,
  type PublishRecord,
  type ReviewAnalysis,
} from './publish/review.js';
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
export * from './media/ffprobe.js';
export * from './media/subtitle.js';
export * from './media/service.js';
export * from './media/asr.js';
export * from './media/edit-director.js';
export * from './media/jianying.js';
export * from './integrations/image-gen.js';
export * from './infra/zip.js';
export * from './publish/html.js';
export * from './publish/markdown.js';
export * from './publish/wechat.js';
export * from './publish/export-pack.js';
export * from './publish/review.js';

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
const SETTING_ASR = 'tools.asr';
const SETTING_DETECTED_TOOLS = 'tools.detected';
const SETTING_JIANYING_ROOT = 'jianying.draftRoot';

export interface DeepseekToolsSettings {
  enabled: boolean;
  baseUrl: string;
}

export interface DeepseekToolsInfo {
  enabled: boolean;
  baseUrl: string;
  keyConfigured: boolean;
}

export interface AsrInfo {
  mode: 'deepseek' | 'whisper';
  baseUrl: string;
  model: string;
  keyConfigured: boolean;
}

export interface MediaToolsInfo {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  detectedJianyingRoot: string | null;
  configuredJianyingRoot: string | null;
}

export interface DetectedTools {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  jianyingDraftRoot: string | null;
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
  readonly media: MediaService;
  readonly asr: AsrService;
  readonly imageGen: ImageGenerationService;
  readonly editDirector: EditDirectorService;
  readonly jianying: JianyingService;
  readonly wechat: WechatService;
  readonly exportPack: ExportPackService;
  readonly review: ReviewService;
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
    this.media = new MediaService(this.db, this.workspace, this.projects, () =>
      this.mediaToolPaths(),
    );
    this.asr = new AsrService({
      media: this.media,
      getSettings: () => this.settings.get<AsrSettings>(SETTING_ASR, DEFAULT_ASR_SETTINGS),
      getToolPaths: () => this.mediaToolPaths(),
      getApiKey: (providerId) => this.models.getProviderKey(providerId),
    });
    this.imageGen = new ImageGenerationService({
      models: this.models,
      media: this.media,
      projects: this.projects,
    });
    this.editDirector = new EditDirectorService(this.media, this.projects, this.models);
    this.jianying = new JianyingService(this.media, this.projects, this.workspace);
    this.wechat = new WechatService(this.projects, this.workspace, this.media, () =>
      this.wechatCredentials(),
    );
    this.exportPack = new ExportPackService(
      this.db,
      this.workspace,
      this.projects,
      this.accounts,
      this.media,
      this.models,
    );
    this.review = new ReviewService(this.db, this.projects, this.accounts, this.models);
    const toolServices = {
      workspace: this.workspace,
      projects: this.projects,
      accounts: this.accounts,
      radar: this.radar,
      deconstruct: this.deconstruct,
      writing: this.writing,
      media: this.media,
      asr: this.asr,
      imageGen: this.imageGen,
      editDirector: this.editDirector,
      jianying: this.jianying,
      wechat: this.wechat,
      exportPack: this.exportPack,
      review: this.review,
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

  private async autodetectTools(): Promise<void> {
    const detected = this.settings.get<Record<string, unknown>>(SETTING_DETECTED_TOOLS, {});
    const next: DetectedTools = {
      ffmpegPath: typeof detected['ffmpegPath'] === 'string' ? detected['ffmpegPath'] : null,
      ffprobePath: typeof detected['ffprobePath'] === 'string' ? detected['ffprobePath'] : null,
      jianyingDraftRoot:
        typeof detected['jianyingDraftRoot'] === 'string' ? detected['jianyingDraftRoot'] : null,
    };
    this.settings.set(SETTING_DETECTED_TOOLS, next);
  }

  setDetectedTools(detected: DetectedTools): void {
    this.settings.set(SETTING_DETECTED_TOOLS, detected);
  }

  private mediaToolPaths(): MediaToolPaths {
    const detected = this.settings.get<Record<string, unknown>>(SETTING_DETECTED_TOOLS, {});
    return {
      ffmpegPath: typeof detected['ffmpegPath'] === 'string' ? detected['ffmpegPath'] : null,
      ffprobePath: typeof detected['ffprobePath'] === 'string' ? detected['ffprobePath'] : null,
    };
  }

  async mediaToolsInfo(): Promise<MediaToolsInfo> {
    const detected = this.settings.get<Record<string, unknown>>(SETTING_DETECTED_TOOLS, {});
    const configured = this.settings.get<string>(SETTING_JIANYING_ROOT, '');
    return {
      ffmpegPath: typeof detected['ffmpegPath'] === 'string' ? detected['ffmpegPath'] : null,
      ffprobePath: typeof detected['ffprobePath'] === 'string' ? detected['ffprobePath'] : null,
      detectedJianyingRoot:
        typeof detected['jianyingDraftRoot'] === 'string' ? detected['jianyingDraftRoot'] : null,
      configuredJianyingRoot: configured.length > 0 ? configured : null,
    };
  }

  saveJianyingRoot(root: string | null): void {
    this.settings.set(SETTING_JIANYING_ROOT, root === null ? '' : root.trim());
  }

  async asrInfo(): Promise<AsrInfo> {
    const config = this.settings.get<AsrSettings>(SETTING_ASR, DEFAULT_ASR_SETTINGS);
    const key =
      config.mode === 'deepseek'
        ? await this.models.getProviderKey('deepseek')
        : ((await this.models.getProviderKey('asr-whisper')) ??
          (await this.models.getProviderKey('openai')));
    return {
      mode: config.mode,
      baseUrl: config.baseUrl,
      model: config.model,
      keyConfigured: key !== undefined && key.trim().length > 0,
    };
  }

  async saveAsrSettings(input: AsrSettings): Promise<AsrInfo> {
    if (input.mode !== 'deepseek' && input.mode !== 'whisper') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知语音转写模式：${input.mode}`);
    }
    let url: URL;
    try {
      url = new URL(input.baseUrl);
    } catch {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `语音转写 Base URL 无效：${input.baseUrl}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '语音转写 Base URL 仅支持 http/https。');
    }
    this.settings.set(SETTING_ASR, {
      mode: input.mode,
      baseUrl: input.baseUrl.replace(/\/+$/, ''),
      model: input.model.trim(),
    });
    return this.asrInfo();
  }

  async saveAsrKey(key: string): Promise<{ maskedKey: string }> {
    const maskedKey = await this.models.saveProviderKey('asr-whisper', key);
    return { maskedKey };
  }

  async importMedia(projectId: string, paths: string[]): Promise<ImportMediaResult> {
    return this.media.importMedia(projectId, paths);
  }

  async transcribe(
    assetId: string,
    signal?: AbortSignal,
  ): Promise<{
    asset: MediaAsset;
    cues: SubtitleCue[];
    provider: string;
    timingMode: string;
  }> {
    const result = await this.asr.transcribeAsset(assetId, signal);
    return {
      asset: result.asset,
      cues: result.cues,
      provider: result.result.provider,
      timingMode: result.result.timingMode,
    };
  }

  async generateCoverImage(input: {
    projectId: string;
    prompt: string;
    aspectRatio: string;
    kind: 'cover' | 'image';
  }): Promise<{ asset: MediaAsset; prompt: string }> {
    return this.imageGen.generate(input);
  }

  async planEdit(projectId: string, preferences: string): Promise<EditPlan> {
    return this.editDirector.plan(projectId, preferences);
  }

  async readEditPlan(projectId: string): Promise<{ plan: EditPlan; raw: string } | null> {
    return this.editDirector.readPlan(projectId);
  }

  async saveEditPlan(projectId: string, raw: unknown): Promise<EditPlan> {
    const parsed = EditPlanSchema.safeParse(raw);
    if (!parsed.success) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        `剪辑计划结构无效：${parsed.error.issues[0]?.message ?? '未知错误'}`,
      );
    }
    return this.editDirector.savePlan(projectId, parsed.data);
  }

  async exportJianying(projectId: string, copyToDraftRoot: boolean): Promise<JianyingExportResult> {
    const configured = this.settings.get<string>(SETTING_JIANYING_ROOT, '');
    return this.jianying.exportDraft(projectId, {
      copyToDraftRoot,
      draftRoot: configured.length > 0 ? configured : null,
    });
  }

  private async wechatCredentials(): Promise<WechatCredentials | null> {
    const raw = await this.models.getProviderKey('wechat-app');
    if (raw === undefined || raw.length === 0) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as Record<string, unknown>)['appId'] === 'string' &&
        typeof (parsed as Record<string, unknown>)['appSecret'] === 'string'
      ) {
        return {
          appId: (parsed as Record<string, unknown>)['appId'] as string,
          appSecret: (parsed as Record<string, unknown>)['appSecret'] as string,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  async wechatInfo(): Promise<{
    appIdMasked: string;
    appIdConfigured: boolean;
    secretConfigured: boolean;
  }> {
    return this.wechat.info();
  }

  async saveWechatConfig(input: {
    appId: string;
    appSecret: string;
  }): Promise<{ appIdMasked: string; appIdConfigured: boolean; secretConfigured: boolean }> {
    const existing = await this.wechatCredentials();
    const appId = input.appId.trim().length > 0 ? input.appId.trim() : (existing?.appId ?? '');
    const appSecret =
      input.appSecret.trim().length > 0 ? input.appSecret.trim() : (existing?.appSecret ?? '');
    if (appId.length === 0 || appSecret.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '公众号 AppID 与 AppSecret 必须同时配置。');
    }
    await this.models.saveProviderKey('wechat-app', JSON.stringify({ appId, appSecret }));
    return this.wechat.info();
  }

  async renderWechat(input: RenderWechatInput): Promise<RenderWechatResult> {
    return this.wechat.render(input);
  }

  async suggestWechatTitles(projectId: string): Promise<{ titles: string[]; digest: string }> {
    return this.wechat.suggestTitles(projectId, this.models);
  }

  async exportWechatHtml(input: RenderWechatInput): Promise<WechatExportResult> {
    return this.wechat.exportHtmlZip(input);
  }

  async pushWechatDraft(input: {
    projectId: string;
    themeId: string;
    title?: string;
    digest?: string;
    coverAssetId?: string;
  }): Promise<{ mediaId: string }> {
    return this.wechat.pushDraft(input);
  }

  async exportPlatformPack(projectId: string, platform: string): Promise<ExportPackResult> {
    return this.exportPack.generate(projectId, platform);
  }

  listPlatforms(): ReadonlyArray<{ id: PlatformId; label: string }> {
    return PLATFORMS.map((platform) => ({ id: platform.id, label: platform.label }));
  }

  listPublishRecords(projectId?: string): PublishRecord[] {
    return this.review.listRecords(projectId);
  }

  createPublishRecord(input: {
    projectId: string;
    platform: string;
    status?: string;
    publishedUrl?: string | null;
    publishedAt?: string | null;
    metrics?: PublishMetrics;
    reviewNotes?: string;
  }): PublishRecord {
    return this.review.createRecord(input);
  }

  updatePublishRecord(
    id: string,
    patch: {
      status?: string;
      publishedUrl?: string | null;
      publishedAt?: string | null;
      metrics?: PublishMetrics;
      reviewNotes?: string;
    },
  ): PublishRecord {
    return this.review.updateRecord(id, patch);
  }

  async analyzePublishReview(id: string): Promise<ReviewAnalysis> {
    return this.review.analyze(id);
  }

  async confirmPublishReview(
    id: string,
    rules: string[],
  ): Promise<{ record: PublishRecord; accountUpdated: boolean }> {
    return this.review.confirmReview(id, rules);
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
