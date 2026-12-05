import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  MATERIAL_DOWNLOAD_DENIED,
  MATERIAL_FETCH_FAILED,
  MATERIAL_SOURCE_DENIED,
  MaterialsStore,
  materialAssetDirPath,
  materialAssetPath,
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

async function roots(): Promise<{ root: string; appDir: string }> {
  return {
    root: await mkdtemp(join(tmpdir(), 'mdesk-dl-root-')),
    appDir: await mkdtemp(join(tmpdir(), 'mdesk-dl-app-')),
  };
}

function itemInput(overrides: Partial<SaveMaterialInput> = {}): SaveMaterialInput {
  return {
    sourceId: 'user_export',
    sourceKind: 'user_export',
    license: 'user_owned',
    canonicalUrl: 'https://example.com/download.png',
    title: '下载素材',
    summary: '授权下载测试',
    capturedAt: NOW.toISOString(),
    ...overrides,
  };
}

function config(allowsDownload: boolean, sourceId = 'user_export'): MaterialsConfig {
  return {
    enabled: true,
    downloadAuthorizedOnly: true,
    sources: [
      {
        id: sourceId,
        enabled: true,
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

async function writeSources(
  root: string,
  allowsDownload: boolean,
  sourceId = 'user_export',
): Promise<void> {
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(
    join(root, 'config', 'materials_sources.json'),
    JSON.stringify({
      schema_version: 1,
      materials: {
        enabled: true,
        download_authorized_only: true,
        sources: [
          {
            id: sourceId,
            enabled: true,
            capabilities: ['metadata'],
            license: 'user_authorized',
            rate_limit: { per_minute: 10, daily: 100 },
            requires_user_key: false,
            requires_authorization: true,
            allows_download: allowsDownload,
          },
        ],
      },
    }),
    'utf8',
  );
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

describe('下载必须强制源配置 allowsDownload', () => {
  it('无显式 config 且白名单缺失 → SOURCE_DENIED，fetch=0', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const item = await store.save(itemInput());
      let fetched = 0;
      const error = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: item.item.material_id,
          authorization: AUTH,
          fetchImpl: async () => {
            fetched += 1;
            return new Response(new Uint8Array([1]), { status: 200 });
          },
          appDir,
          now: NOW_FN,
        }),
      );
      expect(error.code).toBe(MATERIAL_SOURCE_DENIED);
      expect(fetched).toBe(0);
      expect(existsSync(materialAssetDirPath(root, item.item.material_id))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('白名单未登记 source_id → SOURCE_DENIED，fetch=0', async () => {
    const { root, appDir } = await roots();
    try {
      await writeSources(root, true, 'other_source');
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const item = await store.save(itemInput());
      let fetched = 0;
      const error = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: item.item.material_id,
          authorization: AUTH,
          fetchImpl: async () => {
            fetched += 1;
            return new Response(new Uint8Array([1]), { status: 200 });
          },
          appDir,
          now: NOW_FN,
        }),
      );
      expect(error.code).toBe(MATERIAL_SOURCE_DENIED);
      expect(fetched).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('白名单 allowsDownload=false（无显式 config）→ DOWNLOAD_DENIED，fetch=0', async () => {
    const { root, appDir } = await roots();
    try {
      await writeSources(root, false);
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const item = await store.save(itemInput());
      let fetched = 0;
      const error = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: item.item.material_id,
          authorization: AUTH,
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
      expect(existsSync(materialAssetDirPath(root, item.item.material_id))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('下载错误映射与审计自动测试', () => {
  it('契约失败 STORE_INVALID(1)；IO 失败 MD_IO_ATOMIC(6)，无资产残留', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const contractItem = await store.save(
        itemInput({ canonicalUrl: 'https://example.com/contract-fail.png' }),
      );
      let error = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: contractItem.item.material_id,
          authorization: {
            type: 'user_owned',
            evidence_path: '/abs/escape.txt',
            confirmed_at: NOW.toISOString(),
          },
          config: config(true),
          fetchImpl: async () => new Response(new Uint8Array([1]), { status: 200 }),
          appDir,
          now: NOW_FN,
        }),
      );
      expect(error.code).toBe('MD_MATERIAL_STORE_INVALID');
      expect(error.exitCode).toBe(1);
      expect(existsSync(materialAssetDirPath(root, contractItem.item.material_id))).toBe(false);

      const ioItem = await store.save(
        itemInput({ canonicalUrl: 'https://example.com/io-fail.png' }),
      );
      const assetPath = materialAssetPath(root, ioItem.item.material_id, 'io-fail.png');
      await mkdir(assetPath, { recursive: true });
      error = await catchMdesk(
        store.downloadAuthorized({
          root,
          materialId: ioItem.item.material_id,
          authorization: AUTH,
          config: config(true),
          fetchImpl: async () => new Response(new Uint8Array([1, 2]), { status: 200 }),
          appDir,
          now: NOW_FN,
        }),
      );
      expect(error.code).toBe('MD_IO_ATOMIC');
      expect(error.exitCode).toBe(6);
      expect(
        existsSync(materialAssetPath(root, ioItem.item.material_id, 'io-fail.png')),
      ).toBe(false);
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).toContain('MD_MATERIAL_STORE_INVALID');
      expect(audit).toContain('MD_IO_ATOMIC');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('fetch throw / 非 2xx → FETCH_FAILED 审计且无资产', async () => {
    const { root, appDir } = await roots();
    try {
      const store = new MaterialsStore({ root, appDir, now: NOW_FN });
      const item = await store.save(
        itemInput({ canonicalUrl: 'https://example.com/fetch-fail.png' }),
      );
      const fetchers = [
        async () => {
          throw new Error('network down');
        },
        async () => new Response('nope', { status: 500 }),
      ];
      for (const fetchImpl of fetchers) {
        const error = await catchMdesk(
          store.downloadAuthorized({
            root,
            materialId: item.item.material_id,
            authorization: AUTH,
            config: config(true),
            fetchImpl,
            appDir,
            now: NOW_FN,
          }),
        );
        expect(error.code).toBe(MATERIAL_FETCH_FAILED);
        expect(existsSync(materialAssetDirPath(root, item.item.material_id))).toBe(false);
      }
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect((audit.match(/MD_MATERIAL_FETCH_FAILED/g) ?? []).length).toBeGreaterThanOrEqual(2);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});