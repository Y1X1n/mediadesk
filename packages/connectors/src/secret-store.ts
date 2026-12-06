import { mkdir, readFile, chmod } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  MdeskError,
  atomicWriteJson,
  resolveAppStateDir,
} from '@mediadesk/core';

export const CONNECTOR_SECRET_STORE_UNAVAILABLE = 'MD_CONNECTOR_SECRET_STORE_UNAVAILABLE';

function storeError(message: string, options: { remediation?: string; details?: unknown } = {}): MdeskError {
  return new MdeskError(CONNECTOR_SECRET_STORE_UNAVAILABLE, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
  });
}

/** Electron 45 异步 safeStorage 的最小接口；非 Electron 环境不注入。 */
export interface SafeStorageBackend {
  /** 是否可用（异步加密）。 */
  isAvailable(): Promise<boolean>;
  /** 返回 base64 密文。 */
  encrypt(value: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

export interface SafeStorageSecretStoreOptions {
  appDir?: string;
  backend?: SafeStorageBackend;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  /** 密文文件名；默认 secrets.json（与 #30 一致）。 */
  fileName?: string;
}

interface SecretFileEntry {
  ciphertext: string;
  updated_at: string;
}

interface SecretFile {
  schema_version: 1;
  entries: Record<string, SecretFileEntry>;
}

const REF_PATTERN = /^cred_[a-f0-9]{8}:[a-z0-9_]{1,40}$/;

/**
 * 凭据密文存储：值经 safeStorage 加密后落 `~/.mediadesk/secrets.json`；
 * 明文绝不落盘/日志/IPC。非 Electron/不可用环境一律拒绝，**不回退明文**。
 */
export class SafeStorageSecretStore {
  private readonly appDir: string;
  private readonly backend: SafeStorageBackend | undefined;
  private readonly now: () => Date;

  constructor(options: SafeStorageSecretStoreOptions = {}) {
    this.appDir = options.appDir ?? resolveAppStateDir();
    this.backend = options.backend;
    this.now = options.now ?? (() => new Date());
  }

  private filePath(): string {
    return join(this.appDir, 'secrets.json');
  }

  private async requireBackend(): Promise<SafeStorageBackend> {
    if (this.backend === undefined) {
      throw storeError(
        'safeStorage 不可用，无法安全保存凭据',
        {
          remediation: '在桌面应用（main 进程）中使用；CLI/CI 请改用环境变量，禁止明文落盘',
          details: { backend: 'unavailable' },
        },
      );
    }
    if (!(await this.backend.isAvailable())) {
      throw storeError(
        'safeStorage 不可用，无法安全保存凭据',
        {
          remediation: '修复系统密钥存储后重试；不得回退到明文保存',
          details: { backend: 'unavailable' },
        },
      );
    }
    return this.backend;
  }

  private async readFile(): Promise<SecretFile> {
    let text: string;
    try {
      text = await readFile(this.filePath(), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { schema_version: 1, entries: {} };
      }
      throw error;
    }
    try {
      const raw = JSON.parse(text) as unknown;
      const record = raw as Partial<SecretFile> | null;
      if (record === null || record.schema_version !== 1 || typeof record.entries !== 'object') {
        throw new Error('非法结构');
      }
      return { schema_version: 1, entries: record.entries as Record<string, SecretFileEntry> };
    } catch (error) {
      throw new MdeskError('MD_CFG_INVALID', 'secrets.json 非法', {
        cause: error,
        remediation: '删除或修复 ~/.mediadesk/secrets.json 后重试',
        details: { file: 'secrets.json' },
      });
    }
  }

  private async writeFile(file: SecretFile): Promise<void> {
    const target = this.filePath();
    await mkdir(dirname(target), { recursive: true });
    await atomicWriteJson(target, file, { mode: 0o600 });
    // 原子写已设 0o600；Windows 上 chmod 无实际作用，忽略失败。
    await chmod(target, 0o600).catch(() => undefined);
  }

  async set(ref: string, value: string): Promise<void> {
    if (!REF_PATTERN.test(ref)) {
      throw storeError('凭据引用格式非法', {
        details: { ref },
      });
    }
    if (value.length === 0 || value.length > 8192) {
      throw storeError('凭据值长度非法', {
        details: { ref },
      });
    }
    const backend = await this.requireBackend();
    const ciphertext = await backend.encrypt(value);
    const file = await this.readFile();
    file.entries[ref] = { ciphertext, updated_at: this.now().toISOString() };
    await this.writeFile(file);
  }

  async has(ref: string): Promise<boolean> {
    const file = await this.readFile();
    return file.entries[ref] !== undefined;
  }

  async delete(ref: string): Promise<void> {
    const file = await this.readFile();
    if (file.entries[ref] === undefined) {
      return;
    }
    delete file.entries[ref];
    await this.writeFile(file);
  }

  async get(ref: string): Promise<string | undefined> {
    const file = await this.readFile();
    const entry = file.entries[ref];
    if (entry === undefined) {
      return undefined;
    }
    const backend = await this.requireBackend();
    return backend.decrypt(entry.ciphertext);
  }
}

/**
 * Electron main 进程适配器：只取异步 API 的 `.result`
 * （Electron 45 `encryptStringAsync`/`decryptStringAsync` 返回 `{shouldReEncrypt, result}`）。
 */
export function createElectronSafeStorageBackend(
  storage: {
    isAsyncEncryptionAvailable(): Promise<boolean>;
    encryptStringAsync(value: string): Promise<{ shouldReEncrypt: boolean; result: Buffer } | Buffer>;
    decryptStringAsync(buffer: Buffer): Promise<{ shouldReEncrypt: boolean; result: string } | string>;
  },
): SafeStorageBackend {
  return {
    async isAvailable(): Promise<boolean> {
      try {
        return await storage.isAsyncEncryptionAvailable();
      } catch {
        return false;
      }
    },
    async encrypt(value: string): Promise<string> {
      const output = await storage.encryptStringAsync(value);
      const buffer = Buffer.isBuffer(output) ? output : output.result;
      return buffer.toString('base64');
    },
    async decrypt(ciphertext: string): Promise<string> {
      const output = await storage.decryptStringAsync(Buffer.from(ciphertext, 'base64'));
      return typeof output === 'string' ? output : output.result;
    },
  };
}

/** 只读诊断：返回密文文件路径，不读取内容。 */
export function secretFilePath(appDir?: string): string {
  return join(appDir ?? resolveAppStateDir(), 'secrets.json');
}
