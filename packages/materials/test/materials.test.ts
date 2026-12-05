import { describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  MATERIAL_RATE_LIMITED,
  MATERIAL_SOURCE_DENIED,
  MATERIALS_DISABLED,
  MaterialsCollector,
  Semaphore,
  TokenBucket,
  createMaterialId,
  ensureMaterialsSkeleton,
  isMaterialsDisabled,
  loadMaterialsSourcesFile,
  materialItemPath,
  parseMaterialsSources,
  type MaterialSourceAdapter,
  type MaterialsConfig,
  type RawMaterial,
} from '../src/index.js';
import { MATERIAL_FETCH_FAILED } from '../src/errors.js';

const NOW = new Date(2026, 0, 2, 3, 4, 5, 0);
const SOURCE = 'public_meta_fixture';

function makeConfig(overrides: Partial<MaterialsConfig> = {}): MaterialsConfig {
  return {
    enabled: true,
    downloadAuthorizedOnly: true,
    sources: [
      {
        id: SOURCE,
        enabled: true,
        capabilities: ['hotspot', 'metadata'],
        license: 'public',
        rateLimit: { perMinute: 10, daily: 100 },
        requiresUserKey: false,
        requiresAuthorization: false,
        allowsDownload: false,
      },
    ],
    ...overrides,
  };
}

const RAW: RawMaterial[] = [
  {
    canonical_url: 'https://example.com/a',
    title: '热点标题',
    summary: '只保留元数据',
    content_hash: 'a'.repeat(64),
  },
];

function makeAdapter(
  overrides: Partial<MaterialSourceAdapter> = {},
  fetchImpl: MaterialSourceAdapter['fetch'] = async () => RAW,
): MaterialSourceAdapter {
  return {
    id: SOURCE,
    capabilities: ['hotspot', 'metadata'],
    license: 'public',
    rateLimit: { perMinute: 10, daily: 100 },
    requiresUserKey: false,
    requiresAuthorization: false,
    allowsDownload: false,
    fetch: fetchImpl,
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

async function tempAppDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-materials-'));
}

describe('白名单与关闭开关', () => {
  it('示例白名单可解析；非法源名/MD_CFG_INVALID', async () => {
    const example = JSON.parse(
      await readFile(new URL('../../../config/materials_sources.example.json', import.meta.url), 'utf8'),
    ) as unknown;
    const config = parseMaterialsSources(example);
    expect(config.enabled).toBe(true);
    expect(config.sources.map((source) => source.id)).toEqual([
      'public_api_fixture',
      'user_export',
      'licensed_api_example',
    ]);
    expect(config.sources.find((source) => source.id === 'licensed_api_example')?.enabled).toBe(
      false,
    );

    const invalid = structuredClone(example) as {
      materials: { sources: { id: string }[] };
    };
    invalid.materials.sources[0]!.id = 'Bad Source';
    const error = await catchMdesk(
      Promise.resolve().then(() => parseMaterialsSources(invalid)),
    );
    expect(error.code).toBe('MD_CFG_INVALID');
    expect(error.exitCode).toBe(3);

    const missing = await catchMdesk(loadMaterialsSourcesFile('/definitely/missing.json'));
    expect(missing.code).toBe('MD_CFG_MISSING');
  });

  it('关闭开关：配置 enabled=false / 环境变量 1 均零请求', async () => {
    const appDir = await tempAppDir();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('network disabled');
    });
    const adapterFetch = vi.fn(async () => RAW);
    try {
      const cases = [
        { configEnabled: false, env: {}, label: '配置关闭' },
        { configEnabled: true, env: { MEDIADESK_MATERIALS_DISABLED: '1' }, label: '环境变量关闭' },
      ];
      for (const item of cases) {
        const config = makeConfig({ enabled: item.configEnabled });
        expect(isMaterialsDisabled(config, { ...item.env }), item.label).toBe(true);
        const collector = new MaterialsCollector({
          config,
          adapters: [makeAdapter({}, adapterFetch)],
          appDir,
          env: { ...item.env },
          now: () => NOW,
        });
        const error = await catchMdesk(
          collector.collect({
            sourceId: SOURCE,
            query: { keyword: '热点', limit: 1 },
            actor: 'tester',
            purpose: '选题参考',
          }),
        );
        expect(error.code).toBe(MATERIALS_DISABLED);
      }
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(adapterFetch).toHaveBeenCalledTimes(0);
    } finally {
      fetchSpy.mockRestore();
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('未登记源与关闭的源均拒绝', async () => {
    const appDir = await tempAppDir();
    const adapterFetch = vi.fn(async () => RAW);
    try {
      const config = makeConfig({
        sources: [{ ...makeConfig().sources[0]!, enabled: false }],
      });
      const collector = new MaterialsCollector({
        config,
        adapters: [makeAdapter({}, adapterFetch)],
        appDir,
        now: () => NOW,
      });
      let error = await catchMdesk(
        collector.collect({
          sourceId: SOURCE,
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
        }),
      );
      expect(error.code).toBe(MATERIAL_SOURCE_DENIED);

      const empty = new MaterialsCollector({
        config: makeConfig({ sources: [] }),
        adapters: [makeAdapter({}, adapterFetch)],
        appDir,
        now: () => NOW,
      });
      error = await catchMdesk(
        empty.collect({
          sourceId: 'unregistered',
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
        }),
      );
      expect(error.code).toBe(MATERIAL_SOURCE_DENIED);
      expect(adapterFetch).toHaveBeenCalledTimes(0);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('授权 / 用户 key / 下载 gating', () => {
  it('requiresAuthorization / requiresUserKey 缺失时拒绝且不 fetch；具备后放行', async () => {
    const appDir = await tempAppDir();
    const adapterFetch = vi.fn(async () => RAW);
    try {
      const base = makeConfig().sources[0]!;
      const config = makeConfig({
        sources: [
          {
            ...base,
            license: 'commercial_api',
            requiresAuthorization: true,
            requiresUserKey: true,
            allowsDownload: false,
          },
        ],
      });
      const collector = new MaterialsCollector({
        config,
        adapters: [
          makeAdapter(
            {
              license: 'commercial_api',
              requiresAuthorization: true,
              requiresUserKey: true,
              allowsDownload: false,
            },
            adapterFetch,
          ),
        ],
        appDir,
        now: () => NOW,
      });
      let error = await catchMdesk(
        collector.collect({
          sourceId: SOURCE,
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
        }),
      );
      expect(error.code).toBe(MATERIAL_SOURCE_DENIED);
      error = await catchMdesk(
        collector.collect({
          sourceId: SOURCE,
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
          authorization: { confirmed: true },
        }),
      );
      expect(error.code).toBe(MATERIAL_SOURCE_DENIED);
      expect(adapterFetch).toHaveBeenCalledTimes(0);

      await collector.collect({
        sourceId: SOURCE,
        query: { keyword: 'x', limit: 1 },
        actor: 'tester',
        purpose: 'test',
        authorization: { confirmed: true },
        apiKey: 'sk-supersecretvalue1234567890',
      });
      expect(adapterFetch).toHaveBeenCalledTimes(1);

      error = await catchMdesk(
        collector.collect({
          sourceId: SOURCE,
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
          authorization: { confirmed: true },
          apiKey: 'sk-supersecretvalue1234567890',
          download: true,
        }),
      );
      expect(error.code).toBe(MATERIAL_SOURCE_DENIED);
      expect(adapterFetch).toHaveBeenCalledTimes(1);
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).not.toContain('sk-supersecretvalue1234567890');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('速率限制', () => {
  it('令牌桶分钟额度耗尽后返回退避时间，时间推进后恢复', () => {
    const bucket = new TokenBucket({ perMinute: 2, daily: 10 }, NOW);
    expect(bucket.consume(NOW).allowed).toBe(true);
    expect(bucket.consume(NOW).allowed).toBe(true);
    const denied = bucket.consume(NOW);
    expect(denied).toMatchObject({ allowed: false, reason: 'per_minute' });
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    const later = new Date(NOW.getTime() + 61_000);
    expect(bucket.consume(later).allowed).toBe(true);
  });

  it('每日额度耗尽后拒绝，跨日恢复', () => {
    const bucket = new TokenBucket({ perMinute: 100, daily: 1 }, NOW);
    expect(bucket.consume(NOW).allowed).toBe(true);
    expect(bucket.consume(NOW)).toMatchObject({ allowed: false, reason: 'daily' });
    const tomorrow = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 1, 0, 0, 1);
    expect(bucket.consume(tomorrow).allowed).toBe(true);
  });

  it('采集超限返回 MD_MATERIAL_RATE_LIMITED 并记录 failure', async () => {
    const appDir = await tempAppDir();
    const adapterFetch = vi.fn(async () => RAW);
    try {
      const config = makeConfig();
      config.sources[0]!.rateLimit = { perMinute: 1, daily: 10 };
      const collector = new MaterialsCollector({
        config,
        adapters: [makeAdapter({}, adapterFetch)],
        appDir,
        now: () => NOW,
      });
      await collector.collect({
        sourceId: SOURCE,
        query: { keyword: 'x', limit: 1 },
        actor: 'tester',
        purpose: 'test',
      });
      const error = await catchMdesk(
        collector.collect({
          sourceId: SOURCE,
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
        }),
      );
      expect(error.code).toBe(MATERIAL_RATE_LIMITED);
      const audit = await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8');
      expect(audit).toContain(MATERIAL_RATE_LIMITED);
      expect(adapterFetch).toHaveBeenCalledTimes(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('并发受限：Semaphore 串行执行', async () => {
    const semaphore = new Semaphore(1);
    let active = 0;
    let maxActive = 0;
    const work = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
    };
    await Promise.all([semaphore.run(work), semaphore.run(work), semaphore.run(work)]);
    expect(maxActive).toBe(1);
  });
});

describe('审计与合规拒绝', () => {
  it('审计字段完整且 URL/actor/purpose 脱敏，不含正文/密钥', async () => {
    const appDir = await tempAppDir();
    try {
      const collector = new MaterialsCollector({
        config: makeConfig(),
        adapters: [makeAdapter()],
        appDir,
        now: () => NOW,
      });
      const secretUrl =
        'https://example.com/a?token=abc123&api_key=sk-supersecretvalue1234567890&q=ok';
      await collector.collect({
        sourceId: SOURCE,
        query: { url: secretUrl, limit: 1 },
        actor: `${homedir()}\\user`,
        purpose: 'Bearer abc.def.ghi 选题 sk-supersecretvalue1234567890',
      });
      const line = (
        await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8')
      ).trim();
      const record = JSON.parse(line) as Record<string, unknown>;
      expect(Object.keys(record).sort()).toEqual(
        [
          'actor',
          'authorization',
          'error_code',
          'license',
          'purpose',
          'result',
          'source_id',
          'ts',
          'url',
        ].sort(),
      );
      expect(record['result']).toBe('success');
      expect(record['error_code']).toBeNull();
      expect(record['license']).toBe('public');
      expect(record['authorization']).toBe('not_required');
      expect(line).not.toContain('sk-supersecretvalue1234567890');
      expect(line).not.toContain('abc123');
      expect(line).not.toContain('Bearer abc.def.ghi');
      expect(line).not.toContain(homedir());
      expect(line).not.toContain('正文');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('审计 URL 去除 userinfo/fragment，token/key 查询变体全脱敏', async () => {
    const appDir = await tempAppDir();
    try {
      const collector = new MaterialsCollector({
        config: makeConfig(),
        adapters: [makeAdapter()],
        appDir,
        now: () => NOW,
      });
      const secretUrl =
        'https://user:pass@example.com/a?access_token=AAA111&api-key=BBB222&token=CCC333&safe=ok#frag-secret';
      await collector.collect({
        sourceId: SOURCE,
        query: { url: secretUrl, limit: 1 },
        actor: 'tester',
        purpose: 'test',
      });
      const line = (
        await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8')
      ).trim();
      const record = JSON.parse(line) as { url: string };
      expect(record.url).not.toContain('user');
      expect(record.url).not.toContain('pass');
      expect(record.url).not.toContain('AAA111');
      expect(record.url).not.toContain('BBB222');
      expect(record.url).not.toContain('CCC333');
      expect(record.url).not.toContain('frag-secret');
      expect(record.url).toContain('safe=ok');
      expect(record.url).toContain('access_token=***');
      expect(record.url).toContain('api-key=***');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('适配器失败也记录审计', async () => {
    const appDir = await tempAppDir();
    try {
      const collector = new MaterialsCollector({
        config: makeConfig(),
        adapters: [
          makeAdapter({}, async () => {
            throw new Error('network failed');
          }),
        ],
        appDir,
        now: () => NOW,
      });
      const error = await catchMdesk(
        collector.collect({
          sourceId: SOURCE,
          query: { keyword: 'x', limit: 1 },
          actor: 'tester',
          purpose: 'test',
        }),
      );
      expect(error.code).toBe(MATERIAL_FETCH_FAILED);
      const records = (
        await readFile(join(appDir, 'logs', 'materials-audit.jsonl'), 'utf8')
      )
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(records.at(-1)).toMatchObject({
        result: 'failure',
        error_code: MATERIAL_FETCH_FAILED,
      });
      expect(JSON.stringify(records.at(-1))).not.toContain('network failed');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('禁止能力适配器在注册时明确拒绝', () => {
    const appDir = '/tmp/not-used';
    const forbiddenField = {
      ...makeAdapter(),
      loginBypass: () => undefined,
    } as unknown as MaterialSourceAdapter;
    expect(
      () =>
        new MaterialsCollector({
          config: makeConfig(),
          adapters: [forbiddenField],
          appDir,
        }),
    ).toThrow(/禁止能力/);

    const forbiddenCapability = {
      ...makeAdapter(),
      capabilities: ['drm'],
    } as unknown as MaterialSourceAdapter;
    expect(
      () =>
        new MaterialsCollector({
          config: makeConfig(),
          adapters: [forbiddenCapability],
          appDir,
        }),
    ).toThrow(/未允许的能力/);
  });
});

describe('素材库骨架与 ID', () => {
  it('只创建 public_pool/materials/{items,assets,cache}', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-materials-root-'));
    try {
      await ensureMaterialsSkeleton(root);
      for (const sub of ['items', 'assets', 'cache']) {
        expect(existsSync(join(root, 'public_pool', 'materials', sub))).toBe(true);
      }
      const id = createMaterialId('https://example.com/a', 'a'.repeat(64));
      expect(id).toMatch(/^m_[a-f0-9]{8}$/);
      expect(materialItemPath(root, id)).toBe(
        join(root, 'public_pool', 'materials', 'items', `${id}.json`),
      );
      expect(() => materialItemPath(root, '../escape')).toThrow(MdeskError);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('public_pool/materials 根或 items 为 junction 时拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-materials-link-'));
    try {
      await mkdir(join(root, 'public_pool'), { recursive: true });
      await mkdir(join(root, 'workspaces', 'acc_b'), { recursive: true });
      await symlink(
        join(root, 'workspaces', 'acc_b'),
        join(root, 'public_pool', 'materials'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      let linkError: unknown;
      try {
        materialItemPath(root, 'm_12345678');
      } catch (error) {
        linkError = error;
      }
      expect(linkError).toMatchObject({ code: 'MD_PATH_ESCAPE' });
      await expect(ensureMaterialsSkeleton(root)).rejects.toMatchObject({
        code: 'MD_PATH_ESCAPE',
      });
      expect(existsSync(join(root, 'workspaces', 'acc_b', 'items'))).toBe(false);
      await rm(join(root, 'public_pool', 'materials'), { recursive: true, force: true });
      await mkdir(join(root, 'public_pool', 'materials'), { recursive: true });
      await symlink(
        join(root, 'workspaces', 'acc_b'),
        join(root, 'public_pool', 'materials', 'items'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      let itemsLinkError: unknown;
      try {
        materialItemPath(root, 'm_12345678');
      } catch (error) {
        itemsLinkError = error;
      }
      expect(itemsLinkError).toMatchObject({ code: 'MD_PATH_ESCAPE' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('材料 ID 去重公式稳定', () => {
    expect(createMaterialId('https://example.com/a', 'b'.repeat(64))).toBe(
      createMaterialId('https://example.com/a', 'b'.repeat(64)),
    );
    expect(createMaterialId('https://example.com/a', 'b'.repeat(64))).not.toBe(
      createMaterialId('https://example.com/b', 'b'.repeat(64)),
    );
  });
});