import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, CONNECTOR_PLATFORMS, parsePlatformAccount } from '@mediadesk/core';
import {
  ConnectorStore,
  MemorySecretStore,
  assertNoSecretLiteral,
  capabilities,
  capabilityFor,
  credentialRefFor,
  deriveCapabilities,
} from '../src/index.js';

const NOW = () => new Date('2026-01-09T00:00:00.000Z');

async function makeStore(): Promise<{ appDir: string; store: ConnectorStore; secrets: MemorySecretStore }> {
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-conn-'));
  const secrets = new MemorySecretStore();
  return { appDir, secrets, store: new ConnectorStore({ appDir, now: NOW, secrets }) };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('7 平台能力矩阵', () => {
  it('7 平台齐全；能力与 ADR-0011/0013 一致；未登记平台拒绝', () => {
    const all = capabilities();
    expect(all).toHaveLength(7);
    expect(all.map((entry) => entry.platform)).toEqual([
      'youtube',
      'x',
      'douyin',
      'bilibili',
      'xiaohongshu',
      'wechat_channels',
      'wechat_mp',
    ]);
    expect([...CONNECTOR_PLATFORMS].sort()).toEqual(all.map((entry) => entry.platform).sort());
    expect(capabilityFor('youtube')).toMatchObject({ publish: 'official_api', requires_oauth: true, export_only: false });
    expect(capabilityFor('xiaohongshu')).toMatchObject({ publish: 'export_package', export_only: true, metrics: false });
    expect(capabilityFor('wechat_channels')).toMatchObject({ publish: 'export_package', export_only: true });
    expect(capabilityFor('wechat_mp')).toMatchObject({ publish: 'official_api', requires_oauth: false, requires_qualification: true });
    expect(capabilityFor('douyin').requires_qualification).toBe(true);
    expect(capabilityFor('bilibili').requires_qualification).toBe(true);
    expect(() => capabilityFor('tiktok')).toThrow(
      expect.objectContaining({ code: 'MD_CONNECTOR_PLATFORM_UNKNOWN' }),
    );
    // capabilities 由注册表派生，与 deriveCapabilities 一致
    for (const entry of all) {
      expect(deriveCapabilities(entry.platform)).toEqual({
        publish: entry.publish,
        metrics: entry.metrics,
        requires_qualification: entry.requires_qualification,
        requires_oauth: entry.requires_oauth,
        export_only: entry.export_only,
      });
    }
  });
});

describe('凭据引用：只存键名与元数据，不存明文', () => {
  it('create 后 JSON 只含 cred_ 引用与字段名；值只在 secret store', async () => {
    const { appDir, store, secrets } = await makeStore();
    try {
      const { account, credentialRef } = await store.create({
        platform: 'wechat_mp',
        displayName: '认证公众号',
        authKind: 'appid_secret',
        credential: { fields: { app_id: 'wx_app_id_value', app_secret: 'super-secret-value-123' } },
      });
      expect(credentialRef).toMatch(/^cred_[a-f0-9]{8}$/);
      expect(account.credential_ref).toBe(credentialRef);
      expect(account.status).toBe('unverified');
      parsePlatformAccount(account);

      const accountJson = await readFile(
        join(appDir, 'connectors', 'accounts', `${account.platform_account_id}.json`),
        'utf8',
      );
      expect(accountJson).not.toContain('super-secret-value-123');
      expect(accountJson).not.toContain('wx_app_id_value');
      expect(accountJson).toContain('cred_');

      const credJson = await readFile(
        join(appDir, 'connectors', 'credentials', `${credentialRef as string}.json`),
        'utf8',
      );
      expect(credJson).not.toContain('super-secret-value-123');
      expect(credJson).not.toContain('wx_app_id_value');
      expect(credJson).toContain('app_secret');
      expect(credJson).toContain('WECHAT_MP_APP_SECRET');

      // 值只在 secret store
      expect(await secrets.get(`${credentialRef as string}:app_secret`)).toBe('super-secret-value-123');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('assertNoSecretLiteral 拦截明文密钥字段；环境变量名允许', () => {
    expect(() =>
      assertNoSecretLiteral({ credential: { api_secret: 'plaintext-secret-value' } }),
    ).toThrow(expect.objectContaining({ code: 'MD_CONNECTOR_SECRET_LEAK' }));
    expect(() =>
      assertNoSecretLiteral({ credential: { api_secret: '${X_API_SECRET}' } }),
    ).not.toThrow();
    expect(() => assertNoSecretLiteral({ env_keys: ['X_API_SECRET'], fields: ['api_key'] })).not.toThrow();
  });

  it('未登记凭据字段拒绝；非手工账号无凭据/环境变量拒绝', async () => {
    const { appDir, store } = await makeStore();
    try {
      expect(
        (
          await catchMdesk(
            store.create({
              platform: 'wechat_mp',
              displayName: '公众号',
              authKind: 'appid_secret',
              credential: { fields: { unknown_field: 'x' }, envKeys: [] },
            }),
          )
        ).code,
      ).toBe('MD_CONNECTOR_CREDENTIAL_INVALID');
      expect(
        (
          await catchMdesk(
            store.create({
              platform: 'youtube',
              displayName: 'YT',
              authKind: 'oauth2',
              credential: { fields: {}, envKeys: [] },
            }),
          )
        ).code,
      ).toBe('MD_CONNECTOR_CREDENTIAL_MISSING');
      // 平台不支持该连接类型
      expect(
        (
          await catchMdesk(
            store.create({
              platform: 'xiaohongshu',
              displayName: 'XHS',
              authKind: 'oauth2',
              credential: { fields: {}, envKeys: [] },
            }),
          )
        ).code,
      ).toBe('MD_CONNECTOR_INVALID');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('连接/校验/断开/停用/删除', () => {
  it('verify：有存储凭据 → connected；断开 → expired；环境变量优先', async () => {
    const { appDir, store, secrets } = await makeStore();
    try {
      const { account, credentialRef } = await store.create({
        platform: 'x',
        displayName: 'X 账号',
        authKind: 'api_key',
        credential: { fields: { api_key: 'k-1234567890', api_secret: 's-1234567890' }, envKeys: [] },
      });
      const connected = await store.verify(account.platform_account_id);
      expect(connected.status).toBe('connected');

      await store.disconnect(account.platform_account_id);
      const record = await store.credentialRecord(account.platform_account_id);
      expect(record).toBeUndefined();
      expect(await secrets.has(`${credentialRef as string}:api_key`)).toBe(false);
      const afterDisconnect = await store.get(account.platform_account_id);
      expect(afterDisconnect.credential_ref).toBeNull();

      // 环境变量优先
      process.env['YOUTUBE_CLIENT_ID'] = 'env-client-id';
      process.env['YOUTUBE_CLIENT_SECRET'] = 'env-client-secret';
      try {
        const yt = await store.create({
          platform: 'youtube',
          displayName: 'YT env',
          authKind: 'oauth2',
          credential: { envKeys: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'] },
        });
        const verified = await store.verify(yt.account.platform_account_id);
        expect(verified.status).toBe('connected');
      } finally {
        delete process.env['YOUTUBE_CLIENT_ID'];
        delete process.env['YOUTUBE_CLIENT_SECRET'];
      }
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('manual_import 无凭据可建；verify=manual；disable 保留凭据', async () => {
    const { appDir, store } = await makeStore();
    try {
      const { account, credentialRef } = await store.create({
        platform: 'xiaohongshu',
        displayName: '小红书手工',
        authKind: 'manual_import',
      });
      expect(credentialRef).toBeNull();
      expect(account.status).toBe('manual');
      expect((await store.verify(account.platform_account_id)).status).toBe('manual');
      const disabled = await store.disable(account.platform_account_id);
      expect(disabled.status).toBe('disabled');

      const { account: xhs2, credentialRef: ref2 } = await store.create({
        platform: 'xiaohongshu',
        displayName: '小红书手工 2',
        authKind: 'manual_import',
      });
      expect(ref2).toBeNull();
      void xhs2;
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('删除账号删除凭据但不动历史快照目录；跨账号隔离', async () => {
    const { appDir, store, secrets } = await makeStore();
    try {
      const snapshotDir = join(appDir, 'metrics', 'snapshots');
      await import('node:fs/promises').then(({ mkdir }) => mkdir(snapshotDir, { recursive: true }));
      await writeFile(join(snapshotDir, 'snap.json'), '{"history":true}', 'utf8');

      const { account, credentialRef } = await store.create({
        platform: 'wechat_mp',
        displayName: '公众号',
        authKind: 'appid_secret',
        accountId: 'acc_a',
        credential: { fields: { app_id: 'id', app_secret: 'secret-12345678' } },
      });
      expect(await secrets.has(`${credentialRef as string}:app_secret`)).toBe(true);
      await store.remove(account.platform_account_id);
      expect(await secrets.has(`${credentialRef as string}:app_secret`)).toBe(false);
      expect(await readFile(join(snapshotDir, 'snap.json'), 'utf8')).toBe('{"history":true}');
      expect(await store.list()).toHaveLength(0);

      // 跨账号隔离：acc_a 的账号不能被 acc_b 读到
      const { account: scoped } = await store.create({
        platform: 'wechat_mp',
        displayName: '公众号 A',
        authKind: 'appid_secret',
        accountId: 'acc_a',
        credential: { fields: { app_id: 'id', app_secret: 'secret-12345678' } },
      });
      expect(await store.list('acc_a')).toHaveLength(1);
      expect(await store.list('acc_b')).toHaveLength(0);
      expect((await catchMdesk(store.get(scoped.platform_account_id, 'acc_b'))).code).toBe(
        'MD_CONNECTOR_ACCOUNT_NOT_FOUND',
      );
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('非法 ID/未知账号稳定错误码；credentialRefFor 稳定', async () => {
    const { appDir, store } = await makeStore();
    try {
      expect((await catchMdesk(store.get('../bad'))).code).toBe('MD_CONNECTOR_INVALID');
      expect((await catchMdesk(store.get('pa_00000000'))).code).toBe('MD_CONNECTOR_ACCOUNT_NOT_FOUND');
      expect(credentialRefFor('pa_12345678')).toBe(credentialRefFor('pa_12345678'));
      expect(credentialRefFor('pa_12345678')).toMatch(/^cred_[a-f0-9]{8}$/);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('持久化与损坏文件', () => {
  it('list 跳过损坏 JSON；重启后可读', async () => {
    const { appDir, store } = await makeStore();
    try {
      await store.create({
        platform: 'bilibili',
        displayName: 'B站',
        authKind: 'manual_import',
      });
      await writeFile(join(appDir, 'connectors', 'accounts', 'pa_deadbeef.json'), '{broken', 'utf8');
      const reloaded = new ConnectorStore({ appDir, now: NOW, secrets: new MemorySecretStore() });
      expect(await reloaded.list()).toHaveLength(1);
      const files = await readdir(join(appDir, 'connectors', 'accounts'));
      expect(files.some((name) => name.startsWith('pa_'))).toBe(true);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('补充分支：缺失凭据元数据/路径/手工删除', () => {
  it('credential 记录被删除时 verify=unverified、disconnect 不抛错、credentialRecord=undefined', async () => {
    const { appDir, store, secrets } = await makeStore();
    try {
      const { account, credentialRef } = await store.create({
        platform: 'wechat_mp',
        displayName: '公众号',
        authKind: 'appid_secret',
        credential: { fields: { app_id: 'id', app_secret: 'secret-12345678' } },
      });
      // 模拟凭据元数据丢失
      await rm(join(appDir, 'connectors', 'credentials', `${credentialRef as string}.json`), { force: true });
      const verified = await store.verify(account.platform_account_id);
      expect(verified.status).toBe('unverified');
      expect(await store.credentialRecord(account.platform_account_id)).toBeUndefined();
      const disconnected = await store.disconnect(account.platform_account_id);
      expect(disconnected.credential_ref).toBeNull();
      expect(await secrets.has(`${credentialRef as string}:app_id`)).toBe(true);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('凭据记录存在但 secret store 无值 → expired；环境变量缺失 → expired', async () => {
    const { appDir, store } = await makeStore();
    try {
      const { account } = await store.create({
        platform: 'x',
        displayName: 'X',
        authKind: 'api_key',
        credential: { fields: {}, envKeys: ['X_MISSING_ENV'] },
      });
      const expired = await store.verify(account.platform_account_id);
      expect(expired.status).toBe('expired');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('手工账号删除不触发 disconnect；路径工具返回 secrets.json 同级', async () => {
    const { appDir, store } = await makeStore();
    try {
      const { account } = await store.create({
        platform: 'wechat_channels',
        displayName: '视频号手工',
        authKind: 'manual_import',
      });
      const removed = await store.remove(account.platform_account_id);
      expect(removed.removed).toBe(account.platform_account_id);
      const { secretsFilePath, credentialDirPath } = await import('../src/index.js');
      expect(secretsFilePath(appDir)).toBe(join(appDir, 'secrets.json'));
      expect(credentialDirPath(appDir)).toBe(join(appDir, 'connectors', 'credentials'));
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('schema：非手工账号无 ref 且 status=connected 拒绝；manual 状态用于 manual_import', async () => {
    const { parsePlatformAccount } = await import('@mediadesk/core');
    const base = {
      schema_version: 1,
      platform_account_id: 'pa_12345678',
      platform: 'youtube',
      display_name: 'YT',
      auth_kind: 'oauth2',
      credential_ref: null,
      external_id: null,
      capabilities: {
        publish: 'official_api',
        metrics: true,
        requires_qualification: false,
        requires_oauth: true,
        export_only: false,
      },
      status: 'connected',
      last_sync_at: null,
      created_at: '2026-01-09T00:00:00.000Z',
      updated_at: '2026-01-09T00:00:00.000Z',
    };
    expect(() => parsePlatformAccount(base)).toThrow();
    expect(() => parsePlatformAccount({ ...base, status: 'manual' })).toThrow();
    const manual = parsePlatformAccount({
      ...base,
      platform: 'xiaohongshu',
      auth_kind: 'manual_import',
      status: 'manual',
    });
    expect(manual.status).toBe('manual');
  });
});
