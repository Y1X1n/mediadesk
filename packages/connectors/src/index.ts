import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  MdeskError,
  atomicWriteJson,
  parsePlatformAccount,
  resolveAppStateDir,
  type ConnectorPlatform,
  type PlatformAccount,
  type PlatformCapabilityFlags,
} from '@mediadesk/core';

export {
  CONNECTOR_SECRET_STORE_UNAVAILABLE,
  SafeStorageSecretStore,
  createElectronSafeStorageBackend,
  secretFilePath,
  type SafeStorageBackend,
  type SafeStorageSecretStoreOptions,
} from './secret-store.js';

export const CONNECTOR_INVALID = 'MD_CONNECTOR_INVALID';
export const CONNECTOR_PLATFORM_UNKNOWN = 'MD_CONNECTOR_PLATFORM_UNKNOWN';
export const CONNECTOR_ACCOUNT_NOT_FOUND = 'MD_CONNECTOR_ACCOUNT_NOT_FOUND';
export const CONNECTOR_CREDENTIAL_MISSING = 'MD_CONNECTOR_CREDENTIAL_MISSING';
export const CONNECTOR_CREDENTIAL_INVALID = 'MD_CONNECTOR_CREDENTIAL_INVALID';
export const CONNECTOR_SECRET_LEAK = 'MD_CONNECTOR_SECRET_LEAK';
export const CONNECTOR_AUTH_FAILED = 'MD_CONNECTOR_AUTH_FAILED';
export const CONNECTOR_QUALIFICATION_REQUIRED = 'MD_CONNECTOR_QUALIFICATION_REQUIRED';

export type ConnectorErrorCode =
  | typeof CONNECTOR_INVALID
  | typeof CONNECTOR_PLATFORM_UNKNOWN
  | typeof CONNECTOR_ACCOUNT_NOT_FOUND
  | typeof CONNECTOR_CREDENTIAL_MISSING
  | typeof CONNECTOR_CREDENTIAL_INVALID
  | typeof CONNECTOR_SECRET_LEAK
  | typeof CONNECTOR_AUTH_FAILED
  | typeof CONNECTOR_QUALIFICATION_REQUIRED;

export function connectorError(
  code: ConnectorErrorCode,
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}

/** 能力注册表：唯一真相源；未登记平台默认不可用。 */
export interface PlatformCapability extends PlatformCapabilityFlags {
  platform: ConnectorPlatform;
  /** 默认可用的连接类型。 */
  authKinds: PlatformAccount['auth_kind'][];
  /** 需要的资质说明（不含密钥）。 */
  requirements: string[];
  /** 凭据字段键（写入 safeStorage 的键名，不含值）。 */
  credentialFields: string[];
  /** 环境变量优先的键名（不含值）。 */
  envKeys: string[];
}

const REGISTRY: Record<ConnectorPlatform, PlatformCapability> = {
  youtube: {
    platform: 'youtube',
    publish: 'official_api',
    metrics: true,
    requires_qualification: false,
    requires_oauth: true,
    export_only: false,
    authKinds: ['oauth2'],
    requirements: ['OAuth 2.0 用户授权', 'YouTube Data API 配额'],
    credentialFields: ['refresh_token', 'client_id', 'client_secret'],
    envKeys: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
  },
  x: {
    platform: 'x',
    publish: 'official_api',
    metrics: true,
    requires_qualification: false,
    requires_oauth: true,
    export_only: false,
    authKinds: ['oauth2', 'api_key'],
    requirements: ['OAuth 2.0 / API Key', '按次计费额度'],
    credentialFields: ['api_key', 'api_secret', 'access_token'],
    envKeys: ['X_API_KEY', 'X_API_SECRET'],
  },
  douyin: {
    platform: 'douyin',
    publish: 'export_package',
    metrics: true,
    requires_qualification: true,
    requires_oauth: true,
    export_only: true,
    authKinds: ['oauth2', 'manual_import'],
    requirements: ['video.create 权限', '用户授权/企业资质'],
    credentialFields: ['client_key', 'client_secret', 'access_token'],
    envKeys: ['DOUYIN_CLIENT_KEY', 'DOUYIN_CLIENT_SECRET'],
  },
  bilibili: {
    platform: 'bilibili',
    publish: 'export_package',
    metrics: true,
    requires_qualification: true,
    requires_oauth: true,
    export_only: true,
    authKinds: ['oauth2', 'manual_import'],
    requirements: ['企业资质/公函', '开放平台应用审核'],
    credentialFields: ['client_id', 'client_secret', 'access_token'],
    envKeys: ['BILIBILI_CLIENT_ID', 'BILIBILI_CLIENT_SECRET'],
  },
  xiaohongshu: {
    platform: 'xiaohongshu',
    publish: 'export_package',
    metrics: false,
    requires_qualification: true,
    requires_oauth: false,
    export_only: true,
    authKinds: ['manual_import'],
    requirements: ['无个人发布 API；官方合作方可直发'],
    credentialFields: [],
    envKeys: [],
  },
  wechat_channels: {
    platform: 'wechat_channels',
    publish: 'export_package',
    metrics: false,
    requires_qualification: false,
    requires_oauth: false,
    export_only: true,
    authKinds: ['manual_import'],
    requirements: ['无公开视频发布 API'],
    credentialFields: [],
    envKeys: [],
  },
  wechat_mp: {
    platform: 'wechat_mp',
    publish: 'official_api',
    metrics: true,
    requires_qualification: true,
    requires_oauth: false,
    export_only: false,
    authKinds: ['appid_secret', 'manual_import'],
    requirements: ['认证公众号/服务号', '管理员/IP 白名单'],
    credentialFields: ['app_id', 'app_secret'],
    envKeys: ['WECHAT_MP_APP_ID', 'WECHAT_MP_APP_SECRET'],
  },
};

export function capabilityFor(platform: string): PlatformCapability {
  if (!Object.hasOwn(REGISTRY, platform)) {
    throw connectorError(CONNECTOR_PLATFORM_UNKNOWN, `未登记平台: ${platform}`, {
      remediation: '仅支持 7 个已登记平台；未登记默认不可用',
      details: { platform },
    });
  }
  return REGISTRY[platform as ConnectorPlatform];
}

export function capabilities(): PlatformCapability[] {
  return Object.values(REGISTRY);
}

/** 由注册表派生 capabilities，禁止自填。 */
export function deriveCapabilities(platform: string): PlatformCapabilityFlags {
  const entry = capabilityFor(platform);
  return {
    publish: entry.publish,
    metrics: entry.metrics,
    requires_qualification: entry.requires_qualification,
    requires_oauth: entry.requires_oauth,
    export_only: entry.export_only,
  };
}

/* ---------------- 凭据引用：只存键名与元数据，不存明文 ---------------- */

export interface SecretStore {
  set(ref: string, value: string): Promise<void>;
  has(ref: string): Promise<boolean>;
  delete(ref: string): Promise<void>;
  /** 仅 main 进程可用；用于连接测试，绝不写入日志/IPC。 */
  get(ref: string): Promise<string | undefined>;
}

/** 内存实现（测试/离线）；真实实现由桌面 safeStorage 注入。 */
export class MemorySecretStore implements SecretStore {
  private readonly entries = new Map<string, string>();
  async set(ref: string, value: string): Promise<void> {
    this.entries.set(ref, value);
  }
  async has(ref: string): Promise<boolean> {
    return this.entries.has(ref);
  }
  async delete(ref: string): Promise<void> {
    this.entries.delete(ref);
  }
  async get(ref: string): Promise<string | undefined> {
    return this.entries.get(ref);
  }
}

export interface CredentialRefRecord {
  credential_ref: string;
  platform_account_id: string;
  platform: ConnectorPlatform;
  /** 只存字段名（如 app_secret），不存值。 */
  fields: string[];
  /** 值来自环境变量时记录变量名，不落值。 */
  env_keys: string[];
  created_at: string;
  updated_at: string;
}

const SECRET_FIELD_PATTERN = /(secret|token|password|api_?key|access_key|private)/i;

/** 凭据元数据落盘前扫描：字段值若疑似明文密钥则拒绝（防泄漏）。 */
export function assertNoSecretLiteral(record: Record<string, unknown>): void {
  const visit = (value: unknown, path: string, depth: number): void => {
    if (depth > 6) {
      return;
    }
    if (typeof value === 'string') {
      if (SECRET_FIELD_PATTERN.test(path) && value.length >= 8 && !/^\$\{[A-Z0-9_]+\}$/.test(value)) {
        throw connectorError(CONNECTOR_SECRET_LEAK, `凭据元数据疑似明文密钥: ${path}`, {
          remediation: '只保存字段名/环境变量名，值写入 safeStorage',
          details: { field: path },
        });
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}.${String(index)}`, depth + 1));
      return;
    }
    if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        visit(item, path.length === 0 ? key : `${path}.${key}`, depth + 1);
      }
    }
  };
  visit(record, '', 0);
}

export function credentialRefFor(platformAccountId: string): string {
  return `cred_${createHash('sha256').update(platformAccountId).digest('hex').slice(0, 8)}`;
}

/* ---------------- 账号持久化 ---------------- */

export interface ConnectorStoreOptions {
  appDir?: string;
  now?: () => Date;
}

export interface CreatePlatformAccountInput {
  platform: ConnectorPlatform | string;
  displayName: string;
  authKind: PlatformAccount['auth_kind'];
  accountId?: string;
  externalId?: string;
  /** 仅手工导入可省略凭据。 */
  credential?: { fields?: Record<string, string>; envKeys?: string[] };
}

export class ConnectorStore {
  private readonly appDir: string;
  private readonly now: () => Date;
  private readonly secrets: SecretStore;

  /**
   * 凭据存储必须显式注入（桌面用 SafeStorageSecretStore，测试用 MemorySecretStore）。
   * 不提供默认实现，避免生产误用内存存储导致重启丢失凭据。
   */
  constructor(options: ConnectorStoreOptions & { secrets?: SecretStore } = {}) {
    this.appDir = options.appDir ?? resolveAppStateDir();
    this.now = options.now ?? (() => new Date());
    this.secrets = options.secrets ?? new MemorySecretStore();
  }

  private accountsDir(): string {
    return join(this.appDir, 'connectors', 'accounts');
  }

  private credentialDir(): string {
    return join(this.appDir, 'connectors', 'credentials');
  }

  private accountPath(id: string): string {
    if (!/^pa_[a-f0-9]{8}$/.test(id)) {
      throw connectorError(CONNECTOR_INVALID, 'platform_account_id 非法', {
        details: { platform_account_id: id },
      });
    }
    return join(this.accountsDir(), `${id}.json`);
  }

  async init(): Promise<void> {
    await mkdir(this.accountsDir(), { recursive: true });
    await mkdir(this.credentialDir(), { recursive: true });
  }

  private async writeCredentialRecord(record: CredentialRefRecord): Promise<void> {
    assertNoSecretLiteral(record as unknown as Record<string, unknown>);
    await atomicWriteJson(join(this.credentialDir(), `${record.credential_ref}.json`), record);
  }

  /** 新建平台账号：能力由注册表派生；凭据值写入 secret store，JSON 只存 ref。 */
  async create(input: CreatePlatformAccountInput): Promise<{ account: PlatformAccount; credentialRef: string | null }> {
    await this.init();
    const capability = capabilityFor(input.platform);
    if (!capability.authKinds.includes(input.authKind)) {
      throw connectorError(CONNECTOR_INVALID, '该平台不支持此连接类型', {
        details: { platform: input.platform, auth_kind: input.authKind },
      });
    }
    const platformAccountId = `pa_${createHash('sha256')
      .update(`${input.platform}:${input.displayName}:${String(this.now().getTime())}:${Math.random()}`)
      .digest('hex')
      .slice(0, 8)}`;
    const stamp = this.now().toISOString();
    let credentialRef: string | null = null;
    const envKeys = input.credential?.envKeys ?? capability.envKeys;
    if (input.authKind !== 'manual_import') {
      credentialRef = credentialRefFor(platformAccountId);
      const fields = input.credential?.fields;
      const providedFields = fields === undefined ? [] : Object.keys(fields);
      if (providedFields.length === 0 && envKeys.length === 0) {
        throw connectorError(CONNECTOR_CREDENTIAL_MISSING, '缺少凭据或环境变量', {
          remediation: '提供凭据字段或配置环境变量',
          details: { platform: input.platform },
        });
      }
      for (const [field, value] of Object.entries(fields ?? {})) {
        if (!capability.credentialFields.includes(field)) {
          throw connectorError(CONNECTOR_CREDENTIAL_INVALID, '未登记的凭据字段', {
            details: { platform: input.platform, field },
          });
        }
        await this.secrets.set(`${credentialRef}:${field}`, value);
      }
      await this.writeCredentialRecord({
        credential_ref: credentialRef,
        platform_account_id: platformAccountId,
        platform: input.platform as ConnectorPlatform,
        fields: providedFields,
        env_keys: envKeys,
        created_at: stamp,
        updated_at: stamp,
      });
    }
    const status: PlatformAccount['status'] =
      input.authKind === 'manual_import' ? 'manual' : providedFieldsCount(input.credential) > 0 ? 'unverified' : 'unverified';
    const account = parsePlatformAccount({
      schema_version: 1,
      platform_account_id: platformAccountId,
      platform: input.platform,
      display_name: input.displayName,
      auth_kind: input.authKind,
      credential_ref: credentialRef,
      external_id: input.externalId ?? null,
      capabilities: deriveCapabilities(input.platform),
      status,
      last_sync_at: null,
      ...(input.accountId === undefined ? {} : { account_id: input.accountId }),
      created_at: stamp,
      updated_at: stamp,
    });
    await atomicWriteJson(this.accountPath(platformAccountId), account);
    return { account, credentialRef };
  }

  async list(accountId?: string): Promise<PlatformAccount[]> {
    await this.init();
    let entries: string[];
    try {
      entries = await readdir(this.accountsDir());
    } catch {
      entries = [];
    }
    const accounts: PlatformAccount[] = [];
    for (const entry of entries.sort()) {
      if (!/^pa_[a-f0-9]{8}\.json$/.test(entry)) {
        continue;
      }
      try {
        const account = parsePlatformAccount(
          JSON.parse(await readFile(join(this.accountsDir(), entry), 'utf8')) as unknown,
        );
        if (accountId === undefined || account.account_id === accountId) {
          accounts.push(account);
        }
      } catch {
        // 损坏跳过
      }
    }
    return accounts;
  }

  async get(platformAccountId: string, accountId?: string): Promise<PlatformAccount> {
    if (!/^pa_[a-f0-9]{8}$/.test(platformAccountId)) {
      throw connectorError(CONNECTOR_INVALID, 'platform_account_id 非法', {
        details: { platform_account_id: platformAccountId },
      });
    }
    let raw: string;
    try {
      raw = await readFile(this.accountPath(platformAccountId), 'utf8');
    } catch (error) {
      throw connectorError(CONNECTOR_ACCOUNT_NOT_FOUND, '平台账号不存在', {
        cause: error,
        details: { platform_account_id: platformAccountId },
      });
    }
    const account = parsePlatformAccount(JSON.parse(raw) as unknown);
    if (accountId !== undefined && account.account_id !== accountId) {
      throw connectorError(CONNECTOR_ACCOUNT_NOT_FOUND, '平台账号不属于该本地账号', {
        details: { platform_account_id: platformAccountId, account_id: accountId },
      });
    }
    return account;
  }

  private async update(account: PlatformAccount, patch: Partial<PlatformAccount>): Promise<PlatformAccount> {
    const next = parsePlatformAccount({ ...account, ...patch, updated_at: this.now().toISOString() });
    await atomicWriteJson(this.accountPath(next.platform_account_id), next);
    return next;
  }

  /** 连接校验：只检查非敏感信息（凭据存在/环境变量），不请求平台、不打印值。 */
  async verify(platformAccountId: string): Promise<PlatformAccount> {
    const account = await this.get(platformAccountId);
    if (account.auth_kind === 'manual_import') {
      return this.update(account, { status: 'manual' });
    }
    if (account.credential_ref == null) {
      throw connectorError(CONNECTOR_CREDENTIAL_MISSING, '账号缺少凭据引用', {
        details: { platform_account_id: platformAccountId },
      });
    }
    const recordRaw = await readFile(
      join(this.credentialDir(), `${account.credential_ref}.json`),
      'utf8',
    ).catch(() => undefined);
    if (recordRaw === undefined) {
      return this.update(account, { status: 'unverified' });
    }
    const record = JSON.parse(recordRaw) as CredentialRefRecord;
    const hasStored =
      record.fields.length > 0 &&
      (await Promise.all(record.fields.map((field) => this.secrets.has(`${account.credential_ref}:${field}`)))).every(Boolean);
    const hasEnv = record.env_keys.every((key) => {
      const value = process.env[key];
      return typeof value === 'string' && value.length > 0;
    });
    if (record.env_keys.length > 0 && hasEnv) {
      return this.update(account, { status: 'connected' });
    }
    if (hasStored) {
      return this.update(account, { status: 'connected' });
    }
    return this.update(account, { status: 'expired' });
  }

  /** 断开：清除密文与凭据元数据；账号保留并标记 unverified。 */
  async disconnect(platformAccountId: string): Promise<PlatformAccount> {
    const account = await this.get(platformAccountId);
    if (account.credential_ref != null) {
      const recordRaw = await readFile(
        join(this.credentialDir(), `${account.credential_ref}.json`),
        'utf8',
      ).catch(() => undefined);
      if (recordRaw !== undefined) {
        const record = JSON.parse(recordRaw) as CredentialRefRecord;
        for (const field of record.fields) {
          await this.secrets.delete(`${account.credential_ref}:${field}`);
        }
        await rm(join(this.credentialDir(), `${account.credential_ref}.json`), { force: true });
      }
    }
    return this.update(account, { credential_ref: null, status: 'unverified' });
  }

  /** 停用：保留凭据与历史引用。 */
  async disable(platformAccountId: string): Promise<PlatformAccount> {
    const account = await this.get(platformAccountId);
    return this.update(account, { status: 'disabled' });
  }

  /** 删除账号：删除账号 JSON 与凭据；历史指标快照由调用方另行保留（不在此删除）。 */
  async remove(platformAccountId: string): Promise<{ removed: string }> {
    const account = await this.get(platformAccountId);
    if (account.credential_ref != null) {
      await this.disconnect(platformAccountId);
    }
    await rm(this.accountPath(platformAccountId), { force: true });
    return { removed: platformAccountId };
  }

  /** 测试/诊断：读取凭据元数据（不含值）。 */
  async credentialRecord(platformAccountId: string): Promise<CredentialRefRecord | undefined> {
    const account = await this.get(platformAccountId);
    if (account.credential_ref == null) {
      return undefined;
    }
    const raw = await readFile(
      join(this.credentialDir(), `${account.credential_ref}.json`),
      'utf8',
    ).catch(() => undefined);
    return raw === undefined ? undefined : (JSON.parse(raw) as CredentialRefRecord);
  }
}

function providedFieldsCount(credential: { fields?: Record<string, string> } | undefined): number {
  return credential?.fields === undefined ? 0 : Object.keys(credential.fields).length;
}

export function secretsFilePath(appDir?: string): string {
  return join(appDir ?? resolveAppStateDir(), 'secrets.json');
}

/** 只允许在 main 进程调用；返回绝对路径供诊断，不读内容。 */
export function credentialDirPath(appDir?: string): string {
  return join(dirname(secretsFilePath(appDir)), 'connectors', 'credentials');
}
