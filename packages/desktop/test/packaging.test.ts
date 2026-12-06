import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import { SecureStore, type SafeStorageBackend, type SafeStorageBackendKind } from '../src/main/secure.js';
import { OnboardingStore } from '../src/main/onboarding.js';
import { writeDiagnostics, readLatestDiagnostics } from '../src/main/diagnostics.js';

const NOW = () => new Date('2026-01-10T00:00:00.000Z');

/** 可注入后端：base64 前缀模拟“加密”，可切换 basic_text/unavailable。 */
function backend(kind: SafeStorageBackendKind = 'safeStorage'): SafeStorageBackend & { encryptCalls: number } {
  let encryptCalls = 0;
  return {
    get encryptCalls() {
      return encryptCalls;
    },
    async isAvailable() {
      return kind !== 'unavailable';
    },
    async backendKind() {
      return kind;
    },
    async encrypt(value: string) {
      encryptCalls += 1;
      return Buffer.from(`enc:${value}`).toString('base64');
    },
    async decrypt(ciphertext: string) {
      const decoded = Buffer.from(ciphertext, 'base64').toString('utf8');
      return decoded.startsWith('enc:') ? decoded.slice(4) : decoded;
    },
  };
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

describe('safeStorage 封装：加解密往返、密文落盘、无明文', () => {
  it('set/get 往返；secrets.json 只含密文；无明文泄漏', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-secure-'));
    try {
      const store = new SecureStore({ appDir, backend: backend(), now: NOW });
      await store.set('provider.api_key', 'sk-super-secret-value');
      expect(await store.get('provider.api_key')).toBe('sk-super-secret-value');
      const raw = await readFile(join(appDir, 'secure', 'secrets.json'), 'utf8');
      expect(raw).not.toContain('sk-super-secret-value');
      const parsed = JSON.parse(raw) as { entries: Record<string, { ciphertext: string; backend: string }> };
      expect(parsed.entries['provider.api_key']?.ciphertext).not.toContain('sk-super-secret-value');
      expect(parsed.entries['provider.api_key']?.backend).toBe('safeStorage');

      const status = await store.status();
      expect(status.available).toBe(true);
      expect(status.insecure).toBe(false);
      expect(status.entries).toContain('provider.api_key');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('环境变量优先：resolve 不读盘；basic_text 告警；不可用拒绝保存', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-secure-'));
    try {
      const envStore = new SecureStore({
        appDir,
        backend: backend(),
        now: NOW,
        env: { OPENAI_API_KEY: 'env-key-value' },
      });
      expect(envStore.resolve('provider.api_key', 'OPENAI_API_KEY')).toBe('env-key-value');
      expect(envStore.resolve('provider.api_key', 'MISSING_ENV')).toBeUndefined();

      const insecure = new SecureStore({ appDir, backend: backend('basic_text'), now: NOW });
      const status = await insecure.status();
      expect(status.insecure).toBe(true);
      expect(status.warning).toContain('basic_text');

      const unavailable = new SecureStore({ appDir, backend: backend('unavailable'), now: NOW });
      expect((await catchMdesk(unavailable.set('provider.api_key', 'x'))).code).toBe('MD_CFG_INVALID');
      expect((await unavailable.status()).available).toBe(false);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('非法名称/长度拒绝；delete/clear 生效；损坏文件报 MD_CFG_INVALID', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-secure-'));
    try {
      const store = new SecureStore({ appDir, backend: backend(), now: NOW });
      expect((await catchMdesk(store.set('Bad Name', 'x'))).code).toBe('MD_SCHEMA_INVALID');
      expect((await catchMdesk(store.set('ok.name', 'x'.repeat(9000)))).code).toBe('MD_SCHEMA_INVALID');
      await store.set('a.b', 'value');
      await store.delete('a.b');
      expect(await store.get('a.b')).toBeUndefined();
      await store.set('c.d', 'value');
      await store.clear();
      expect(await store.get('c.d')).toBeUndefined();

      await mkdir(join(appDir, 'secure'), { recursive: true });
      await writeFile(join(appDir, 'secure', 'secrets.json'), '{broken', 'utf8');
      expect((await catchMdesk(store.status())).code).toBe('MD_CFG_INVALID');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('首启向导：状态/可重入/同意不默认', () => {
  it('初始未完成；合规未勾选不可完成；云 ASR 需显式同意', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-onboard-'));
    try {
      const store = new OnboardingStore({ appDir, now: NOW });
      const initial = await store.read();
      expect(initial.complete).toBe(false);
      expect(initial.state.complianceAccepted).toBe(false);
      expect(initial.state.cloudConsent).toBe(false);

      const cloud = await store.update({ asrMode: 'cloud' });
      expect(cloud.needsConsent).toBe(true);
      expect(cloud.complete).toBe(false);

      const noCompliance = await store.update({ cloudConsent: true });
      expect(noCompliance.complete).toBe(false);

      const done = await store.update({ complianceAccepted: true });
      expect(done.complete).toBe(true);
      expect(done.state.completedAt).not.toBeNull();
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('本地 ASR 清除云同意；跳过可完成但不伪造同意；可重入读取', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-onboard-'));
    try {
      const store = new OnboardingStore({ appDir, now: NOW });
      await store.update({ asrMode: 'cloud', cloudConsent: true });
      const local = await store.update({ asrMode: 'local' });
      expect(local.state.cloudConsent).toBe(false);

      const skipped = await store.update({ skipped: true });
      expect(skipped.complete).toBe(true);
      expect(skipped.state.complianceAccepted).toBe(false);

      const reopened = new OnboardingStore({ appDir, now: NOW });
      expect((await reopened.read()).state.skipped).toBe(true);

      const about = await store.about('0.1.0');
      expect(about.licenses.some((entry) => entry.license.includes('GPL'))).toBe(true);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('损坏 onboarding.json → MD_CFG_INVALID', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-onboard-'));
    try {
      await writeFile(join(appDir, 'onboarding.json'), '{broken', 'utf8');
      const store = new OnboardingStore({ appDir, now: NOW });
      expect((await catchMdesk(store.read())).code).toBe('MD_CFG_INVALID');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('诊断导出：脱敏、无密钥、无绝对家目录', () => {
  it('写入 JSON 含版本/平台/safeStorage；root 与日志脱敏；不含密钥', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-diag-'));
    try {
      const home = process.env['USERPROFILE'] ?? process.env['HOME'] ?? '';
      const result = await writeDiagnostics({
        appDir,
        version: '0.1.0',
        root: home.length > 0 ? join(home, 'MediaDesk') : '/tmp/MediaDesk',
        platform: 'win32',
        arch: 'x64',
        safeStorage: { available: true, backend: 'safeStorage', insecure: false },
        logs: ['provider key sk-abcdefghijklmnop1234', 'Bearer abc.def.ghi'],
        ffmpeg: { version: '6.1.1', source: 'resources' },
        now: NOW,
      });
      expect(result.bytes).toBeGreaterThan(0);
      const raw = await readFile(result.file, 'utf8');
      expect(raw).not.toContain('sk-abcdefghijklmnop1234');
      expect(raw).not.toContain('Bearer abc.def.ghi');
      if (home.length > 2) {
        expect(raw).not.toContain(home);
      }
      const parsed = JSON.parse(raw) as { app: { version: string }; safe_storage: { backend: string } };
      expect(parsed.app.version).toBe('0.1.0');
      expect(parsed.safe_storage.backend).toBe('safeStorage');
      const latest = (await readLatestDiagnostics(appDir)) as { app: { version: string } };
      expect(latest.app.version).toBe('0.1.0');
      expect(await readLatestDiagnostics(join(appDir, 'missing'))).toBeUndefined();
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
