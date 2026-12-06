import { safeStorage } from 'electron';
import type { SafeStorageBackend, SafeStorageBackendKind } from './secure.js';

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
      return (await safeStorage.encryptStringAsync(value)).toString('base64');
    },
    async decrypt(ciphertext: string): Promise<string> {
      return String(await safeStorage.decryptStringAsync(Buffer.from(ciphertext, 'base64')));
    },
  };
}
