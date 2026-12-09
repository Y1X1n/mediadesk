import { clipboard, dialog, shell } from 'electron';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AuthEvent, AuthInteraction, AuthPrompt } from '@earendil-works/pi-ai';
import {
  MediaDeskError,
  type CustomProviderConfig,
  type ModelsConfig,
  type ModelSelection,
} from '@mediadesk/engine';
import { IPC, type AppInfoDto, type ProviderOAuthEventDto } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import {
  asRecord,
  handle,
  readOptionalNullableString,
  readOptionalNumber,
  readOptionalString,
  readString,
  readStringArray,
  readStringField,
} from './util.js';
import { persistWorkspaceRoot } from '../workspace-root.js';

const pendingOAuthPrompts = new Map<string, (value: string) => void>();

function oauthEventOf(requestId: string, event: AuthEvent): ProviderOAuthEventDto {
  return {
    requestId,
    event: {
      type: event.type,
      ...(event.type === 'auth_url'
        ? { url: event.url, instructions: event.instructions ?? '' }
        : event.type === 'device_code'
          ? {
              userCode: event.userCode,
              verificationUri: event.verificationUri,
              message: `请在浏览器输入设备码 ${event.userCode}`,
            }
          : event.type === 'info'
            ? { message: event.message }
            : { message: event.message }),
    },
  };
}

function promptEventOf(
  requestId: string,
  promptId: string,
  prompt: AuthPrompt,
): ProviderOAuthEventDto {
  const placeholder =
    'placeholder' in prompt && typeof prompt.placeholder === 'string'
      ? prompt.placeholder
      : undefined;
  return {
    requestId,
    event: {
      type: 'prompt',
      promptId,
      promptType: prompt.type,
      promptMessage: prompt.message,
      ...(placeholder === undefined ? {} : { placeholder }),
      ...(prompt.type === 'select'
        ? { options: prompt.options.map((option) => ({ ...option })) }
        : {}),
    },
  };
}

function parseSelection(raw: unknown, _field: string): ModelSelection | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const record = asRecord(raw);
  return { provider: readString(record, 'provider'), id: readString(record, 'id') };
}

function parseModelsConfig(raw: unknown): ModelsConfig {
  const record = asRecord(raw);
  return {
    chat: parseSelection(record['chat'], 'chat'),
    utility: parseSelection(record['utility'], 'utility'),
    image: parseSelection(record['image'], 'image'),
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

function appInfo(ctx: IpcContext): AppInfoDto {
  return {
    engine: ctx.getEngine().describe(),
    encryption: ctx.secretStore.status(),
  };
}

export function registerSettingsIpc(ctx: IpcContext): void {
  handle(IPC.settingsInfo, async () => appInfo(ctx));

  handle(IPC.settingsCatalog, async () => ctx.getEngine().settingsSnapshot());

  handle(IPC.settingsSaveDefaults, async (payload) =>
    ctx.getEngine().saveDefaultModels(parseModelsConfig(payload)),
  );

  handle(IPC.settingsSaveCustomProviders, async (payload) =>
    ctx.getEngine().saveCustomProviders(parseCustomProviders(payload)),
  );

  handle(IPC.settingsSaveKey, async (payload) => {
    const record = asRecord(payload);
    const providerId = readString(record, 'providerId');
    const key = readString(record, 'key');
    const catalog = await ctx.getEngine().settingsSnapshot();
    if (!catalog.providers.some((provider) => provider.id === providerId)) {
      throw new MediaDeskError('ERR_NOT_FOUND', `未知厂商：${providerId}`);
    }
    return ctx.getEngine().saveProviderKey(providerId, key);
  });

  handle(IPC.settingsDeleteKey, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().deleteProviderKey(readString(record, 'providerId'));
  });

  handle(IPC.settingsTestProvider, async (payload) => {
    if (payload === undefined || payload === null) {
      return ctx.getEngine().testProvider({});
    }
    const record = asRecord(payload);
    const provider = readOptionalString(record, 'provider');
    const modelId = readOptionalString(record, 'modelId');
    return ctx.getEngine().testProvider({
      ...(provider === undefined ? {} : { provider }),
      ...(modelId === undefined ? {} : { modelId }),
    });
  });

  handle(IPC.settingsStartProviderOAuth, async (payload) => {
    const record = asRecord(payload);
    const providerId = readString(record, 'providerId');
    const requestId = randomUUID();
    const win = ctx.getWindow();
    const interaction: AuthInteraction = {
      prompt: (prompt) =>
        new Promise<string>((resolve, reject) => {
          const promptId = randomUUID();
          pendingOAuthPrompts.set(promptId, resolve);
          const abort = (): void => {
            pendingOAuthPrompts.delete(promptId);
            reject(new MediaDeskError('ERR_PROVIDER_AUTH', 'OAuth 登录已取消。'));
          };
          prompt.signal?.addEventListener('abort', abort, { once: true });
          win?.webContents.send(
            IPC.settingsProviderOAuthEvent,
            promptEventOf(requestId, promptId, prompt),
          );
        }),
      notify: (event) => {
        if (event.type === 'auth_url') {
          void shell.openExternal(event.url);
        }
        if (event.type === 'device_code') {
          void shell.openExternal(event.verificationUri);
        }
        win?.webContents.send(IPC.settingsProviderOAuthEvent, oauthEventOf(requestId, event));
      },
    };
    return ctx.getEngine().startProviderOAuth(providerId, interaction);
  });

  handle(IPC.settingsProviderOAuthInput, async (payload) => {
    const record = asRecord(payload);
    const promptId = readString(record, 'promptId');
    const value = readString(record, 'value');
    const resolve = pendingOAuthPrompts.get(promptId);
    if (resolve === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', 'OAuth 输入请求已结束或不存在。');
    }
    pendingOAuthPrompts.delete(promptId);
    resolve(value);
    return { accepted: true };
  });

  handle(IPC.settingsLogoutProvider, async (payload) => {
    const record = asRecord(payload);
    await ctx.getEngine().logoutProvider(readString(record, 'providerId'));
    return { loggedOut: true };
  });

  handle(IPC.settingsPickWorkspace, async () => {
    const win = ctx.getWindow();
    const result =
      win === undefined
        ? await dialog.showOpenDialog({
            title: '选择 MediaDesk 工作区目录',
            properties: ['openDirectory', 'createDirectory'],
          })
        : await dialog.showOpenDialog(win, {
            title: '选择 MediaDesk 工作区目录',
            properties: ['openDirectory', 'createDirectory'],
          });
    if (result.canceled || result.filePaths.length === 0) {
      return appInfo(ctx);
    }
    const picked = result.filePaths[0];
    if (picked === undefined) {
      return appInfo(ctx);
    }
    await persistWorkspaceRoot(ctx.userDataDir, picked);
    await ctx.switchWorkspace(picked);
    return appInfo(ctx);
  });

  handle(IPC.settingsOpenWorkspace, async () => {
    const root = ctx.getEngine().workspace.root;
    const error = await shell.openPath(root);
    return { opened: error === '' };
  });

  handle(IPC.settingsDeepseekTools, async () => ctx.getEngine().deepseekToolsInfo());

  handle(IPC.settingsAsrTools, async () => ctx.getEngine().asrInfo());

  handle(IPC.settingsSaveAsrTools, async (payload) => {
    const record = asRecord(payload);
    const mode = readString(record, 'mode');
    if (mode !== 'deepseek' && mode !== 'whisper') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知语音转写模式：${mode}`);
    }
    return ctx.getEngine().saveAsrSettings({
      mode,
      baseUrl: readString(record, 'baseUrl'),
      model: readString(record, 'model'),
    });
  });

  handle(IPC.settingsSaveAsrKey, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().saveAsrKey(readString(record, 'key'));
  });

  handle(IPC.settingsResolverInfo, async () => ctx.getEngine().resolverInfo());

  handle(IPC.settingsSaveResolver, async (payload) => {
    const record = asRecord(payload);
    const provider = readString(record, 'provider');
    if (provider !== 'off' && provider !== 'tikhub' && provider !== 'custom') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知解析服务模式：${provider}`);
    }
    return ctx.getEngine().saveResolverConfig({
      provider,
      baseUrl: readString(record, 'baseUrl'),
      itemEndpointUrl: readOptionalString(record, 'itemEndpointUrl') ?? '',
      creatorEndpointUrl: readOptionalString(record, 'creatorEndpointUrl') ?? '',
    });
  });

  handle(IPC.settingsSaveResolverToken, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().saveResolverToken(readString(record, 'token'));
  });

  handle(IPC.settingsTestParser, async () => ctx.getEngine().testParserConfig());

  handle(IPC.settingsYoutubeInfo, async () => ctx.getEngine().youtubeInfo());

  handle(IPC.settingsSaveYoutubeKey, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().saveYoutubeKey(readString(record, 'key'));
  });

  handle(IPC.settingsTestYoutube, async () => ctx.getEngine().testYoutubeKey());

  handle(IPC.settingsSaveYtdlp, async (payload) => {
    const record = asRecord(payload);
    const path = readOptionalNullableString(record, 'path');
    if (path !== undefined && path !== null) {
      if (!existsSync(path)) {
        throw new MediaDeskError('ERR_INVALID_ARGUMENT', `yt-dlp 路径不存在：${path}`);
      }
    }
    ctx.getEngine().saveYtdlpPath(path === undefined ? null : path);
    return {
      tools: await ctx.getEngine().mediaToolsInfo(),
      asr: await ctx.getEngine().asrInfo(),
    };
  });

  handle(IPC.settingsSaveDeepseekTools, async (payload) => {
    const record = asRecord(payload);
    const enabled = record['enabled'];
    if (typeof enabled !== 'boolean') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '参数「enabled」必须是布尔值。');
    }
    return ctx.getEngine().saveDeepseekTools({
      enabled,
      baseUrl: readString(record, 'baseUrl'),
    });
  });

  handle(IPC.settingsMcpInfo, async () => ctx.getEngine().mcpInfo());

  handle(IPC.settingsSaveMcp, async (payload) => {
    const record = asRecord(payload);
    return ctx.getEngine().saveMcpConfig({
      enabled: record['enabled'] === true,
      port: readOptionalNumber(record, 'port') ?? 18765,
    });
  });

  handle(IPC.settingsRotateMcpToken, async () => ctx.getEngine().rotateMcpToken());

  handle(IPC.settingsCopyMcpConfig, async () => {
    const config = await ctx.getEngine().mcpClientConfig();
    clipboard.writeText(config);
    return { copied: true };
  });
}
