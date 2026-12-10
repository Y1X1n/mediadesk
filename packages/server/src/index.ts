import { join } from 'node:path';
import type { AuthInteraction } from '@earendil-works/pi-ai';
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
import { DiscoverRadarService } from './radar/discover-service.js';
import { DISCOVER_COLUMNS } from './radar/discover.js';
import { LinkResolverService } from './resolver/service.js';
import { CdpResolverService } from './resolver/cdp-resolver.js';
import { TranscriptService } from './resolver/transcript.js';
import { NewsService } from './news/service.js';
import { CreatorsService } from './creators/service.js';
import { FrameworksService } from './frameworks/service.js';
import { BenchmarkService } from './benchmark/service.js';
import {
  ResearchService,
  DEFAULT_RESEARCH_CONFIG,
  type ResearchConfig,
} from './research/web-search.js';
import type { ChromiumCdpDriver } from './browser/cdp-driver.js';
import { HotspotService } from './hotspot/service.js';
import { DEFAULT_HOTSPOT_CONFIG, type HotspotConfig } from './hotspot/types.js';
import { MaitianService } from './maitian/service.js';
import type { MaitianSchedule } from './maitian/types.js';
import { DeepReportService } from './deconstruct/deep-report-service.js';
import { TopicsService } from './topics/service.js';
import { ComplianceService } from './writing/compliance.js';
import { ViralScoreService } from './writing/viral-score.js';
import { CardsService } from './cards/service.js';
import { LocalMcpServer } from './mcp/server.js';
import { createMcpTools } from './mcp/tools.js';
import {
  ChannelOAuthService,
  type ChannelOAuthConfig,
  type ChannelOAuthProfile,
} from './auth/channel-oauth.js';
import { DeconstructService } from './deconstruct/service.js';
import { WritingService } from './writing/service.js';
import {
  MediaService,
  type ImportMediaResult,
  type MediaAsset,
  type PublishCovers,
} from './media/service.js';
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
import {
  AnalyticsService,
  CHANNEL_PLATFORMS,
  type AnalyticsMetric,
  type AnalyticsOverview,
  type ChannelAccount,
  type ChannelDiagnosis,
  type ChannelSnapshot,
  type SnapshotImportResult,
} from './analytics/service.js';
import { MediaDeskError } from './infra/errors.js';
import { logger, maskKey } from './infra/logger.js';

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
export * from './analytics/service.js';
export * from './resolver/share.js';
export * from './resolver/redirect.js';
export * from './resolver/adapters.js';
export * from './resolver/service.js';
export * from './radar/discover.js';
export * from './radar/discover-service.js';
export * from './news/rss.js';
export * from './news/service.js';
export * from './creators/service.js';
export * from './deconstruct/deep-report.js';
export * from './deconstruct/deep-report-service.js';
export * from './topics/service.js';
export * from './writing/compliance.js';
export * from './writing/viral-score.js';
export * from './cards/types.js';
export * from './cards/templates.js';
export * from './cards/service.js';
export * from './pi/structured.js';
export * from './mcp/server.js';
export * from './mcp/tools.js';
export * from './auth/channel-oauth.js';
export * from './infra/zip-read.js';
export * from './integrations/xlsx.js';
export * from './infra/secret-vault.js';
export * from './infra/server-secret.js';
export * from './infra/tool-detect.js';
export * from './browser/chrome-detect.js';
export * from './browser/cdp-driver.js';
export * from './browser/card-renderer.js';
export * from './frameworks/schema.js';
export * from './frameworks/builtins.js';
export * from './frameworks/service.js';
export * from './benchmark/types.js';
export * from './benchmark/parse.js';
export * from './benchmark/compute.js';
export * from './benchmark/report.js';
export * from './benchmark/collectors.js';
export * from './benchmark/service.js';
export * from './research/readability.js';
export * from './research/fetch-page.js';
export * from './research/web-search.js';
export * from './hotspot/types.js';
export * from './hotspot/parsers.js';
export * from './hotspot/adapters.js';
export * from './hotspot/relevance.js';
export * from './hotspot/service.js';
export * from './maitian/types.js';
export * from './maitian/login-doctor.js';
export * from './maitian/collectors.js';
export * from './maitian/feishu.js';
export * from './maitian/review.js';
export * from './maitian/faststart.js';
export * from './maitian/publish-format.js';
export * from './maitian/publish-export.js';
export * from './maitian/service.js';

export interface CreateEngineOptions {
  workspaceRoot: string;
  credentialPersistence: CredentialPersistence;
  openExternal?: (url: string) => void | Promise<void>;
  channelOAuthFetch?: typeof fetch;
  analyticsFetch?: typeof fetch;
}

export interface EngineDescription {
  version: string;
  workspaceRoot: string;
  dbPath: string;
  schemaVersion: number;
  sqlite: boolean;
}

const ENGINE_VERSION = '6.0.0';
const SETTING_CUSTOM_PROVIDERS = 'models.custom_providers';
const SETTING_DEFAULT_MODELS = 'models.default';
const SETTING_DEEPSEEK_TOOLS = 'tools.deepseek';
const SETTING_ASR = 'tools.asr';
const SETTING_DETECTED_TOOLS = 'tools.detected';
const SETTING_JIANYING_ROOT = 'jianying.draftRoot';
const SETTING_YTDLP = 'tools.ytdlp.custom';
const SETTING_RESOLVER = 'resolver.config';
const SETTING_MCP = 'mcp.config';
const SETTING_RESEARCH = 'research.config';
const SETTING_HOTSPOT = 'hotspot.config';
const SETTING_MAITIAN_SCHEDULE = 'maitian.schedule';
const DEFAULT_MAITIAN_SCHEDULE: MaitianSchedule = {
  dailyCollect: false,
  time: '10:00',
  autoReview: true,
};
const PROVIDER_YOUTUBE = 'youtube-api';
const PROVIDER_RESOLVER = 'resolver-token';
const PROVIDER_MCP_TOKEN = 'mcp-token';

export interface McpConfig {
  enabled: boolean;
  port: number;
}

export interface McpInfo extends McpConfig {
  running: boolean;
  actualPort: number | null;
  tokenConfigured: boolean;
}

const DEFAULT_MCP_CONFIG: McpConfig = { enabled: false, port: 18765 };

const DEFAULT_RESOLVER_CONFIG: ResolverConfig = {
  provider: 'off',
  baseUrl: 'https://api.tikhub.io',
  itemEndpointUrl: '',
  creatorEndpointUrl: '',
};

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
  ytdlpPath: string | null;
  detectedYtdlpPath: string | null;
  configuredYtdlpPath: string | null;
  detectedJianyingRoot: string | null;
  configuredJianyingRoot: string | null;
}

export interface DetectedTools {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  ytdlpPath: string | null;
  jianyingDraftRoot: string | null;
}

export type ResolverProvider = 'off' | 'tikhub' | 'custom';

export interface ResolverConfig {
  provider: ResolverProvider;
  baseUrl: string;
  itemEndpointUrl: string;
  creatorEndpointUrl: string;
}

export interface ResolverInfo extends ResolverConfig {
  tokenConfigured: boolean;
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
  readonly radar: DiscoverRadarService;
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
  readonly analytics: AnalyticsService;
  readonly channelOauth: ChannelOAuthService;
  readonly resolver: CdpResolverService;
  readonly news: NewsService;
  readonly creators: CreatorsService;
  readonly frameworks: FrameworksService;
  readonly benchmark: BenchmarkService;
  readonly research: ResearchService;
  readonly hotspot: HotspotService;
  readonly maitian: MaitianService;
  private browserDriver: ChromiumCdpDriver | null = null;
  readonly deepReport: DeepReportService;
  readonly topics: TopicsService;
  readonly compliance: ComplianceService;
  readonly viral: ViralScoreService;
  readonly cards: CardsService;
  readonly mcp: LocalMcpServer;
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
    this.resolver = new CdpResolverService(
      new LinkResolverService({
        getConfig: () =>
          this.settings.get<ResolverConfig>(SETTING_RESOLVER, DEFAULT_RESOLVER_CONFIG),
        getResolverToken: () => this.models.getProviderKey(PROVIDER_RESOLVER),
        getYoutubeApiKey: () => this.models.getProviderKey(PROVIDER_YOUTUBE),
        getYtdlpPath: () => this.mediaToolPaths().ytdlpPath ?? null,
      }),
      () => this.requireBrowserDriver(),
    );
    this.research = new ResearchService({
      cdp: () => this.requireBrowserDriver(),
      deepseek: this.deepseek,
      getConfig: () => this.settings.get<ResearchConfig>(SETTING_RESEARCH, DEFAULT_RESEARCH_CONFIG),
    });
    this.radar = new DiscoverRadarService(this.db, this.deepseek, {
      getYoutubeApiKey: () => this.models.getProviderKey(PROVIDER_YOUTUBE),
    });
    this.deconstruct = new DeconstructService(this.db, this.radar, this.models);
    this.deepReport = new DeepReportService(
      this.db,
      this.radar,
      this.projects,
      this.accounts,
      this.models,
    );
    this.topics = new TopicsService(this.db, this.radar);
    this.compliance = new ComplianceService(this.db, this.projects, this.accounts, this.models);
    this.viral = new ViralScoreService(this.db, this.projects, this.models);
    this.cards = new CardsService(this.db, this.models);
    this.mcp = new LocalMcpServer({
      tools: createMcpTools({
        radar: this.radar,
        resolver: this.resolver,
        topics: this.topics,
        deepReport: this.deepReport,
        projects: this.projects,
        cards: this.cards,
      }),
      getToken: () => this.models.getProviderKey(PROVIDER_MCP_TOKEN),
      setToken: async (token) => {
        await this.models.saveProviderKey(PROVIDER_MCP_TOKEN, token);
      },
    });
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
    this.news = new NewsService(this.db, this.projects, this.deepseek);
    this.creators = new CreatorsService(this.db, this.resolver, {
      getYoutubeApiKey: () => this.models.getProviderKey(PROVIDER_YOUTUBE),
      getTikhub: async () => {
        const config = this.settings.get<ResolverConfig>(SETTING_RESOLVER, DEFAULT_RESOLVER_CONFIG);
        if (config.provider !== 'tikhub') {
          return null;
        }
        return {
          baseUrl: config.baseUrl,
          token: await this.models.getProviderKey(PROVIDER_RESOLVER),
        };
      },
    });
    this.frameworks = new FrameworksService(
      this.db,
      this.projects,
      this.accounts,
      this.models,
      this.radar,
    );
    this.benchmark = new BenchmarkService(
      this.db,
      this.creators,
      this.accounts,
      this.frameworks,
      this.models,
      () => this.requireBrowserDriver(),
      () => this.models.getProviderKey(PROVIDER_YOUTUBE),
    );
    this.hotspot = new HotspotService(
      this.db,
      this.accounts,
      this.frameworks,
      this.models,
      () => this.settings.get<HotspotConfig>(SETTING_HOTSPOT, DEFAULT_HOTSPOT_CONFIG),
      (config) => {
        this.settings.set(SETTING_HOTSPOT, config);
      },
    );
    this.asr = new AsrService({
      media: this.media,
      getSettings: () => this.settings.get<AsrSettings>(SETTING_ASR, DEFAULT_ASR_SETTINGS),
      getToolPaths: () => this.mediaToolPaths(),
      getApiKey: (providerId) => this.models.getProviderKey(providerId),
    });
    this.resolver.setTranscriptService(
      new TranscriptService(this.asr, () => this.mediaToolPaths().ytdlpPath ?? null),
    );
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
    this.analytics = new AnalyticsService({
      db: this.db,
      models: this.models,
      getWechatAccessToken: () => this.wechat.syncAccessToken(),
      getYoutubeApiKey: () => this.models.getProviderKey(PROVIDER_YOUTUBE),
      ...(options.analyticsFetch === undefined ? {} : { fetchImpl: options.analyticsFetch }),
    });
    this.channelOauth = new ChannelOAuthService({
      credentials: this.credentials,
      ...(options.openExternal === undefined ? {} : { openExternal: options.openExternal }),
      ...(options.channelOAuthFetch === undefined ? {} : { fetchImpl: options.channelOAuthFetch }),
      onConnected: async (profile) => {
        const { account } = await this.analytics.applyChannelProfile(profile, 'oauth');
        return { channelAccountId: account.id };
      },
    });
    this.maitian = new MaitianService({
      db: this.db,
      getCdp: () => this.requireBrowserDriver(),
      analytics: this.analytics,
      models: this.models,
      media: this.media,
      projects: this.projects,
      workspace: this.workspace,
      getFfmpegPath: () => this.mediaToolPaths().ffmpegPath,
      getSchedule: () =>
        this.settings.get<MaitianSchedule>(SETTING_MAITIAN_SCHEDULE, DEFAULT_MAITIAN_SCHEDULE),
      setSchedule: (schedule) => {
        this.settings.set(SETTING_MAITIAN_SCHEDULE, schedule);
      },
    });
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
      resolver: this.resolver,
      deepReport: this.deepReport,
      compliance: this.compliance,
      viral: this.viral,
      cards: this.cards,
      frameworks: this.frameworks,
      creators: this.creators,
      benchmark: this.benchmark,
      research: this.research,
      hotspot: this.hotspot,
      maitian: this.maitian,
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

  attachBrowser(driver: ChromiumCdpDriver): void {
    this.browserDriver = driver;
  }

  private requireBrowserDriver(): ChromiumCdpDriver {
    if (this.browserDriver === null) {
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        '专用 Chromium CDP 驱动尚未挂载，请通过本地服务启动以启用对标采集。',
      );
    }
    return this.browserDriver;
  }

  async init(): Promise<void> {
    await this.workspace.ensureLayout();
    this.frameworks.ensureBuiltins();
    this.hotspot.ensureSources();
    this.hotspot.startScheduler();
    this.maitian.ensureStates();
    this.maitian.startScheduler();
    await this.autodetectTools();
    const mcpConfig = this.settings.get<McpConfig>(SETTING_MCP, DEFAULT_MCP_CONFIG);
    if (mcpConfig.enabled) {
      try {
        await this.mcp.start(mcpConfig.port);
      } catch (error) {
        logger.warn('MCP Server 自动启动失败', {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  async mcpInfo(): Promise<McpInfo> {
    const config = this.settings.get<McpConfig>(SETTING_MCP, DEFAULT_MCP_CONFIG);
    const status = this.mcp.status();
    const token = await this.models.getProviderKey(PROVIDER_MCP_TOKEN);
    return {
      enabled: config.enabled,
      port: config.port,
      running: status.running,
      actualPort: status.port,
      tokenConfigured: token !== undefined && token.trim().length > 0,
    };
  }

  async saveMcpConfig(input: McpConfig): Promise<McpInfo> {
    if (!Number.isInteger(input.port) || input.port < 1024 || input.port > 65535) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'MCP 端口必须是 1024-65535 的整数。');
    }
    this.settings.set(SETTING_MCP, { enabled: input.enabled, port: input.port });
    if (input.enabled) {
      try {
        await this.mcp.start(input.port);
      } catch (error) {
        this.settings.set(SETTING_MCP, { enabled: false, port: input.port });
        throw new MediaDeskError(
          'ERR_IO',
          `MCP Server 启动失败：${error instanceof Error ? error.message : '端口可能被占用'}`,
        );
      }
    } else {
      await this.mcp.stop();
    }
    return this.mcpInfo();
  }

  async rotateMcpToken(): Promise<{ maskedKey: string }> {
    const token = await this.mcp.rotateToken();
    return { maskedKey: maskKey(token) };
  }

  async mcpClientConfig(): Promise<string> {
    const config = this.settings.get<McpConfig>(SETTING_MCP, DEFAULT_MCP_CONFIG);
    if (!config.enabled) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '请先启用本地 MCP Server。');
    }
    if (!this.mcp.status().running) {
      await this.mcp.start(config.port);
    }
    const token = await this.models.getProviderKey(PROVIDER_MCP_TOKEN);
    if (token === undefined || token.length === 0) {
      await this.mcp.rotateToken();
    }
    const latest = (await this.models.getProviderKey(PROVIDER_MCP_TOKEN)) ?? '';
    return JSON.stringify(
      {
        mcpServers: {
          mediadesk: {
            type: 'http',
            url: `http://127.0.0.1:${config.port}/mcp`,
            headers: { Authorization: `Bearer ${latest}` },
          },
        },
      },
      null,
      2,
    );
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

  async startProviderOAuth(
    providerId: string,
    interaction: AuthInteraction,
  ): Promise<{ authType: 'oauth' }> {
    return this.models.startProviderOAuth(providerId, interaction);
  }

  async logoutProvider(providerId: string): Promise<void> {
    await this.models.logoutProvider(providerId);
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
      ytdlpPath: typeof detected['ytdlpPath'] === 'string' ? detected['ytdlpPath'] : null,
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
    const configuredYtdlp = this.settings.get<string>(SETTING_YTDLP, '');
    return {
      ffmpegPath: typeof detected['ffmpegPath'] === 'string' ? detected['ffmpegPath'] : null,
      ffprobePath: typeof detected['ffprobePath'] === 'string' ? detected['ffprobePath'] : null,
      ytdlpPath:
        configuredYtdlp.length > 0
          ? configuredYtdlp
          : typeof detected['ytdlpPath'] === 'string'
            ? detected['ytdlpPath']
            : null,
    };
  }

  async mediaToolsInfo(): Promise<MediaToolsInfo> {
    const detected = this.settings.get<Record<string, unknown>>(SETTING_DETECTED_TOOLS, {});
    const configured = this.settings.get<string>(SETTING_JIANYING_ROOT, '');
    const configuredYtdlp = this.settings.get<string>(SETTING_YTDLP, '');
    const detectedYtdlp = typeof detected['ytdlpPath'] === 'string' ? detected['ytdlpPath'] : null;
    return {
      ffmpegPath: typeof detected['ffmpegPath'] === 'string' ? detected['ffmpegPath'] : null,
      ffprobePath: typeof detected['ffprobePath'] === 'string' ? detected['ffprobePath'] : null,
      ytdlpPath: configuredYtdlp.length > 0 ? configuredYtdlp : detectedYtdlp,
      detectedYtdlpPath: detectedYtdlp,
      configuredYtdlpPath: configuredYtdlp.length > 0 ? configuredYtdlp : null,
      detectedJianyingRoot:
        typeof detected['jianyingDraftRoot'] === 'string' ? detected['jianyingDraftRoot'] : null,
      configuredJianyingRoot: configured.length > 0 ? configured : null,
    };
  }

  saveJianyingRoot(root: string | null): void {
    this.settings.set(SETTING_JIANYING_ROOT, root === null ? '' : root.trim());
  }

  saveYtdlpPath(path: string | null): void {
    this.settings.set(SETTING_YTDLP, path === null ? '' : path.trim());
  }

  async resolverInfo(): Promise<ResolverInfo> {
    const config = this.settings.get<ResolverConfig>(SETTING_RESOLVER, DEFAULT_RESOLVER_CONFIG);
    const token = await this.models.getProviderKey(PROVIDER_RESOLVER);
    return {
      provider: config.provider,
      baseUrl: config.baseUrl,
      itemEndpointUrl: config.itemEndpointUrl,
      creatorEndpointUrl: config.creatorEndpointUrl,
      tokenConfigured: token !== undefined && token.trim().length > 0,
    };
  }

  async saveResolverConfig(input: ResolverConfig): Promise<ResolverInfo> {
    if (input.provider !== 'off' && input.provider !== 'tikhub' && input.provider !== 'custom') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知解析服务模式：${input.provider}`);
    }
    for (const [field, value] of Object.entries({
      baseUrl: input.baseUrl,
      itemEndpointUrl: input.itemEndpointUrl,
      creatorEndpointUrl: input.creatorEndpointUrl,
    })) {
      if (value.trim().length === 0) {
        continue;
      }
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', `解析服务 ${field} 不是合法 URL。`);
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', `解析服务 ${field} 仅支持 http/https。`);
      }
    }
    this.settings.set(SETTING_RESOLVER, {
      provider: input.provider,
      baseUrl: input.baseUrl.replace(/\/+$/, ''),
      itemEndpointUrl: input.itemEndpointUrl.trim(),
      creatorEndpointUrl: input.creatorEndpointUrl.trim(),
    });
    return this.resolverInfo();
  }

  async saveResolverToken(token: string): Promise<{ maskedKey: string }> {
    const maskedKey = await this.models.saveProviderKey(PROVIDER_RESOLVER, token);
    return { maskedKey };
  }

  async saveYoutubeKey(key: string): Promise<{ maskedKey: string }> {
    const maskedKey = await this.models.saveProviderKey(PROVIDER_YOUTUBE, key);
    return { maskedKey };
  }

  async testParserConfig(): Promise<{ ok: boolean; status?: number; message: string }> {
    const config = this.settings.get<ResolverConfig>(SETTING_RESOLVER, DEFAULT_RESOLVER_CONFIG);
    if (config.provider === 'off') {
      return { ok: false, message: '解析服务未启用，请先选择 TikHub 或自定义端点。' };
    }
    const token = await this.models.getProviderKey(PROVIDER_RESOLVER);
    if (config.provider === 'tikhub') {
      if (token === undefined || token.trim().length === 0) {
        return { ok: false, message: 'TikHub 解析需要 Token，请先保存。' };
      }
      const response = await fetch(
        `${config.baseUrl.replace(/\/+$/, '')}/api/v1/tikhub/user/get_user_info`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(20_000),
        },
      );
      return {
        ok: response.status < 500,
        status: response.status,
        message:
          response.status < 500
            ? `解析服务可达（HTTP ${response.status}）。`
            : `解析服务异常（HTTP ${response.status}）。`,
      };
    }
    if (config.itemEndpointUrl.trim().length === 0) {
      return { ok: false, message: '自定义解析需要填写视频解析端点 URL。' };
    }
    const response = await fetch(config.itemEndpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({
        rawInput: 'https://www.douyin.com/',
        url: 'https://www.douyin.com/',
        canonicalUrl: 'https://www.douyin.com/',
        platform: 'douyin',
        kind: 'item',
        fetchComments: false,
        test: true,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    return {
      ok: response.status < 500,
      status: response.status,
      message:
        response.status < 500
          ? `自定义解析端点可达（HTTP ${response.status}）。`
          : `自定义解析端点异常（HTTP ${response.status}）。`,
    };
  }

  async testYoutubeKey(): Promise<{ ok: boolean; status: number; message: string }> {
    const key = await this.models.getProviderKey(PROVIDER_YOUTUBE);
    if (key === undefined || key.trim().length === 0) {
      return { ok: false, status: 0, message: '尚未配置 YouTube Data API Key。' };
    }
    const response = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(key)}`,
      { signal: AbortSignal.timeout(20_000) },
    );
    return {
      ok: response.status === 200,
      status: response.status,
      message:
        response.status === 200
          ? 'YouTube Data API 连接成功。'
          : `YouTube Data API 返回 HTTP ${response.status}。`,
    };
  }

  async youtubeInfo(): Promise<{ configured: boolean; maskedKey: string }> {
    const key = await this.models.getProviderKey(PROVIDER_YOUTUBE);
    if (key === undefined || key.trim().length === 0) {
      return { configured: false, maskedKey: '' };
    }
    return { configured: true, maskedKey: maskKey(key) };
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

  async preparePublishVideo(
    projectId: string,
    path: string,
  ): Promise<{ asset: MediaAsset; covers: PublishCovers; warnings: string[] }> {
    const imported = await this.media.importMedia(projectId, [path]);
    const asset = imported.assets.find((item) => item.kind === 'video');
    if (asset === undefined) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        imported.warnings[0] ?? '未能导入视频文件，请选择 mp4/mov/mkv/webm 等视频。',
      );
    }
    const covers = await this.media.createPublishCovers(asset.id);
    return { asset, covers, warnings: imported.warnings };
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

  analyticsOverview(metric: AnalyticsMetric, rangeDays: number): AnalyticsOverview {
    return this.analytics.getOverview(metric, rangeDays);
  }

  listChannelPlatforms(): ReadonlyArray<{ id: string; label: string }> {
    return CHANNEL_PLATFORMS;
  }

  listDiscoverColumns(): ReadonlyArray<{ key: string; label: string }> {
    return DISCOVER_COLUMNS.map((column) => ({ key: column.key, label: column.label }));
  }

  upsertChannelAccount(input: {
    id?: string;
    accountId?: string | null;
    platform: string;
    handleName: string;
    platformUid?: string | null;
    profileUrl?: string | null;
    avatarUrl?: string | null;
    authMode?: ChannelAccount['authMode'];
    oauthExpiresAt?: string | null;
    followers?: number | null;
    totalReads?: number | null;
    totalPlays?: number | null;
    totalLikes?: number | null;
  }): ChannelAccount {
    return this.analytics.upsertChannelAccount(input);
  }

  deleteChannelAccount(id: string): void {
    this.analytics.deleteChannelAccount(id);
  }

  listChannelSnapshots(channelAccountId: string, limit = 30): ChannelSnapshot[] {
    return this.analytics.listSnapshots(channelAccountId, limit);
  }

  recordChannelSnapshot(input: {
    channelAccountId: string;
    statDate?: string;
    followers?: number | null;
    newFollowers?: number | null;
    reads?: number | null;
    plays?: number | null;
  }): ChannelSnapshot {
    return this.analytics.recordSnapshot(input);
  }

  importChannelSnapshots(csvText: string): Promise<SnapshotImportResult> {
    return this.analytics.importSnapshotsCsv(csvText);
  }

  importChannelSnapshotsFile(buffer: Uint8Array, fileName: string): Promise<SnapshotImportResult> {
    return this.analytics.importSnapshotsFile(buffer, fileName);
  }

  async syncOfficialChannel(
    channelAccountId: string,
  ): Promise<{ account: ChannelAccount; snapshot: ChannelSnapshot }> {
    const account = this.analytics.getChannelAccount(channelAccountId);
    if (
      account.authMode === 'oauth' &&
      (account.platform === 'youtube' || account.platform === 'x' || account.platform === 'douyin')
    ) {
      const connected = await this.channelOauth.syncProfile(account.platform, channelAccountId);
      const token = await this.channelOauth.getToken(channelAccountId);
      if (token !== null && typeof token.expires === 'number') {
        this.analytics.markOAuthExpiry(
          connected.channelAccountId,
          new Date(token.expires).toISOString(),
        );
      }
      const latest = this.analytics.listSnapshots(connected.channelAccountId, 1)[0];
      if (latest === undefined) {
        throw new MediaDeskError('ERR_DB', 'OAuth 同步后未生成快照。');
      }
      return {
        account: this.analytics.getChannelAccount(connected.channelAccountId),
        snapshot: latest,
      };
    }
    return this.analytics.syncOfficialChannel(channelAccountId);
  }

  async connectChannelOAuth(input: ChannelOAuthConfig & { accountId?: string | null }): Promise<{
    account: ChannelAccount;
    profile: ChannelOAuthProfile;
    expiresAt: string;
  }> {
    const result = await this.channelOauth.connect({
      platform: input.platform,
      clientId: input.clientId,
      ...(input.clientSecret === undefined ? {} : { clientSecret: input.clientSecret }),
      ...(input.redirectPort === undefined ? {} : { redirectPort: input.redirectPort }),
    });
    this.analytics.markOAuthExpiry(result.channelAccountId, result.tokens.expiresAt);
    if (input.accountId !== undefined && input.accountId !== null) {
      this.analytics.setChannelAccountLink(result.channelAccountId, input.accountId);
    }
    return {
      account: this.analytics.getChannelAccount(result.channelAccountId),
      profile: result.profile,
      expiresAt: result.tokens.expiresAt,
    };
  }

  async inspectChannelProfile(input: {
    platform: string;
    platformUid?: string | null;
    profileUrl?: string | null;
  }): Promise<{
    platform: string;
    platformUid: string;
    handleName: string;
    avatarUrl: string | null;
    followers: number | null;
    totalReads: number | null;
    totalPlays: number | null;
    totalLikes: number | null;
  }> {
    if (input.platform === 'bilibili') {
      return this.analytics.inspectChannelProfile(input);
    }
    if (input.platform !== 'douyin' && input.platform !== 'xiaohongshu') {
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        '该平台暂不支持主页自动读取，请手动填写账号信息。',
      );
    }
    const raw = input.profileUrl?.trim() || input.platformUid?.trim() || '';
    if (raw.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '请先粘贴主页链接。');
    }
    const profile = await this.resolver.resolveCreator(raw);
    return {
      platform: input.platform,
      platformUid: profile.uid ?? '',
      handleName: profile.name,
      avatarUrl: profile.avatarUrl,
      followers: profile.metrics.followers,
      totalReads: null,
      totalPlays: null,
      totalLikes: profile.metrics.totalLikes,
    };
  }

  async diagnoseChannel(
    channelAccountId: string,
  ): Promise<{ diagnosis: ChannelDiagnosis; account: ChannelAccount }> {
    return this.analytics.diagnoseChannel(channelAccountId);
  }

  getSetting<T>(key: string, fallback: T): T {
    return this.settings.get(key, fallback);
  }

  setSetting(key: string, value: unknown): void {
    this.settings.set(key, value);
  }

  close(): void {
    this.hotspot.stopScheduler();
    this.maitian.stopScheduler();
    this.db.close();
  }
}

export function createEngine(options: CreateEngineOptions): MediaDeskEngine {
  return new MediaDeskEngine(options);
}

export { join as joinPath };
