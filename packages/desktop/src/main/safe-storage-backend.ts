import { safeStorage } from 'electron';
import type { SafeStorageBackend, SafeStorageBackendKind } from './secure.js';

interface DecryptAsyncReturn {
  shouldReEncrypt: boolean;
  result: string;
}

/** Electron 45 异步 API 可能直接返回 Buffer/string，也可能返回 {shouldReEncrypt,result}。 */
function bufferOf(output: Buffer | { result: Buffer }): Buffer {
  return Buffer.isBuffer(output) ? output : output.result;
}

function stringOf(output: string | DecryptAsyncReturn): string {
  return typeof output === 'string' ? output : output.result;
}

function shouldReEncryptOf(output: string | DecryptAsyncReturn): boolean {
  return typeof output === 'string' ? false : output.shouldReEncrypt === true;
}

/** Electron 异步 safeStorage 实现；仅在 main 进程使用。 */
export function createElectronSafeStorageBackend(): SafeStorageBackend {
  return {
    async isAvailable(): Promise<boolean> {
      try {
        return await safeStorage.isAsyncEncryptionAvailable();
      } catch {
        return false;
      }
    },
    async backendKind(): Promise<SafeStorageBackendKind> {
      try {
        // Linux 可能回退 basic_text（明文）；Electron 暴露 getSelectedStorageBackend。
        const selected = (
          safeStorage as unknown as { getSelectedStorageBackend?: () => string }
        ).getSelectedStorageBackend?.();
        if (selected === 'basic_text') {
          return 'basic_text';
        }
        return 'safeStorage';
      } catch {
        return 'safeStorage';
      }
    },
    async encrypt(value: string): Promise<string> {
      const output = await safeStorage.encryptStringAsync(value);
      return bufferOf(output as Buffer | { result: Buffer }).toString('base64');
    },
    async decrypt(ciphertext: string): Promise<string> {
      const output = (await safeStorage.decryptStringAsync(
        Buffer.from(ciphertext, 'base64'),
      )) as unknown as string | DecryptAsyncReturn;
      // Electron 45 返回 {shouldReEncrypt,result}；必须取 .result，不能 String(...)。
      return stringOf(output);
    },
    async decryptDetailed(
      ciphertext: string,
    ): Promise<{ value: string; shouldReEncrypt: boolean }> {
      const output = (await safeStorage.decryptStringAsync(
        Buffer.from(ciphertext, 'base64'),
      )) as unknown as string | DecryptAsyncReturn;
      return { value: stringOf(output), shouldReEncrypt: shouldReEncryptOf(output) };
    },
  };
}
