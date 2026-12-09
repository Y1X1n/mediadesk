import { safeStorage } from 'electron';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Credential } from '@mediadesk/engine';
import { logger } from '@mediadesk/engine';

interface SecretFile {
  version: 1;
  entries: Record<string, string>;
}

export interface SecretStoreStatus {
  available: boolean;
  warning: string | null;
}

/**
 * 基于 Electron safeStorage 的加密凭据落盘。
 * 文件内只保存加密后的 Base64 字符串，绝不明文写入磁盘。
 * 若当前系统没有可用的安全密钥环，凭据仅保存在内存中并明确提示用户。
 */
export class SecretStore {
  private entries: Record<string, string> = {};
  private available = false;
  private warning: string | null = null;
  private loaded = false;

  constructor(private readonly filePath: string) {}

  init(): void {
    this.available = safeStorage.isEncryptionAvailable();
    if (!this.available) {
      this.warning =
        '当前系统未提供可用的安全密钥环（safeStorage 不可用）：API Key 仅在本次运行内有效，不会以明文写入磁盘。';
    }
  }

  status(): SecretStoreStatus {
    return { available: this.available, warning: this.warning };
  }

  async loadMap(): Promise<Record<string, Credential> | null> {
    await this.ensureLoaded();
    const result: Record<string, Credential> = {};
    for (const [providerId, encrypted] of Object.entries(this.entries)) {
      try {
        const plain = safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
        const parsed: unknown = JSON.parse(plain);
        if (isCredential(parsed)) {
          result[providerId] = parsed;
        }
      } catch (error) {
        logger.warn(`凭据解密失败，已跳过：${providerId}`, error);
      }
    }
    return result;
  }

  async saveMap(map: Record<string, Credential>): Promise<void> {
    if (!this.available) {
      this.warning =
        '当前系统未提供可用的安全密钥环（safeStorage 不可用）：本次修改仅保存在内存中。';
      return;
    }
    const entries: Record<string, string> = {};
    for (const [providerId, credential] of Object.entries(map)) {
      const encrypted = safeStorage.encryptString(JSON.stringify(credential));
      entries[providerId] = encrypted.toString('base64');
    }
    this.entries = entries;
    const payload: SecretFile = { version: 1, entries };
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    try {
      await rename(tmpPath, this.filePath);
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        (parsed as SecretFile).version === 1 &&
        typeof (parsed as SecretFile).entries === 'object'
      ) {
        this.entries = (parsed as SecretFile).entries;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn('读取凭据文件失败，按空处理。', error);
      }
    }
  }
}

function isCredential(value: unknown): value is Credential {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return record['type'] === 'api_key' || record['type'] === 'oauth';
}
