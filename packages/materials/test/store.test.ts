import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, assertMaterialUsable } from '@mediadesk/core';
import {
  MATERIAL_DOWNLOAD_DENIED,
  MATERIAL_FETCH_FAILED,
  MaterialsStore,
  materialAssetDirPath,
  materialCachePath,
  materialItemPath,
  type MaterialsConfig,
  type SaveMaterialInput,
} from '../src/index.js';

const NOW = new Date(2026, 0, 2, 3, 4, 5, 0);
const NOW_FN = () => NOW;
const AUTH = {
  type: 'user_owned',
  evidence_path: 'public_pool/materials/evidence/owner.txt',
  confirmed_at: NOW.toISOString(),
};

function downloadConfig(allowsDownload: boolean, enabled = true): MaterialsConfig {
  return {
    enabled: true,
    downloadAuthorizedOnly: true,
    sources: [
      {
        id: 'user_export',
        enabled,
        capabilities: ['metadata'],
        license: 'user_authorized',
        rateLimit: { perMinute: 10, daily: 100 },
        requiresUserKey: false,
        requiresAuthorization: true,
        allowsDownload,
      },
    ],
  };
}

async function roots(): Promise<{ root: string; appDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-store-root-'));
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-store-app-'));
  return { root, appDir };
}

function material(overrides: Partial<SaveMaterialInput> = {}): SaveMaterialInput {
  return {
    sourceId: 'public_api_fixture',
    sourceKind: 'hotspot',
    license: 'public_domain',
    canonicalUrl: 'https://example.com/items/1',
    title: '热点标题',
    summary: '公开元数据',
    tags: ['餐饮', '热点'],
    capturedAt: NOW.toISOString(),
    ...overrides,
  };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

describe('素材落盘、去重与 TTL/pin', () => {
  it('canonical URL + content hash 去重，只落一条 item', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const first = await store.save(material());
      const sameUrl = await store.save(material({ title: '重复 URL' }));
      const sameHash = await store.save(
        material({
          canonicalUrl: 'https://example.com/other',
          contentHash: first.item.content_hash,
        }),
      );
      expect(first.duplicate).toBe(false);
      expect(sameUrl.duplicate).toBe(true);
      expect(sameHash.duplicate).toBe(true);
      expect(sameUrl.item.material_id).toBe(first.item.material_id);
      const files = await readFile(join(root, 'public_pool', 'materials', 'items', `${first.item.material_id}.json`), 'utf8');
      expect(files).toContain('热点标题');
      const items = await store.list();
      expect(items).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('TTL 24h：过期默认隐藏，pin 后可见并被 cleanup 保留', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const old = await store.save(
        material({ capturedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000).toISOString() }),
      );
      expect(await store.list()).toEqual([]);
      expect(await store.list({ includeExpired: true })).toHaveLength(1);
      await store.pin(old.item.material_id, true);
      expect(await store.list()).toHaveLength(1);
      expect(await store.cleanupExpired()).toEqual([]);

      const second = await store.save(
        material({
          canonicalUrl: 'https://example.com/items/2',
          title: '过期第二',
          capturedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000).toISOString(),
        }),
      );
      expect(await store.cleanupExpired()).toEqual([second.item.material_id]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('按账号/标签/许可证/状态过滤', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      await store.save(material({ accountId: 'acc_a' }));
      await store.save(
        material({
          canonicalUrl: 'https://example.com/items/2',
          accountId: 'acc_b',
          license: 'licensed_api',
          tags: ['商业'],
          title: '商业素材',
        }),
      );
      expect(await store.list({ accountId: 'acc_a' })).toHaveLength(1);
      expect(await store.list({ tag: '商业' })).toHaveLength(1);
      expect(await store.list({ license: 'licensed_api' })).toHaveLength(1);
      expect(await store.list({ status: 'authorized_asset' })).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('用户导入、授权下载与撤下', () => {
  it('导入 user_export；unknown 不能用于成片', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const [saved] = await store.importUserExport(
        [
          {
            canonical_url: 'https://example.com/user/1',
            title: '用户导出',
            summary: '用户导入摘要',
            license: 'unknown',
            tags: ['用户'],
          },
        ],
        { accountId: 'acc_a', actor: 'tester' },
      );
      expect(saved?.item.source_kind).toBe('user_export');
      expect(saved?.item.license).toBe('unknown');
      expect(() => {
        if (saved !== undefined) {
          assertMaterialUsable(saved.item);
        }
      }).toThrow(MdeskError);
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).toContain('user_export');
      expect(audit).not.toContain('用户导入摘要');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('仅 user_owned/user_authorized 可下载，写 assets/{id}/ 并记录 authorization', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const authorized = await store.save(
        material({
          sourceId: 'user_export',
          sourceKind: 'user_export',
          canonicalUrl: 'https://example.com/asset.png',
          license: 'user_authorized',
          title: '授权图片',
        }),
      );
      const updated = await store.downloadAuthorized({
        root,
        materialId: authorized.item.material_id,
        authorization: AUTH,
        config: downloadConfig(true),
        fetchImpl: async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
        appDir,
        now: NOW_FN,
      });
      expect(updated.status).toBe('authorized_asset');
      expect(updated.local_asset_path).toMatch(
        new RegExp(`^public_pool/materials/assets/${authorized.item.material_id}/`),
      );
      expect(
        existsSync(join(root, updated.local_asset_path as string)),
      ).toBe(true);
      expect(updated.authorization).toEqual(AUTH);
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).toContain('download');
      expect(audit).not.toContain('授权图片');

      for (const license of ['public_domain', 'licensed_api', 'unknown'] as const) {
        const denied = await store.save(
          material({
            canonicalUrl: `https://example.com/${license}`,
            license,
            title: deniedTitle(license),
          }),
        );
        const error = await catchMdesk(
          store.downloadAuthorized({
            root,
            materialId: denied.item.material_id,
            authorization: AUTH,
            fetchImpl: async () => new Response(new Uint8Array([1]), { status: 200 }),
            appDir,
          }),
        );
        expect(error.code).toBe(MATERIAL_DOWNLOAD_DENIED);
        expect(existsSync(materialAssetDirPath(root, denied.item.material_id))).toBe(false);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('非 user_export 源声明用户许可证被拒绝（许可证升级守卫）', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      for (const license of ['user_owned', 'user_authorized'] as const) {
        const error = await catchMdesk(
          store.save(
            material({
              canonicalUrl: `https://example.com/upgrade-${license}`,
              license,
              title: `升级 ${license}`,
            }),
          ),
        );
        expect(error.code).toBe('MD_MATERIAL_STORE_INVALID');
      }
      expect(await store.list({ includeExpired: true })).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('下载缺 authorization：拒绝并审计，assets 为空', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const authorized = await store.save(
        material({
          sourceId: 'user_export',
          sourceKind: 'user_export',
          canonicalUrl: 'https://example.com/needs-auth.png',
          license: 'user_owned',
          title: '缺授权',
        }),
      );
      let fetched = 0;
      const error = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: authorized.item.material_id,
          authorization: undefined,
          config: downloadConfig(true),
          fetchImpl: async () => {
            fetched += 1;
            return new Response(new Uint8Array([1]), { status: 200 });
          },
          appDir,
          now: NOW_FN,
        }),
      );
      expect(error.code).toBe(MATERIAL_DOWNLOAD_DENIED);
      expect(fetched).toBe(0);
      expect(existsSync(materialAssetDirPath(root, authorized.item.material_id))).toBe(false);
      const audit = (
        await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8')
      )
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(audit.at(-1)).toMatchObject({
        result: 'denied',
        error_code: MATERIAL_DOWNLOAD_DENIED,
        purpose: 'download',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('源 allowsDownload=false 或 content-length 超限：拒绝/失败并审计', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const authorized = await store.save(
        material({
          sourceId: 'user_export',
          sourceKind: 'user_export',
          canonicalUrl: 'https://example.com/limited.png',
          license: 'user_authorized',
          title: '受限源',
        }),
      );
      const config: MaterialsConfig = {
        enabled: true,
        downloadAuthorizedOnly: true,
        sources: [
          {
            id: 'user_export',
            enabled: true,
            capabilities: ['metadata'],
            license: 'user_authorized',
            rateLimit: { perMinute: 10, daily: 100 },
            requiresUserKey: false,
            requiresAuthorization: true,
            allowsDownload: false,
          },
        ],
      };
      let fetched = 0;
      const error = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: authorized.item.material_id,
          authorization: AUTH,
          config,
          fetchImpl: async () => {
            fetched += 1;
            return new Response(new Uint8Array([1]), { status: 200 });
          },
          appDir,
          now: NOW_FN,
        }),
      );
      expect(error.code).toBe(MATERIAL_DOWNLOAD_DENIED);
      expect(fetched).toBe(0);

      const oversized = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: authorized.item.material_id,
          authorization: AUTH,
          config: downloadConfig(true),
          fetchImpl: async () =>
            new Response(new Uint8Array([1]), {
              status: 200,
              headers: { 'content-length': String(60 * 1024 * 1024) },
            }),
          appDir,
          now: NOW_FN,
        }),
      );
      expect(oversized.code).toBe(MATERIAL_FETCH_FAILED);
      expect(existsSync(materialAssetDirPath(root, authorized.item.material_id))).toBe(false);
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).toContain('MD_MATERIAL_DOWNLOAD_DENIED');
      expect(audit).toContain('MD_MATERIAL_FETCH_FAILED');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('撤下后列表不可见、缓存/资产清理、审计保留', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const saved = await store.save(material());
      const cachePath = materialCachePath(root, saved.item.material_id);
      await mkdir(cachePath, { recursive: true });
      const removed = await store.remove({
        root,
        appDir,
        materialId: saved.item.material_id,
        actor: 'tester',
        purpose: 'withdraw',
        now: NOW_FN,
      });
      expect(removed).toEqual([saved.item.material_id]);
      expect(await store.list({ includeExpired: true })).toEqual([]);
      expect(existsSync(materialItemPath(root, saved.item.material_id))).toBe(false);
      expect(existsSync(cachePath)).toBe(false);
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).toContain('withdraw');
      expect(audit).not.toContain(root);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

function deniedTitle(license: string): string {
  return `拒绝 ${license}`;
}