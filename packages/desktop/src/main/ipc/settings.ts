import { dialog, shell } from 'electron';
import {
  MediaDeskError,
  type CustomProviderConfig,
  type ModelsConfig,
  type ModelSelection,
} from '@mediadesk/engine';
import { IPC, type AppInfoDto } from '../../shared/types.js';
import type { IpcContext } from './context.js';
import {
  asRecord,
  handle,
  readOptionalString,
  readString,
  readStringArray,
  readStringField,
} from './util.js';
import { persistWorkspaceRoot } from '../workspace-root.js';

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
}
