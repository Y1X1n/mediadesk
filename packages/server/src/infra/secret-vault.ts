import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
  createHash,
} from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Credential, CredentialPersistence } from '../pi/credentials.js';
import { MediaDeskError } from './errors.js';
import { logger } from './logger.js';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

interface EncryptedEntry {
  iv: string;
  tag: string;
  data: string;
}

interface VaultFile {
  version: 1;
  entries: Record<string, EncryptedEntry>;
}

export interface VaultStatus {
  available: boolean;
  path: string;
  keyPath: string;
  entryCount: number;
  warning: string | null;
}

function isCredential(value: unknown): value is Credential {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record['type'] === 'api_key' || record['type'] === 'oauth';
}

function decodeBase64(value: string, field: string): Buffer {
  try {
    return Buffer.from(value, 'base64');
  } catch {
    throw new MediaDeskError('ERR_IO', `保险库字段损坏：${field}`);
  }
}

function isEncryptedEntry(value: unknown): value is EncryptedEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record['iv'] === 'string' &&
    typeof record['tag'] === 'string' &&
    typeof record['data'] === 'string'
  );
}

async function writeFileSecure(path: string, content: Buffer, mode: number): Promise<void> {
  const tmpPath = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const handle = await open(tmpPath, 'wx', mode);
  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await chmod(tmpPath, mode).catch(() => undefined);
  try {
    await rename(tmpPath, path);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
  await chmod(path, mode).catch(() => undefined);
}

async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  await chmod(dir, DIR_MODE).catch(() => undefined);
}

/**
 * LocalSecretVault：纯 Node 的 AES-256-GCM 密钥保险库。
 * - 主密钥为随机 32 字节，独立存放在 0600 的 .vault.key 文件；
 * - 每条记录使用随机 12 字节 IV，并保存 GCM 认证标签；
 * - 明文密钥绝不写 SQLite、绝不写日志、绝不回传完整内容给前端。
 */
export class LocalSecretVault {
  private data: VaultFile;
  private chain: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly dir: string,
    readonly vaultPath: string,
    readonly keyPath: string,
    private readonly key: Buffer,
    data: VaultFile,
  ) {
    this.data = data;
  }

  static async open(dir: string): Promise<LocalSecretVault> {
    const root = resolve(dir);
    await ensurePrivateDir(root);
    const keyPath = join(root, '.vault.key');
    const vaultPath = join(root, 'vault.enc.json');
    const key = await loadOrCreateKey(keyPath);
    const data = await loadVaultFile(vaultPath);
    return new LocalSecretVault(root, vaultPath, keyPath, key, data);
  }

  status(): VaultStatus {
    return {
      available: true,
      path: this.vaultPath,
      keyPath: this.keyPath,
      entryCount: Object.keys(this.data.entries).length,
      warning: null,
    };
  }

  keys(): string[] {
    return Object.keys(this.data.entries).sort();
  }

  async get(key: string): Promise<string | undefined> {
    const entry = this.data.entries[key];
    if (entry === undefined) {
      return undefined;
    }
    return this.decryptEntry(key, entry);
  }

  async getAll(): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const key of this.keys()) {
      try {
        result[key] = (await this.get(key)) ?? '';
      } catch (error) {
        logger.warn('保险库记录解密失败，已跳过。', {
          key,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return result;
  }

  async set(key: string, plaintext: string): Promise<void> {
    await this.mutate(() => {
      this.data.entries[key] = this.encryptEntry(plaintext);
    });
  }

  async delete(key: string): Promise<void> {
    if (!(key in this.data.entries)) {
      return;
    }
    await this.mutate(() => {
      delete this.data.entries[key];
    });
  }

  async replaceAll(map: Record<string, string>): Promise<void> {
    await this.mutate(() => {
      const entries: Record<string, EncryptedEntry> = {};
      for (const [key, value] of Object.entries(map)) {
        entries[key] = this.encryptEntry(value);
      }
      this.data.entries = entries;
    });
  }

  /** 仅供单测：验证密钥文件权限（POSIX）。 */
  async fileMode(path: string): Promise<number> {
    const info = await stat(path);
    return info.mode & 0o777;
  }

  private async mutate(task: () => void): Promise<void> {
    const run = async (): Promise<void> => {
      task();
      await this.persist();
    };
    const next = this.chain.then(run, run);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    await next;
  }

  private async persist(): Promise<void> {
    const payload = JSON.stringify(this.data, null, 2);
    await writeFileSecure(this.vaultPath, Buffer.from(`${payload}\n`, 'utf8'), FILE_MODE);
  }

  private encryptEntry(plaintext: string): EncryptedEntry {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: encrypted.toString('base64'),
    };
  }

  private decryptEntry(key: string, entry: EncryptedEntry): string {
    const iv = decodeBase64(entry.iv, `${key}.iv`);
    const tag = decodeBase64(entry.tag, `${key}.tag`);
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new MediaDeskError('ERR_IO', `保险库记录格式无效：${key}`);
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([
        decipher.update(decodeBase64(entry.data, key)),
        decipher.final(),
      ]);
      return plain.toString('utf8');
    } catch {
      throw new MediaDeskError('ERR_IO', `保险库记录认证失败（主密钥不匹配或文件被篡改）：${key}`);
    }
  }
}

async function loadOrCreateKey(keyPath: string): Promise<Buffer> {
  try {
    const raw = await readFile(keyPath, 'utf8');
    const key = Buffer.from(raw.trim(), 'base64');
    if (key.length !== KEY_BYTES) {
      throw new MediaDeskError('ERR_IO', '保险库主密钥长度无效，请从备份恢复或删除 .vault.key。');
    }
    await chmod(keyPath, FILE_MODE).catch(() => undefined);
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
  const key = randomBytes(KEY_BYTES);
  await writeFileSecure(keyPath, Buffer.from(`${key.toString('base64')}\n`, 'utf8'), FILE_MODE);
  return key;
}

async function loadVaultFile(vaultPath: string): Promise<VaultFile> {
  try {
    const raw = await readFile(vaultPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new MediaDeskError('ERR_IO', '保险库文件格式无效。');
    }
    const record = parsed as Record<string, unknown>;
    if (
      record['version'] !== 1 ||
      typeof record['entries'] !== 'object' ||
      record['entries'] === null
    ) {
      throw new MediaDeskError('ERR_IO', '保险库版本不受支持。');
    }
    const entries: Record<string, EncryptedEntry> = {};
    for (const [key, value] of Object.entries(record['entries'] as Record<string, unknown>)) {
      if (!isEncryptedEntry(value)) {
        throw new MediaDeskError('ERR_IO', `保险库条目损坏：${key}`);
      }
      entries[key] = value;
    }
    return { version: 1, entries };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, entries: {} };
    }
    throw error;
  }
}

/**
 * 适配 pi-ai 的 CredentialStore 持久化接口：
 * 凭据整体以 JSON 字符串明文交给保险库加密，engine 与 SQLite 永不接触磁盘明文。
 */
export class VaultCredentialPersistence implements CredentialPersistence {
  constructor(private readonly vault: LocalSecretVault) {}

  async load(): Promise<Record<string, Credential> | null> {
    const all = await this.vault.getAll();
    const result: Record<string, Credential> = {};
    for (const [key, raw] of Object.entries(all)) {
      if (raw.length === 0) {
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (isCredential(parsed)) {
          result[key] = parsed;
        }
      } catch {
        logger.warn('保险库中的凭据不是合法 JSON，已跳过。', { key });
      }
    }
    return result;
  }

  async save(map: Record<string, Credential>): Promise<void> {
    const plain: Record<string, string> = {};
    for (const [key, credential] of Object.entries(map)) {
      plain[key] = JSON.stringify(credential);
    }
    await this.vault.replaceAll(plain);
  }
}

/** 常量时间比较本地访问口令（先做 SHA-256 归一化长度）。 */
export function safeTokenEqual(given: string, expected: string): boolean {
  const left = createHash('sha256').update(given).digest();
  const right = createHash('sha256').update(expected).digest();
  return timingSafeEqual(left, right);
}

export function vaultDirForHome(homeDir: string): string {
  return join(homeDir, '.mediadesk');
}

export { ensurePrivateDir, writeFileSecure, dirname };
