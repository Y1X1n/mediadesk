import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SafeStorageSecretStore,
  type SafeStorageBackend,
} from '@mediadesk/connectors';
import { ConnectorData } from '../src/main/connectors.js';

const NOW = () => new Date('2026-01-11T00:00:00.000Z');
const PLAINTEXT = 'sk-desktop-connector-secret-9876';

/** CI 无 Electron：注入 fake backend（XOR+base64），验证密文落盘与重启解密。 */
function fakeBackend(): SafeStorageBackend {
  return {
    async isAvailable() {
      return true;
    },
    async encrypt(value: string) {
      const buf = Buffer.from(value, 'utf8');
      for (let index = 0; index < buf.length; index += 1) {
        buf[index] = (buf[index] as number) ^ 0x33;
      }
      return buf.toString('base64');
    },
    async decrypt(ciphertext: string) {
      const raw = Buffer.from(ciphertext, 'base64');
      for (let index = 0; index < raw.length; index += 1) {
        raw[index] = (raw[index] as number) ^ 0x33;
      }
      return raw.toString('utf8');
    },
  };
}

function dataFor(appDir: string): ConnectorData {
  return new ConnectorData({
    appDir,
    now: NOW,
    secretStoreFactory: () => new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW }),
  });
}

describe('桌面 connectors 数据层（safeStorage 注入）', () => {
  it('connect → verify connected；同一 appDir 重建后仍 connected；明文不落盘', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-desk-conn-'));
    try {
      const first = dataFor(appDir);
      const created = await first.connect({
        platform: 'x',
        displayName: '桌面账号',
        authKind: 'api_key',
        fields: { api_key: PLAINTEXT },
      });
      expect(created.status).toBe('unverified');
      expect(created.credentialRef).toMatch(/^cred_[a-f0-9]{8}$/);

      const verified = await first.verify(created.platformAccountId);
      expect(verified.account.status).toBe('connected');

      const restarted = dataFor(appDir);
      const afterRestart = await restarted.verify(created.platformAccountId);
      expect(afterRestart.account.status).toBe('connected');

      expect(await readFile(join(appDir, 'secrets.json'), 'utf8')).not.toContain(PLAINTEXT);
      const list = await restarted.list();
      expect(list).toHaveLength(1);
      expect(JSON.stringify(list)).not.toContain(PLAINTEXT);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('跨账号隔离：verify 传入其他 accountId 拒绝；list 过滤', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-desk-conn-'));
    try {
      const data = dataFor(appDir);
      const created = await data.connect({
        platform: 'wechat_mp',
        displayName: '公众号',
        authKind: 'appid_secret',
        accountId: 'acc_alpha',
        fields: { app_id: 'wx1', app_secret: PLAINTEXT },
      });
      await expect(
        data.verify(created.platformAccountId, 'acc_beta'),
      ).rejects.toMatchObject({ code: 'MD_CONNECTOR_ACCOUNT_NOT_FOUND' });
      expect(await data.list('acc_beta')).toHaveLength(0);
      expect(await data.list('acc_alpha')).toHaveLength(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('disconnect 后凭据引用清空；无后端时明确拒绝', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-desk-conn-'));
    try {
      const data = dataFor(appDir);
      const created = await data.connect({
        platform: 'x',
        displayName: '待断开',
        authKind: 'api_key',
        fields: { api_key: PLAINTEXT },
      });
      const disconnected = await data.disconnect(created.platformAccountId);
      expect(disconnected.credentialRef).toBeNull();
      expect(disconnected.status).toBe('unverified');

      const noBackend = new ConnectorData({
        appDir,
        now: NOW,
        secretStoreFactory: () => new SafeStorageSecretStore({ appDir, now: NOW }),
      });
      await expect(
        noBackend.connect({
          platform: 'x',
          displayName: '无后端',
          authKind: 'api_key',
          fields: { api_key: PLAINTEXT },
        }),
      ).rejects.toMatchObject({ code: 'MD_CONNECTOR_SECRET_STORE_UNAVAILABLE' });
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
