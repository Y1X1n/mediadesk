import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  LocalSecretVault,
  VaultCredentialPersistence,
  safeTokenEqual,
} from '../src/infra/secret-vault.js';
import { MediaDeskError } from '../src/infra/errors.js';

const roots: string[] = [];

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mediadesk-vault-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) {
      await rm(root, { recursive: true, force: true });
    }
  }
});

describe('LocalSecretVault AES-256-GCM', () => {
  test('密钥与保险库文件落盘且权限为 0600', async () => {
    const root = await makeRoot();
    const vault = await LocalSecretVault.open(root);
    await vault.set('deepseek', 'sk-vault-secret');
    const keyMode = await vault.fileMode(vault.keyPath);
    const vaultMode = await vault.fileMode(vault.vaultPath);
    if (process.platform !== 'win32') {
      expect(keyMode).toBe(0o600);
      expect(vaultMode).toBe(0o600);
    }
    const raw = await readFile(vault.vaultPath, 'utf8');
    expect(raw).not.toContain('sk-vault-secret');
    expect(raw).toContain('"version": 1');
    expect(vault.status().entryCount).toBe(1);
  });

  test('每条记录使用独立随机 IV 且可正确解密/删除', async () => {
    const root = await makeRoot();
    const vault = await LocalSecretVault.open(root);
    await vault.set('a', 'same-secret-value');
    await vault.set('b', 'same-secret-value');
    expect(await vault.get('a')).toBe('same-secret-value');
    expect(await vault.get('b')).toBe('same-secret-value');
    const raw: unknown = JSON.parse(await readFile(vault.vaultPath, 'utf8'));
    const entries = (raw as { entries: Record<string, { iv: string }> }).entries;
    expect(entries['a']?.iv).not.toBe(entries['b']?.iv);
    await vault.delete('a');
    expect(await vault.get('a')).toBeUndefined();
    expect(await vault.get('b')).toBe('same-secret-value');
  });

  test('重开保险库仍可解密；密文被篡改时认证失败', async () => {
    const root = await makeRoot();
    const first = await LocalSecretVault.open(root);
    await first.set('openrouter', 'sk-or-test');
    const second = await LocalSecretVault.open(root);
    expect(await second.get('openrouter')).toBe('sk-or-test');
    const parsed: unknown = JSON.parse(await readFile(second.vaultPath, 'utf8'));
    const entries = (parsed as { entries: Record<string, { data: string }> }).entries;
    const target = entries['openrouter'];
    expect(target).toBeDefined();
    if (target !== undefined) {
      const tampered = Buffer.from(target.data, 'base64');
      tampered[0] = (tampered[0] ?? 0) ^ 0xff;
      target.data = tampered.toString('base64');
      await writeFile(second.vaultPath, JSON.stringify(parsed), 'utf8');
    }
    const third = await LocalSecretVault.open(root);
    await expect(third.get('openrouter')).rejects.toBeInstanceOf(MediaDeskError);
  });

  test('pi 凭据持久化经保险库加密且可往返', async () => {
    const root = await makeRoot();
    const vault = await LocalSecretVault.open(root);
    const persistence = new VaultCredentialPersistence(vault);
    await persistence.save({
      deepseek: { type: 'api_key', key: 'sk-deepseek-secret' },
    });
    const loaded = await persistence.load();
    expect(loaded?.['deepseek']).toEqual({ type: 'api_key', key: 'sk-deepseek-secret' });
    const raw = await readFile(vault.vaultPath, 'utf8');
    expect(raw).not.toContain('sk-deepseek-secret');
  });

  test('常量时间口令比较不接受错误口令或空值', () => {
    const token = randomBytes(32).toString('base64url');
    expect(safeTokenEqual(token, token)).toBe(true);
    expect(safeTokenEqual(token, `${token}x`)).toBe(false);
    expect(safeTokenEqual('', token)).toBe(false);
    expect(safeTokenEqual(token, token.slice(0, -1))).toBe(false);
  });
});
