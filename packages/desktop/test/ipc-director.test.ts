import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * IPC 级验证：参考作品缺失必须返回 MD_DIRECTOR_NOT_FOUND，而不是被 toMdeskError
 * 归一成 MD_INTERNAL。这里替换 Electron 原生模块（CI 无窗口/密钥环），
 * 捕获真实注册的 handler 后直接调用，走完整 invoke→toMdeskError 链路。
 */
const handlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, payload: unknown) => Promise<unknown>) => {
      handlers.set(channel, listener);
    },
  },
  BrowserWindow: { getAllWindows: () => [] },
  clipboard: { writeText: () => undefined },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => false,
    getSelectedStorageBackend: () => 'basic_text',
    encryptStringAsync: async (value: string) => Buffer.from(value, 'utf8'),
    decryptStringAsync: async (buffer: Buffer) => ({ shouldReEncrypt: false, result: buffer.toString('utf8') }),
  },
}));

describe('IPC：编导参考缺失错误码不被归一', () => {
  it('extract-angles 引用不存在 → code=MD_DIRECTOR_NOT_FOUND（非 MD_INTERNAL）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-ipc-dir-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-ipc-app-'));
    try {
      const { registerIpc } = await import('../src/main/ipc.js');
      await registerIpc({ root, version: '0.0.0-test', appDir });

      const handler = handlers.get('mdesk:director:extract-angles');
      expect(handler).toBeDefined();
      const result = (await handler!({}, { accountId: 'acc_ipc', referenceId: 'ref_00000000' })) as {
        ok: boolean;
        error?: { code: string };
      };
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe('MD_DIRECTOR_NOT_FOUND');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
