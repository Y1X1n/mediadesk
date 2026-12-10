import {
  createProvider,
  envApiKeyAuth,
  type Api,
  type AssistantMessage,
  type AuthInteraction,
  type CredentialStore,
  type ImageApi,
  type ImageModel,
  type Model,
  type MutableModels,
} from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import type { Provider } from '@earendil-works/pi-ai';
import { MediaDeskError, NoProviderConfiguredError, nowIso } from '../infra/errors.js';
import { maskKey } from '../infra/logger.js';

export interface ModelSelection {
  provider: string;
  id: string;
}

export interface ModelsConfig {
  chat: ModelSelection | null;
  utility: ModelSelection | null;
  image: ModelSelection | null;
}

export const DEFAULT_MODELS_CONFIG: ModelsConfig = {
  chat: null,
  utility: null,
  image: null,
};

export interface CustomProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  modelIds: string[];
}

export interface ProviderCard {
  id: string;
  name: string;
  kind: 'builtin' | 'custom';
  configured: boolean;
  authType: 'api_key' | 'oauth' | 'none';
  supportsOAuth: boolean;
  maskedKey: string;
  baseUrl?: string;
  models: string[];
  imageModels: string[];
}

export interface ProviderTestResult {
  ok: true;
  latencyMs: number;
  model: string;
  sample: string;
}

export interface ModelCatalog {
  providers: ProviderCard[];
  defaults: ModelsConfig;
  customProviders: CustomProviderConfig[];
}

const BUILTIN_PROVIDERS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'deepseek', name: 'DeepSeek' },
  { id: 'google', name: 'Google Gemini' },
  { id: 'openrouter', name: 'OpenRouter' },
  { id: 'openai', name: 'OpenAI' },
  { id: 'anthropic', name: 'Anthropic' },
  { id: 'openai-codex', name: 'OpenAI Codex' },
  { id: 'github-copilot', name: 'GitHub Copilot' },
];

const EMPTY_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function customModel(config: CustomProviderConfig, modelId: string): Model<'openai-completions'> {
  return {
    id: modelId,
    name: modelId,
    api: 'openai-completions',
    provider: config.id,
    baseUrl: config.baseUrl,
    reasoning: false,
    input: ['text'],
    cost: EMPTY_COST,
    contextWindow: 128_000,
    maxTokens: 8_192,
  };
}

function extractText(message: AssistantMessage): string {
  const parts: string[] = [];
  for (const block of message.content) {
    if (block.type === 'text') {
      parts.push(block.text);
    }
  }
  return parts.join('').trim();
}

export function generateCustomProviderId(): string {
  return `custom-${nowIso()
    .replace(/[-:.TZ]/g, '')
    .slice(0, 14)}`;
}

export class ModelRegistry {
  readonly models: MutableModels;
  private config: ModelsConfig = DEFAULT_MODELS_CONFIG;
  private customProviders: CustomProviderConfig[] = [];

  constructor(private readonly credentials: CredentialStore) {
    this.models = builtinModels({ credentials });
  }

  setConfig(config: ModelsConfig): void {
    this.config = {
      chat: config.chat,
      utility: config.utility,
      image: config.image,
    };
  }

  getConfig(): ModelsConfig {
    return { ...this.config };
  }

  setCustomProviders(configs: CustomProviderConfig[]): void {
    for (const previous of this.customProviders) {
      this.models.deleteProvider(previous.id);
    }
    this.customProviders = configs.map((config) => ({ ...config }));
    for (const config of this.customProviders) {
      const provider: Provider = createProvider({
        id: config.id,
        name: config.name,
        baseUrl: config.baseUrl,
        auth: { apiKey: envApiKeyAuth(`${config.name} API Key`, []) },
        models: config.modelIds.map((modelId) => customModel(config, modelId)),
        api: openAICompletionsApi(),
      });
      this.models.setProvider(provider);
    }
  }

  getCustomProviders(): CustomProviderConfig[] {
    return this.customProviders.map((config) => ({ ...config }));
  }

  resolveModel(kind: keyof ModelsConfig): Model<Api> | null {
    const selection = this.config[kind] ?? (kind === 'utility' ? this.config.chat : null);
    if (selection === null) {
      return null;
    }
    const model = this.models.getModel(selection.provider, selection.id);
    return model ?? null;
  }

  async resolveWithFallback(kind: keyof ModelsConfig): Promise<Model<Api>> {
    const direct = this.resolveModel(kind);
    if (direct !== null) {
      return direct;
    }
    const available = await this.models.getAvailable();
    const first = available[0];
    if (first === undefined) {
      throw new NoProviderConfiguredError();
    }
    return first;
  }

  async resolveImageModel(): Promise<ImageModel<ImageApi>> {
    const selection = this.config.image;
    if (selection !== null) {
      const model = this.models.getModelOfType('image', selection.provider, selection.id);
      if (model !== undefined) {
        return model;
      }
    }
    const available = await this.models.getAvailableOfType('image');
    const first = available[0];
    if (first === undefined) {
      throw new NoProviderConfiguredError('尚未配置封面与配图模型，请先在设置页配置生图模型。');
    }
    return first;
  }

  async buildCatalog(): Promise<ModelCatalog> {
    const providers: ProviderCard[] = [];
    for (const builtin of BUILTIN_PROVIDERS) {
      providers.push(await this.buildBuiltinCard(builtin.id, builtin.name));
    }
    for (const custom of this.customProviders) {
      const configured = await this.isConfigured(custom.id);
      providers.push({
        id: custom.id,
        name: custom.name,
        kind: 'custom',
        configured,
        authType: configured ? 'api_key' : 'none',
        supportsOAuth: false,
        maskedKey: await this.maskedKeyOf(custom.id),
        baseUrl: custom.baseUrl,
        models: [...custom.modelIds],
        imageModels: [],
      });
    }
    return {
      providers,
      defaults: this.getConfig(),
      customProviders: this.getCustomProviders(),
    };
  }

  private async buildBuiltinCard(id: string, name: string): Promise<ProviderCard> {
    const chatModels = this.models.getModels(id).map((model) => model.id);
    const imageModels = this.models.getModelsOfType('image', id).map((model) => model.id);
    const provider = this.models.getProvider(id);
    const auth = await this.models.checkAuth(id);
    return {
      id,
      name,
      kind: 'builtin',
      configured: auth !== undefined,
      authType: auth?.type ?? 'none',
      supportsOAuth: provider?.auth.oauth !== undefined,
      maskedKey: await this.maskedKeyOf(id),
      models: chatModels,
      imageModels,
    };
  }

  private async isConfigured(providerId: string): Promise<boolean> {
    const check = await this.models.checkAuth(providerId);
    return check !== undefined;
  }

  private async maskedKeyOf(providerId: string): Promise<string> {
    const credential = await this.credentials.read(providerId);
    if (credential === undefined || credential.type !== 'api_key' || credential.key === undefined) {
      return '';
    }
    return maskKey(credential.key);
  }

  async saveProviderKey(providerId: string, key: string): Promise<string> {
    const trimmed = key.trim();
    if (trimmed.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'API Key 不能为空。');
    }
    await this.credentials.modify(providerId, async () => ({
      type: 'api_key',
      key: trimmed,
    }));
    return maskKey(trimmed);
  }

  async deleteProviderKey(providerId: string): Promise<void> {
    await this.credentials.delete(providerId);
  }

  async startProviderOAuth(
    providerId: string,
    interaction: AuthInteraction,
  ): Promise<{ authType: 'oauth' }> {
    const provider = this.models.getProvider(providerId);
    if (provider === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `未知厂商：${providerId}`);
    }
    if (provider.auth.oauth === undefined) {
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        `厂商「${provider.name}」不支持 OAuth 订阅登录。`,
      );
    }
    const credential = await this.models.login(providerId, 'oauth', interaction);
    if (credential.type !== 'oauth') {
      throw new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 登录未返回 OAuth 凭据。');
    }
    return { authType: 'oauth' };
  }

  async logoutProvider(providerId: string): Promise<void> {
    await this.models.logout(providerId);
  }

  async getProviderKey(providerId: string): Promise<string | undefined> {
    const credential = await this.credentials.read(providerId);
    if (credential === undefined || credential.type !== 'api_key') {
      return undefined;
    }
    return credential.key;
  }

  async testConnection(input: {
    provider?: string;
    modelId?: string;
  }): Promise<ProviderTestResult> {
    const model = await this.resolveForTest(input);
    const started = Date.now();
    let message: AssistantMessage;
    try {
      message = await this.models.completeSimple(
        model,
        {
          messages: [
            {
              role: 'user',
              content: '只回复两个字：可用',
              timestamp: Date.now(),
            },
          ],
        },
        { maxTokens: 24, signal: AbortSignal.timeout(30_000) },
      );
    } catch (error) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `连接失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        message.errorMessage ?? '模型调用失败，请检查密钥与网络。',
      );
    }
    return {
      ok: true,
      latencyMs: Date.now() - started,
      model: `${model.provider}/${model.id}`,
      sample: extractText(message).slice(0, 80),
    };
  }

  private async resolveForTest(input: {
    provider?: string;
    modelId?: string;
  }): Promise<Model<Api>> {
    const provider = input.provider;
    const modelId = input.modelId;
    if (provider !== undefined) {
      if (modelId !== undefined) {
        const model = this.models.getModel(provider, modelId);
        if (model === undefined) {
          throw new MediaDeskError('ERR_NOT_FOUND', `模型不存在：${provider}/${modelId}`);
        }
        const check = await this.models.checkAuth(provider);
        if (check === undefined) {
          throw new NoProviderConfiguredError(`厂商「${provider}」尚未配置 API Key。`);
        }
        return model;
      }
      const first = this.models.getModels(provider)[0];
      if (first === undefined) {
        throw new MediaDeskError('ERR_NOT_FOUND', `厂商「${provider}」没有可用模型。`);
      }
      const check = await this.models.checkAuth(provider);
      if (check === undefined) {
        throw new NoProviderConfiguredError(`厂商「${provider}」尚未配置 API Key。`);
      }
      return first;
    }
    return this.resolveWithFallback('chat');
  }
}

export function createModelRegistry(
  credentials: CredentialStore,
  config: ModelsConfig,
  customProviders: CustomProviderConfig[],
): ModelRegistry {
  const registry = new ModelRegistry(credentials);
  registry.setCustomProviders(customProviders);
  registry.setConfig(config);
  return registry;
}
