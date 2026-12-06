import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SecureStore, type SafeStorageBackend } from '../src/main/secure.js';

const NOW = () => new Date('2026-01-12T00:00:00.000Z');

/**
 * 模拟 Electron 45 异步 API 返回结构 `{shouldReEncrypt,result}`。
 * 这不是 mock 掉被测逻辑：encrypt/decrypt 仍真实经过 SecureStore 与文件；
 * 只替换 Electron 原生 crypto（CI 无桌面密钥环）。
 */
function electronShapeBackend(options: { reEncrypt?: boolean } = {}): SafeStorageBackend & {
  decryptCalls: number;
  encryptCalls: number;
} {
  const backend = {
    decryptCalls: 0,
    encryptCalls: 0,
    async isAvailable() {
      return true;
    },
    async backendKind() {
      return 'safeStorage' as const;
    },
    async encrypt(value: string) {
      // 与真实适配器一致：取 {result} 后转 base64 字符串。
      backend.encryptCalls += 1;
      const output = { result: Buffer.from(value, 'utf8') };
      return output.result.toString('base64');
    },
    async decrypt() {
      backend.decryptCalls += 1;
      return '' as unknown as string;
    },
    async decryptDetailed(ciphertext: string) {
      backend.decryptCalls += 1;
      return {
        value: Buffer.from(ciphertext, 'base64').toString('utf8'),
        shouldReEncrypt: options.reEncrypt === true,
      };
    },
  };
  return backend;
}

describe('safeStorage 异步返回值（{shouldReEncrypt,result}）', () => {
  it('decryptDetailed 取 .result，不产生 "[object Object]"；轮换时重加密写回', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-electron-shape-'));
    try {
      const backend = electronShapeBackend({ reEncrypt: true });
      const store = new SecureStore({ appDir, backend, now: NOW });
      await store.set('provider.api_key', 'sk-electron-roundtrip');
      expect(backend.encryptCalls).toBe(1);

      // 读取必须得到原值（若误用 String({result}) 会得到 "[object Object]"）。
      expect(await store.get('provider.api_key')).toBe('sk-electron-roundtrip');
      expect(backend.decryptCalls).toBe(1);
      // shouldReEncrypt=true → 调用方重新加密并写回（第二次 encrypt）。
      expect(backend.encryptCalls).toBe(2);

      const after = JSON.parse(
        await readFile(join(appDir, 'secure', 'secrets.json'), 'utf8'),
      ) as { entries: Record<string, { ciphertext: string }> };
      expect(after.entries['provider.api_key']?.ciphertext).toBe(
        Buffer.from('sk-electron-roundtrip', 'utf8').toString('base64'),
      );
      expect(JSON.stringify(after)).not.toContain('sk-electron-roundtrip');

      // 再次读取仍为原值。
      expect(await store.get('provider.api_key')).toBe('sk-electron-roundtrip');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('无 shouldReEncrypt 时读取不写盘；密文不含明文', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-electron-shape-'));
    try {
      const backend = electronShapeBackend({ reEncrypt: false });
      const store = new SecureStore({ appDir, backend, now: NOW });
      await store.set('provider.api_key', 'sk-no-rotate');
      const before = await readFile(join(appDir, 'secure', 'secrets.json'), 'utf8');
      expect(await store.get('provider.api_key')).toBe('sk-no-rotate');
      expect(await readFile(join(appDir, 'secure', 'secrets.json'), 'utf8')).toBe(before);
      expect(before).not.toContain('sk-no-rotate');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
