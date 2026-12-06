import { safeStorage } from 'electron';
import {
  CONNECTOR_ACCOUNT_NOT_FOUND,
  ConnectorStore,
  SafeStorageSecretStore,
  connectorError,
  createElectronSafeStorageBackend,
} from '@mediadesk/connectors';
import type { ConnectorAccountDto, ConnectorVerifyResultDto } from '../shared/ipc.js';

export interface ConnectorDataOptions {
  appDir: string;
  now?: () => Date;
  /** 测试注入：替换 safeStorage 后端（CI 用 fake backend）。 */
  secretStoreFactory?: () => SafeStorageSecretStore;
}

function toDto(account: Awaited<ReturnType<ConnectorStore['list']>>[number]): ConnectorAccountDto {
  return {
    platformAccountId: account.platform_account_id,
    platform: account.platform,
    displayName: account.display_name,
    authKind: account.auth_kind,
    credentialRef: account.credential_ref ?? null,
    externalId: account.external_id ?? null,
    status: account.status,
    capabilities: account.capabilities as unknown as ConnectorAccountDto['capabilities'],
    accountId: account.account_id ?? null,
    createdAt: account.created_at,
    updatedAt: account.updated_at,
  };
}

/**
 * 桌面连接器数据层：凭据走 SafeStorageSecretStore（密文 ~/.mediadesk/secrets.json）。
 * 非 Electron/不可用环境直接返回 MD_CONNECTOR_SECRET_STORE_UNAVAILABLE，绝不回退明文。
 */
export class ConnectorData {
  private readonly appDir: string;
  private readonly now: () => Date;
  private readonly secretStoreFactory: () => SafeStorageSecretStore;
  private store: ConnectorStore | undefined;

  constructor(options: ConnectorDataOptions) {
    this.appDir = options.appDir;
    this.now = options.now ?? (() => new Date());
    this.secretStoreFactory =
      options.secretStoreFactory ??
      (() =>
        new SafeStorageSecretStore({
          appDir: this.appDir,
          backend: createElectronSafeStorageBackend(safeStorage),
          ...(options.now === undefined ? {} : { now: options.now }),
        }));
  }

  private connector(): ConnectorStore {
    if (this.store === undefined) {
      this.store = new ConnectorStore({
        appDir: this.appDir,
        ...(this.now === undefined ? {} : { now: this.now }),
        secrets: this.secretStoreFactory(),
      });
    }
    return this.store;
  }

  async list(accountId?: string): Promise<ConnectorAccountDto[]> {
    const accounts = await this.connector().list(accountId);
    return accounts.map(toDto);
  }

  async connect(input: {
    platform: string;
    displayName: string;
    authKind: string;
    accountId?: string | undefined;
    externalId?: string | undefined;
    fields?: Record<string, string> | undefined;
    envKeys?: string[] | undefined;
  }): Promise<ConnectorAccountDto> {
    const { account } = await this.connector().create({
      platform: input.platform,
      displayName: input.displayName,
      authKind: input.authKind as never,
      ...(input.accountId === undefined ? {} : { accountId: input.accountId }),
      ...(input.externalId === undefined ? {} : { externalId: input.externalId }),
      ...(input.fields === undefined && input.envKeys === undefined
        ? {}
        : {
            credential: {
              ...(input.fields === undefined ? {} : { fields: input.fields }),
              ...(input.envKeys === undefined ? {} : { envKeys: input.envKeys }),
            },
          }),
    });
    return toDto(account);
  }

  async verify(platformAccountId: string, accountId?: string): Promise<ConnectorVerifyResultDto> {
    const account = await this.connector().verify(platformAccountId);
    if (accountId !== undefined && account.account_id !== accountId) {
      // 跨账号隔离：不属于该本地账号即视为不存在（不泄露存在性）。
      throw connectorError(CONNECTOR_ACCOUNT_NOT_FOUND, '平台账号不属于该本地账号', {
        details: { platform_account_id: platformAccountId },
      });
    }
    return { account: toDto(account) };
  }

  async disconnect(platformAccountId: string): Promise<ConnectorAccountDto> {
    return toDto(await this.connector().disconnect(platformAccountId));
  }
}

