import { existsSync } from 'node:fs';
import { MediaDeskError } from '../../infra/errors.js';
import type { CustomProviderConfig, ModelsConfig, ModelSelection } from '../../pi/models.js';
import type { AppContext } from '../context.js';
import { DEFAULT_RESEARCH_CONFIG, type SearchBackend } from '../../research/web-search.js';
import {
  asRecord,
  readBoolean,
  readOptionalNullableString,
  readOptionalNumber,
  readOptionalString,
  readString,
  readStringArray,
  readStringField,
} from './util.js';

export type LegacyHandler = (payload: unknown) => Promise<unknown>;

function parseSelection(raw: unknown): ModelSelection | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const record = asRecord(raw);
  return { provider: readString(record, 'provider'), id: readString(record, 'id') };
}

function parseModelsConfig(raw: unknown): ModelsConfig {
  const record = asRecord(raw);
  return {
    chat: parseSelection(record['chat']),
    utility: parseSelection(record['utility']),
    image: parseSelection(record['image']),
  };
}

function parseCustomProviders(raw: unknown): CustomProviderConfig[] {
  if (!Array.isArray(raw)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '自定义厂商列表必须是数组。');
  }
  return raw.map((item) => {
    const record = asRecord(item);
    const modelIds = readStringArray(record, 'modelIds');
    if (modelIds === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '自定义厂商必须提供 modelIds。');
    }
    return {
      id: readStringField(record, 'id') ?? '',
      name: readString(record, 'name'),
      baseUrl: readString(record, 'baseUrl'),
      modelIds,
    };
  });
}

export function appInfo(ctx: AppContext): Record<string, unknown> {
  return {
    engine: ctx.engine.describe(),
    encryption: {
      available: true,
      warning: null,
      vaultPath: ctx.vault.vaultPath,
    },
    browser: {
      port: ctx.cdp.port,
      profileDir: ctx.cdp.profileDir,
      candidates: ctx.cdp.candidateList(),
    },
  };
}

export function createSettingsHandlers(ctx: AppContext): Map<string, LegacyHandler> {
  const handlers = new Map<string, LegacyHandler>();

  handlers.set('settings.info', async () => appInfo(ctx));
  handlers.set('settings.catalog', async () => ctx.engine.settingsSnapshot());
  handlers.set('settings.saveDefaults', async (payload) =>
    ctx.engine.saveDefaultModels(parseModelsConfig(payload)),
  );
  handlers.set('settings.saveCustomProviders', async (payload) =>
    ctx.engine.saveCustomProviders(parseCustomProviders(payload)),
  );
  handlers.set('settings.saveKey', async (payload) => {
    const record = asRecord(payload);
    const providerId = readString(record, 'providerId');
    const key = readString(record, 'key');
    const catalog = await ctx.engine.settingsSnapshot();
    if (!catalog.providers.some((provider) => provider.id === providerId)) {
      throw new MediaDeskError('ERR_NOT_FOUND', `未知厂商：${providerId}`);
    }
    return ctx.engine.saveProviderKey(providerId, key);
  });
  handlers.set('settings.deleteKey', async (payload) =>
    ctx.engine.deleteProviderKey(readString(asRecord(payload), 'providerId')),
  );
  handlers.set('settings.testProvider', async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.engine.testProvider({});
    }
    const record = asRecord(payload);
    const provider = readOptionalString(record, 'provider');
    const modelId = readOptionalString(record, 'modelId');
    return ctx.engine.testProvider({
      ...(provider === undefined ? {} : { provider }),
      ...(modelId === undefined ? {} : { modelId }),
    });
  });
  handlers.set('settings.logoutProvider', async (payload) => {
    await ctx.engine.logoutProvider(readString(asRecord(payload), 'providerId'));
    return { loggedOut: true };
  });
  handlers.set('settings.deepseekTools', async () => ctx.engine.deepseekToolsInfo());
  handlers.set('settings.saveDeepseekTools', async (payload) => {
    const record = asRecord(payload);
    const enabled = readBoolean(record, 'enabled');
    if (enabled === undefined) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '参数「enabled」必须是布尔值。');
    }
    return ctx.engine.saveDeepseekTools({ enabled, baseUrl: readString(record, 'baseUrl') });
  });
  handlers.set('settings.asrTools', async () => ctx.engine.asrInfo());
  handlers.set('settings.saveAsrTools', async (payload) => {
    const record = asRecord(payload);
    const mode = readString(record, 'mode');
    if (mode !== 'deepseek' && mode !== 'whisper') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知语音转写模式：${mode}`);
    }
    return ctx.engine.saveAsrSettings({
      mode,
      baseUrl: readString(record, 'baseUrl'),
      model: readString(record, 'model'),
    });
  });
  handlers.set('settings.saveAsrKey', async (payload) =>
    ctx.engine.saveAsrKey(readString(asRecord(payload), 'key')),
  );
  handlers.set('settings.resolverInfo', async () => ctx.engine.resolverInfo());
  handlers.set('settings.saveResolver', async (payload) => {
    const record = asRecord(payload);
    const provider = readString(record, 'provider');
    if (provider !== 'off' && provider !== 'tikhub' && provider !== 'custom') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知解析服务模式：${provider}`);
    }
    return ctx.engine.saveResolverConfig({
      provider,
      baseUrl: readString(record, 'baseUrl'),
      itemEndpointUrl: readOptionalString(record, 'itemEndpointUrl') ?? '',
      creatorEndpointUrl: readOptionalString(record, 'creatorEndpointUrl') ?? '',
    });
  });
  handlers.set('settings.saveResolverToken', async (payload) =>
    ctx.engine.saveResolverToken(readString(asRecord(payload), 'token')),
  );
  handlers.set('settings.testParser', async () => ctx.engine.testParserConfig());
  handlers.set('settings.youtubeInfo', async () => ctx.engine.youtubeInfo());
  handlers.set('settings.saveYoutubeKey', async (payload) =>
    ctx.engine.saveYoutubeKey(readString(asRecord(payload), 'key')),
  );
  handlers.set('settings.testYoutube', async () => ctx.engine.testYoutubeKey());
  handlers.set('settings.saveYtdlpPath', async (payload) => {
    const record = asRecord(payload);
    const path = readOptionalNullableString(record, 'path');
    if (path !== undefined && path !== null && !existsSync(path)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `yt-dlp 路径不存在：${path}`);
    }
    ctx.engine.saveYtdlpPath(path === undefined ? null : path);
    return { tools: await ctx.engine.mediaToolsInfo(), asr: await ctx.engine.asrInfo() };
  });
  handlers.set('settings.mcpInfo', async () => ctx.engine.mcpInfo());
  handlers.set('settings.saveMcp', async (payload) => {
    const record = asRecord(payload);
    return ctx.engine.saveMcpConfig({
      enabled: record['enabled'] === true,
      port: readOptionalNumber(record, 'port') ?? 18765,
    });
  });
  handlers.set('settings.rotateMcpToken', async () => ctx.engine.rotateMcpToken());
  handlers.set('settings.copyMcpConfig', async () => ({
    config: await ctx.engine.mcpClientConfig(),
  }));
  handlers.set('settings.saveJianyingRoot', async (payload) => {
    const root = readOptionalNullableString(asRecord(payload), 'path');
    ctx.engine.saveJianyingRoot(root ?? null);
    return { tools: await ctx.engine.mediaToolsInfo(), asr: await ctx.engine.asrInfo() };
  });
  handlers.set('settings.saveBrowserConfig', async (payload) => {
    const record = asRecord(payload);
    const settings = {
      browserPath: readOptionalNullableString(record, 'browserPath') ?? null,
      port: readOptionalNumber(record, 'port') ?? ctx.cdp.port,
      minIntervalMs: readOptionalNumber(record, 'minIntervalMs') ?? 2500,
    };
    if (!Number.isInteger(settings.port) || settings.port < 1024 || settings.port > 65535) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'CDP 端口必须是 1024-65535 的整数。');
    }
    if (settings.minIntervalMs < 1000) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '平台冷却间隔不得低于 1000ms。');
    }
    ctx.engine.setSetting('browser.config', settings);
    ctx.cdp.reconfigure(settings);
    return settings;
  });
  handlers.set('settings.browserConfig', async () => {
    const stored = ctx.engine.getSetting<Record<string, unknown>>('browser.config', {});
    return {
      browserPath:
        typeof stored['browserPath'] === 'string' ? stored['browserPath'] : ctx.cdp.browserPath,
      port: ctx.cdp.port,
      minIntervalMs: ctx.cdp.minIntervalMs,
    };
  });

  handlers.set('settings.researchInfo', async () => ctx.engine.research.config());
  handlers.set('settings.saveResearchConfig', async (payload) => {
    const record = asRecord(payload);
    const baseUrl = readOptionalString(record, 'searxngBaseUrl') ?? '';
    if (baseUrl.length > 0) {
      let parsed: URL;
      try {
        parsed = new URL(baseUrl);
      } catch {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', `SearXNG baseUrl 无效：${baseUrl}`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', 'SearXNG 仅支持 http/https。');
      }
    }
    const rawOrder = readStringArray(record, 'order') ?? DEFAULT_RESEARCH_CONFIG.order;
    const order = rawOrder.filter(
      (item): item is SearchBackend =>
        item === 'searxng' || item === 'chromium' || item === 'deepseek',
    );
    if (order.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '搜索后端顺序不能为空。');
    }
    const engine = readOptionalString(record, 'chromiumEngine') ?? 'bing';
    if (engine !== 'bing' && engine !== 'duckduckgo' && engine !== 'sogou_wechat') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知 Chromium 搜索页：${engine}`);
    }
    const config = {
      searxngBaseUrl: baseUrl.replace(/\/+$/, ''),
      order,
      chromiumEngine: engine,
    };
    ctx.engine.setSetting('research.config', config);
    return config;
  });

  return handlers;
}
