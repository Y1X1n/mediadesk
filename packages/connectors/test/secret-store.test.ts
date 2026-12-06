import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  CONNECTOR_SECRET_STORE_UNAVAILABLE,
  ConnectorStore,
  SafeStorageSecretStore,
  createElectronSafeStorageBackend,
  type SafeStorageBackend,
} from '../src/index.js';

const NOW = () => new Date('2026-01-10T00:00:00.000Z');
const PLAINTEXT = 'sk-live-very-secret-value-123456';

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

/** 可用的 fake 后端：XOR + base64，模拟密文（CI 无 Electron）。 */
function fakeBackend(available = true): SafeStorageBackend & { encryptCalls: number } {
  const backend = {
    encryptCalls: 0,
    async isAvailable(): Promise<boolean> {
      return available;
    },
    async encrypt(value: string): Promise<string> {
      backend.encryptCalls += 1;
      const buf = Buffer.from(value, 'utf8');
      for (let index = 0; index < buf.length; index += 1) {
        buf[index] = (buf[index] as number) ^ 0x5a;
      }
      return `enc:${buf.toString('base64')}`;
    },
    async decrypt(ciphertext: string): Promise<string> {
      const raw = Buffer.from(ciphertext.replace(/^enc:/, ''), 'base64');
      for (let index = 0; index < raw.length; index += 1) {
        raw[index] = (raw[index] as number) ^ 0x5a;
      }
      return raw.toString('utf8');
    },
  };
  return backend;
}

describe('SafeStorageSecretStore：密文持久化', () => {
  it('密文往返：写入后重启仍可解密；明文不落盘', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-conn-sec-'));
    try {
      const backend = fakeBackend();
      const first = new SafeStorageSecretStore({ appDir, backend, now: NOW });
      await first.set('cred_aaaaaaaa:client_secret', PLAINTEXT);
      expect(await first.has('cred_aaaaaaaa:client_secret')).toBe(true);
      expect(backend.encryptCalls).toBe(1);

      const onDisk = await readFile(join(appDir, 'secrets.json'), 'utf8');
      expect(onDisk).not.toContain(PLAINTEXT);
      expect(onDisk).toContain('ciphertext');
      expect(onDisk).toMatch(/cred_aaaaaaaa:client_secret/);

      // 重启：新实例用同一密文文件 + 同一后端即可解密。
      const restarted = new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW });
      expect(await restarted.get('cred_aaaaaaaa:client_secret')).toBe(PLAINTEXT);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('无 backend / 后端不可用 → MD_CONNECTOR_SECRET_STORE_UNAVAILABLE，且不写文件', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-conn-sec-'));
    try {
      const noBackend = new SafeStorageSecretStore({ appDir, now: NOW });
      const missing = await catchMdesk(noBackend.set('cred_aaaaaaaa:api_key', PLAINTEXT));
      expect(missing.code).toBe(CONNECTOR_SECRET_STORE_UNAVAILABLE);
      expect(missing.exitCode).toBe(3);

      const unavailable = new SafeStorageSecretStore({ appDir, backend: fakeBackend(false), now: NOW });
      expect((await catchMdesk(unavailable.set('cred_aaaaaaaa:api_key', PLAINTEXT))).code).toBe(
        CONNECTOR_SECRET_STORE_UNAVAILABLE,
      );
      await expect(readFile(join(appDir, 'secrets.json'), 'utf8')).rejects.toThrow();
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('delete 幂等；非法 ref/空值拒绝', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-conn-sec-'));
    try {
      const store = new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW });
      await store.delete('cred_aaaaaaaa:missing');
      await expect(store.set('bad-ref', 'x')).rejects.toMatchObject({ code: CONNECTOR_SECRET_STORE_UNAVAILABLE });
      await expect(store.set('cred_aaaaaaaa:api_key', '')).rejects.toMatchObject({
        code: CONNECTOR_SECRET_STORE_UNAVAILABLE,
      });
      await store.set('cred_aaaaaaaa:api_key', 'value');
      await store.delete('cred_aaaaaaaa:api_key');
      expect(await store.has('cred_aaaaaaaa:api_key')).toBe(false);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('Electron 适配器只取异步 API 的 .result', async () => {
    const backend = createElectronSafeStorageBackend({
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value: string) => ({
        shouldReEncrypt: false,
        result: Buffer.from(value, 'utf8'),
      }),
      decryptStringAsync: async (buffer: Buffer) => ({
        shouldReEncrypt: false,
        result: buffer.toString('utf8'),
      }),
    });
    expect(await backend.isAvailable()).toBe(true);
    const cipher = await backend.encrypt('hello');
    expect(cipher).toBe(Buffer.from('hello', 'utf8').toString('base64'));
    expect(await backend.decrypt(cipher)).toBe('hello');
  });
});

describe('ConnectorStore + SafeStorageSecretStore：重启后仍 connected', () => {
  it('连接 → verify connected；同一 appDir 重启（新 store/后端）后仍 connected', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-conn-life-'));
    try {
      const firstStore = new ConnectorStore({
        appDir,
        now: NOW,
        secrets: new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW }),
      });
      const { account } = await firstStore.create({
        platform: 'x',
        displayName: '主账号',
        authKind: 'api_key',
        credential: { fields: { api_key: PLAINTEXT } },
      });
      expect(account.status).toBe('unverified');
      const verified = await firstStore.verify(account.platform_account_id);
      expect(verified.status).toBe('connected');

      // 重启：新实例、新后端实例，仍从磁盘密文解密。
      const restarted = new ConnectorStore({
        appDir,
        now: NOW,
        secrets: new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW }),
      });
      const afterRestart = await restarted.verify(account.platform_account_id);
      expect(afterRestart.status).toBe('connected');

      // 明文不落盘：secrets.json 与凭据元数据均无明文。
      const secrets = await readFile(join(appDir, 'secrets.json'), 'utf8');
      expect(secrets).not.toContain(PLAINTEXT);
      const credentialDir = join(appDir, 'connectors', 'credentials');
      const files = (await import('node:fs/promises')).readdir;
      for (const entry of await files(credentialDir)) {
        const text = await readFile(join(credentialDir, entry), 'utf8');
        expect(text).not.toContain(PLAINTEXT);
      }
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('跨账号隔离：不属于该本地账号的 verify 返回 ACCOUNT_NOT_FOUND', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-conn-iso-'));
    try {
      const store = new ConnectorStore({
        appDir,
        now: NOW,
        secrets: new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW }),
      });
      const { account } = await store.create({
        platform: 'wechat_mp',
        displayName: '公众号',
        authKind: 'appid_secret',
        accountId: 'acc_alpha',
        credential: { fields: { app_id: 'wx123', app_secret: PLAINTEXT } },
      });
      expect((await store.get(account.platform_account_id, 'acc_alpha')).account_id).toBe('acc_alpha');
      const error = await catchMdesk(store.get(account.platform_account_id, 'acc_beta'));
      expect(error.code).toBe('MD_CONNECTOR_ACCOUNT_NOT_FOUND');
      expect((await store.list('acc_beta')).length).toBe(0);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('断开清除密文；重新 verify 变 expired（非 connected）', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-conn-disc-'));
    try {
      const store = new ConnectorStore({
        appDir,
        now: NOW,
        secrets: new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW }),
      });
      const { account } = await store.create({
        platform: 'x',
        displayName: '待断开',
        authKind: 'api_key',
        credential: { fields: { api_key: PLAINTEXT } },
      });
      await store.verify(account.platform_account_id);
      const disconnected = await store.disconnect(account.platform_account_id);
      expect(disconnected.status).toBe('unverified');
      expect(disconnected.credential_ref).toBeNull();
      // 凭据引用已清除，再次 verify 明确拒绝（而非误报 connected）。
      expect((await catchMdesk(store.verify(account.platform_account_id))).code).toBe(
        'MD_CONNECTOR_CREDENTIAL_MISSING',
      );
      const secrets = await readFile(join(appDir, 'secrets.json'), 'utf8');
      expect(secrets).not.toContain('cred_');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
