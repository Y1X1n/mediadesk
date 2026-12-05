import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  createCommercialApiSkeletonAdapter,
  createMaterialsRuntime,
  createPublicApiFixtureAdapter,
  createUserExportAdapter,
  defaultMaterialsConfigPath,
  defaultPublicFixturePath,
  parsePublicApiFixture,
  parseUserExportFile,
  type FetchContext,
} from '../src/index.js';

const NOW = new Date(2026, 0, 2, 3, 4, 5, 0);
const CONFIG = {
  schema_version: 1,
  materials: {
    enabled: true,
    download_authorized_only: true,
    sources: [
      {
        id: 'public_api_fixture',
        enabled: true,
        capabilities: ['hotspot', 'metadata'],
        license: 'public',
        rate_limit: { per_minute: 10, daily: 100 },
        requires_user_key: false,
        requires_authorization: false,
        allows_download: false,
      },
      {
        id: 'commercial_demo',
        enabled: true,
        capabilities: ['benchmark', 'metadata'],
        license: 'commercial_api',
        rate_limit: { per_minute: 2, daily: 20 },
        requires_user_key: true,
        requires_authorization: true,
        allows_download: false,
      },
    ],
  },
};

const FIXTURE = {
  items: [
    {
      canonical_url: 'https://example.com/a',
      title: '热点 A',
      summary: '摘要 A',
      tags: ['标签A'],
      content_hash: 'a'.repeat(64),
    },
    {
      canonical_url: 'https://example.com/b',
      title: '公开 B',
      summary: '摘要 B',
      content_hash: 'b'.repeat(64),
    },
  ],
};

function ctx(): FetchContext {
  return {
    actor: 'tester',
    purpose: 'test',
    now: NOW,
    env: {},
    metadataOnly: true,
  };
}

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-materials-runtime-'));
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

describe('公开 fixture / 用户导出 / 商业骨架适配器', () => {
  it('public fixture 解析、关键词/URL 过滤、limit', async () => {
    expect(parsePublicApiFixture(FIXTURE)).toHaveLength(2);
    expect(parsePublicApiFixture(FIXTURE.items)).toHaveLength(2);
    expect(() => parsePublicApiFixture({ nope: true })).toThrow();

    const adapter = createPublicApiFixtureAdapter({ fixture: FIXTURE });
    const all = await adapter.fetch({ keyword: '热点', limit: 10 }, ctx());
    expect(all.map((item) => item.title)).toEqual(['热点 A']);
    const byUrl = await adapter.fetch(
      { url: 'https://example.com/b', limit: 1 },
      ctx(),
    );
    expect(byUrl[0]?.title).toBe('公开 B');
    const limited = await adapter.fetch({ keyword: '摘要', limit: 1 }, ctx());
    expect(limited).toHaveLength(1);
  });

  it('user_export adapter 与商业骨架不联网', async () => {
    const exportAdapter = createUserExportAdapter(
      [{ title: '用户导出', summary: '摘要' }],
      { perMinute: 5, daily: 5 },
    );
    const values = await exportAdapter.fetch({ limit: 10 }, ctx());
    expect(values[0]?.title).toBe('用户导出');
    expect(exportAdapter.requiresAuthorization).toBe(true);

    const commercial = createCommercialApiSkeletonAdapter({
      id: 'commercial_demo',
      apiKeyEnv: 'COMMERCIAL_API_KEY',
      termsUrl: 'https://example.com/terms',
    });
    await expect(commercial.fetch({ keyword: 'x', limit: 1 }, ctx())).rejects.toThrow(
      /商业 API 未接入/,
    );
  });

  it('parseUserExportFile 支持数组/{items}，拒绝非法记录', () => {
    const record = { title: '导出', summary: '摘要', license: 'user_owned' };
    expect(parseUserExportFile([record])).toHaveLength(1);
    expect(parseUserExportFile({ items: [record] })).toHaveLength(1);
    expect(() => parseUserExportFile([{ title: '', summary: '' }])).toThrow();
    expect(() => parseUserExportFile({ items: 'bad' })).toThrow();
  });
});

describe('materials runtime（config + fixture + collector/store）', () => {
  it('构建运行时并完成离线采集；默认路径正确', async () => {
    const root = await tempRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-materials-app-'));
    try {
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(defaultMaterialsConfigPath(root)), JSON.stringify(CONFIG), 'utf8');
      await writeFile(join(defaultPublicFixturePath(root)), JSON.stringify(FIXTURE), 'utf8');
      const runtime = await createMaterialsRuntime({
        root,
        appDir,
        env: {},
        now: () => NOW,
      });
      expect(runtime.config.sources.map((source) => source.id)).toEqual([
        'public_api_fixture',
        'commercial_demo',
      ]);
      const raw = await runtime.collector.collect({
        sourceId: 'public_api_fixture',
        query: { keyword: '热点', limit: 10 },
        actor: 'tester',
        purpose: 'test',
      });
      expect(raw).toHaveLength(1);
      const saved = await runtime.store.save({
        sourceId: 'public_api_fixture',
        sourceKind: 'hotspot',
        license: 'public_domain',
        canonicalUrl: raw[0]?.canonical_url,
        title: raw[0]?.title ?? '',
        summary: raw[0]?.summary ?? '',
        capturedAt: NOW.toISOString(),
      });
      expect(saved.duplicate).toBe(false);
      expect(await runtime.store.list()).toHaveLength(1);
      expect(await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8')).toContain(
        'public_api_fixture',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('商业源启用时骨架拒绝请求并审计 failure', async () => {
    const root = await tempRoot();
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-materials-app-'));
    try {
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(defaultMaterialsConfigPath(root)), JSON.stringify(CONFIG), 'utf8');
      const runtime = await createMaterialsRuntime({ root, appDir, env: {}, now: () => NOW });
      const error = await catchMdesk(
        runtime.collector.collect({
          sourceId: 'commercial_demo',
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
          authorization: { confirmed: true },
          apiKey: 'test-key',
        }),
      );
      expect(error.code).toBe('MD_MATERIAL_FETCH_FAILED');
      expect(
        await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8'),
      ).toContain('MD_MATERIAL_FETCH_FAILED');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('缺少 config 返回 MD_CFG_MISSING；缺 fixture 视为空集', async () => {
    const root = await tempRoot();
    try {
      const error = await catchMdesk(createMaterialsRuntime({ root, env: {} }));
      expect(error.code).toBe('MD_CFG_MISSING');
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(defaultMaterialsConfigPath(root)), JSON.stringify(CONFIG), 'utf8');
      const runtime = await createMaterialsRuntime({ root, env: {} });
      const raw = await runtime.collector.collect({
        sourceId: 'public_api_fixture',
        query: { keyword: 'x', limit: 1 },
        actor: 'tester',
        purpose: 'test',
      });
      expect(raw).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});