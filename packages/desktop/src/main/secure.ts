import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MdeskError, atomicWriteJson, resolveAppStateDir } from '@mediadesk/core';

export const SECURE_DIR = 'secure';
export const SECURE_FILE = 'secrets.json';

export type SafeStorageBackendKind = 'safeStorage' | 'basic_text' | 'unavailable';

/** Electron safeStorage 异步 API 的最小封装；测试可注入内存实现。 */
export interface SafeStorageBackend {
  isAvailable(): Promise<boolean>;
  backendKind(): Promise<SafeStorageBackendKind>;
  /** 返回 base64 密文。 */
  encrypt(value: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
  /**
   * 解密并返回密钥轮换提示；实现可选择不提供。
   * `shouldReEncrypt=true` 时调用方应重新加密并写回。
   */
  decryptDetailed?(ciphertext: string): Promise<{ value: string; shouldReEncrypt: boolean }>;
}

export interface SecureEntry {
  ciphertext: string;
  backend: SafeStorageBackendKind;
  updated_at: string;
}

interface SecureFile {
  schema_version: 1;
  entries: Record<string, SecureEntry>;
}

export interface SecureStoreOptions {
  appDir?: string;
  backend: SafeStorageBackend;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
}

const NAME_PATTERN = /^[a-z][a-z0-9_.:-]{1,63}$/;

export interface SecureStatus {
  available: boolean;
  backend: SafeStorageBackendKind;
  /** Linux basic_text 等不安全后端必须显式告警。 */
  insecure: boolean;
  warning: string | null;
  entries: string[];
}

/**
 * 凭据存储：密文落 `~/.mediadesk/secure/secrets.json`；明文绝不落盘/日志/IPC。
 * 环境变量优先由 `resolve` 处理（不读取磁盘）。
 */
export class SecureStore {
  private readonly appDir: string;
  private readonly backend: SafeStorageBackend;
  private readonly now: () => Date;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: SecureStoreOptions) {
    this.appDir = options.appDir ?? resolveAppStateDir();
    this.backend = options.backend;
    this.now = options.now ?? (() => new Date());
    this.env = options.env ?? process.env;
  }

  private filePath(): string {
    return join(this.appDir, SECURE_DIR, SECURE_FILE);
  }

  private async readFile(): Promise<SecureFile> {
    try {
      const raw = JSON.parse(await readFile(this.filePath(), 'utf8')) as unknown;
      const record = raw as Partial<SecureFile> | null;
      if (record === null || record.schema_version !== 1 || typeof record.entries !== 'object') {
        throw new Error('非法结构');
      }
      return { schema_version: 1, entries: record.entries as Record<string, SecureEntry> };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { schema_version: 1, entries: {} };
      }
      if (error instanceof MdeskError) {
        throw error;
      }
      throw new MdeskError('MD_CFG_INVALID', 'secrets.json 非法', {
        cause: error,
        remediation: '删除或修复 ~/.mediadesk/secure/secrets.json 后重试',
        details: { file: SECURE_FILE },
      });
    }
  }

  async status(): Promise<SecureStatus> {
    const available = await this.backend.isAvailable();
    const kind = available ? await this.backend.backendKind() : 'unavailable';
    const insecure = kind === 'basic_text';
    const file = await this.readFile();
    return {
      available,
      backend: kind,
      insecure,
      warning: insecure
        ? '当前系统 safeStorage 回退为 basic_text（明文密钥），请勿在此环境保存真实凭据'
        : available
          ? null
          : 'safeStorage 不可用，无法安全保存凭据',
      entries: Object.keys(file.entries).sort(),
    };
  }

  /** 写入：值经后端加密后只落密文。 */
  async set(name: string, value: string): Promise<void> {
    if (!NAME_PATTERN.test(name)) {
      throw new MdeskError('MD_SCHEMA_INVALID', '凭据名称非法', { details: { name } });
    }
    if (value.length === 0 || value.length > 8192) {
      throw new MdeskError('MD_SCHEMA_INVALID', '凭据值长度非法', { details: { name } });
    }
    const available = await this.backend.isAvailable();
    if (!available) {
      throw new MdeskError('MD_CFG_INVALID', 'safeStorage 不可用，拒绝明文保存', {
        remediation: '使用环境变量或修复系统密钥存储',
        details: { name },
      });
    }
    const kind = await this.backend.backendKind();
    const ciphertext = await this.backend.encrypt(value);
    const file = await this.readFile();
    file.entries[name] = { ciphertext, backend: kind, updated_at: this.now().toISOString() };
    await mkdir(dirname(this.filePath()), { recursive: true });
    await atomicWriteJson(this.filePath(), file);
  }

  /** 读取：仅 main 进程调用；返回值不得进入日志/IPC。密钥轮换时自动重加密写回。 */
  async get(name: string): Promise<string | undefined> {
    const file = await this.readFile();
    const entry = file.entries[name];
    if (entry === undefined) {
      return undefined;
    }
    if (this.backend.decryptDetailed === undefined) {
      return this.backend.decrypt(entry.ciphertext);
    }
    const { value, shouldReEncrypt } = await this.backend.decryptDetailed(entry.ciphertext);
    if (shouldReEncrypt) {
      const kind = await this.backend.backendKind();
      file.entries[name] = {
        ciphertext: await this.backend.encrypt(value),
        backend: kind,
        updated_at: this.now().toISOString(),
      };
      await atomicWriteJson(this.filePath(), file);
    }
    return value;
  }

  /** 环境变量优先：存在非空环境变量则返回，不触碰磁盘。 */
  resolve(name: string, envKey: string): string | undefined {
    const fromEnv = this.env[envKey];
    if (typeof fromEnv === 'string' && fromEnv.length > 0) {
      return fromEnv;
    }
    void name;
    return undefined;
  }

  async delete(name: string): Promise<void> {
    const file = await this.readFile();
    if (file.entries[name] === undefined) {
      return;
    }
    delete file.entries[name];
    await atomicWriteJson(this.filePath(), file);
  }

  async clear(): Promise<void> {
    await rm(this.filePath(), { force: true });
  }
}
