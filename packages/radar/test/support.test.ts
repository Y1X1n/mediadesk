import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RADAR_SOURCE_DENIED,
  RadarService,
  RadarStore,
  appendRadarAudit,
  assertRadarSourceAllowed,
  createRadarRuntime,
  createUserImportAdapter,
  isRadarDisabled,
  loadRadarSourcesFile,
  parseRadarSources,
} from '../src/index.js';

const NOW = () => new Date('2026-01-02T03:04:05.000Z');

async function tempDirs(): Promise<{ root: string; appDir: string }> {
  return {
    root: await mkdtemp(join(tmpdir(), 'mdesk-radar-support-')),
    appDir: await mkdtemp(join(tmpdir(), 'mdesk-radar-support-app-')),
  };
}

describe('雷达配置、审计、runtime 与 TTL', () => {
  it('示例配置可加载；非法配置/未登记源拒绝；关闭开关生效', async () => {
    const example = await readFile(
      new URL('../../../config/radar_sources.example.json', import.meta.url),
      'utf8',
    );
    const config = parseRadarSources(JSON.parse(example) as unknown);
    expect(config.sources.map((source) => source.id)).toContain('user_import');
    expect(config.lowFanThreshold).toBe(5_000);
    expect(config.sources.find((source) => source.id === 'youtube_search')?.license).toBe(
      'licensed_api',
    );
    expect(config.sources.find((source) => source.id === 'github_search')?.license).toBe(
      'licensed_api',
    );
    expect(config.sources.find((source) => source.id === 'ai_rss')?.license).toBe('unknown');
    expect(() =>
      parseRadarSources({
        schema_version: 1,
        radar: {
          sources: [
            {
              id: 'youtube_bad',
              source_kind: 'youtube',
              license: 'public_domain',
              rate_limit: { per_minute: 1, daily: 1 },
            },
          ],
        },
      }),
    ).toThrow(expect.objectContaining({ code: 'MD_RADAR_CONFIG' }));
    expect(isRadarDisabled(config, {})).toBe(false);
    expect(isRadarDisabled(config, { MEDIADESK_RADAR_DISABLED: '1' })).toBe(true);
    expect(assertRadarSourceAllowed(config, 'user_import').sourceKind).toBe('user_import');
    expect(() => assertRadarSourceAllowed(config, 'missing')).toThrow(
      expect.objectContaining({ code: RADAR_SOURCE_DENIED }),
    );

    const dir = await mkdtemp(join(tmpdir(), 'mdesk-radar-config-'));
    try {
      const path = join(dir, 'radar.json');
      await writeFile(path, example, 'utf8');
      expect((await loadRadarSourcesFile(path)).enabled).toBe(true);
      await writeFile(path, '{bad', 'utf8');
      await expect(loadRadarSourcesFile(path)).rejects.toMatchObject({ code: 'MD_RADAR_CONFIG' });
      await writeFile(path, JSON.stringify({ schema_version: 1, radar: { sources: [{ id: 'Bad id' }] } }), 'utf8');
      await expect(loadRadarSourcesFile(path)).rejects.toMatchObject({ code: 'MD_RADAR_CONFIG' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('审计只记录元数据，URL 凭据/敏感 query 被脱敏', async () => {
    const { appDir } = await tempDirs();
    try {
      const record = await appendRadarAudit(
        {
          actor: 'tester',
          source_id: 'youtube_search',
          url: 'https://user:pass@example.com/video?token=secret-token&x=1#frag',
          purpose: 'test',
          license: 'licensed_api',
          result: 'success',
          error_code: null,
        },
        { appDir, now: NOW },
      );
      expect(record.url).not.toContain('user');
      expect(record.url).not.toContain('secret-token');
      expect(record.url).toContain('***');
      expect(record.ts).toBe('2026-01-02T03:04:05.000Z');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('runtime 支持四类源与商业骨架', async () => {
    const { root, appDir } = await tempDirs();
    try {
      await (await import('node:fs/promises')).mkdir(join(root, 'config'), { recursive: true });
      const configPath = join(root, 'config', 'radar_sources.json');
      await writeFile(
        configPath,
        JSON.stringify({
          schema_version: 1,
          radar: {
            enabled: true,
            low_fan_threshold: 1000,
            sources: [
              { id: 'youtube_search', source_kind: 'youtube', license: 'licensed_api', rate_limit: { per_minute: 30, daily: 100 } },
              { id: 'github_search', source_kind: 'github', license: 'licensed_api', rate_limit: { per_minute: 30, daily: 100 } },
              { id: 'ai_rss', source_kind: 'rss', license: 'unknown', rate_limit: { per_minute: 30, daily: 100 } },
              { id: 'user_import', source_kind: 'user_import', license: 'user_authorized', rate_limit: { per_minute: 30, daily: 100 } },
              { id: 'commercial_api_example', enabled: false, source_kind: 'commercial_api', license: 'licensed_api', rate_limit: { per_minute: 30, daily: 100 }, requires_user_key: true },
            ],
          },
        }),
        'utf8',
      );
      const runtime = await createRadarRuntime({
        root,
        appDir,
        configPath,
        now: NOW,
        env: {},
        fixtures: {
          youtube_search: [{ url: 'https://example.com/yt', title: 'YT', followers: 10, likes: 1 }],
          github_search: { items: [{ html_url: 'https://github.com/x/y', name: 'GH', stargazers_count: 2 }] },
          ai_rss: { items: [{ title: 'RSS', link: 'https://example.com/rss' }] },
          user_import: [{ url: 'https://example.com/ui', title: 'UI' }],
        },
      });
      expect(runtime.adapters).toHaveLength(5);
      expect(runtime.adapters.find((adapter) => adapter.id === 'commercial_api_example')?.sourceKind).toBe('commercial_api');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('runtime 从配置/注入 fixture 构建并可入库', async () => {
    const { root, appDir } = await tempDirs();
    try {
      await (await import('node:fs/promises')).mkdir(join(root, 'config'), { recursive: true });
      const configPath = join(root, 'config', 'radar_sources.json');
      await writeFile(
        configPath,
        JSON.stringify({
          schema_version: 1,
          radar: {
            enabled: true,
            low_fan_threshold: 1000,
            sources: [
              {
                id: 'user_import',
                source_kind: 'user_import',
                license: 'user_authorized',
                rate_limit: { per_minute: 30, daily: 100 },
              },
            ],
          },
        }),
        'utf8',
      );
      const runtime = await createRadarRuntime({
        root,
        appDir,
        configPath,
        now: NOW,
        env: {},
        fixtures: {
          user_import: [
            { url: 'https://example.com/runtime', title: 'Runtime 选题', likes: 10, followers: 200 },
          ],
        },
      });
      const result = await runtime.service.collect({
        sourceId: 'user_import',
        query: { limit: 5 },
        actor: 'tester',
        purpose: 'runtime',
      });
      expect(result.collected).toBe(1);
      expect((await runtime.service.search({ lowFanOnly: true })).total).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('TTL 过滤/包含过期；服务缺少 key 与非法 query 有稳定错误', async () => {
    const { root, appDir } = await tempDirs();
    let clock = new Date('2026-01-02T00:00:00.000Z');
    try {
      const store = new RadarStore({ root, now: () => clock, ttlMs: 1 });
      const config = parseRadarSources({
        schema_version: 1,
        radar: {
          enabled: true,
          sources: [
            { id: 'user_import', source_kind: 'user_import', license: 'user_authorized', rate_limit: { per_minute: 30, daily: 100 } },
          ],
        },
      });
      const service = new RadarService({
        root,
        appDir,
        config,
        store,
        now: () => clock,
        env: {},
        adapters: [createUserImportAdapter({ fixture: [{ url: 'https://example.com/ttl', title: 'TTL', likes: 1, followers: 10 }] })],
      });
      await service.collect({ sourceId: 'user_import', query: { limit: 1 }, actor: 'tester', purpose: 'ttl' });
      expect((await service.search()).total).toBe(1);
      clock = new Date('2026-01-02T00:00:01.000Z');
      const expiredOnly = await service.search();
      expect(expiredOnly.total).toBe(0);
      expect(expiredOnly.emptyReason).toContain('全部过期');
      expect((await service.search({ includeExpired: true })).total).toBe(1);
      const refreshed = await service.collect({ sourceId: 'user_import', query: { limit: 1 }, actor: 'tester', purpose: 'ttl' });
      expect(refreshed.duplicates).toBe(1);
      expect((await service.search()).total).toBe(1);
      expect((await service.search({ keyword: '不存在' })).emptyReason).toContain(
        '没有符合筛选',
      );

      const commercialConfig = parseRadarSources({
        schema_version: 1,
        radar: {
          enabled: true,
          sources: [
            { id: 'commercial_api_example', enabled: true, source_kind: 'commercial_api', license: 'licensed_api', rate_limit: { per_minute: 30, daily: 100 }, requires_user_key: true },
          ],
        },
      });
      const commercial = new RadarService({
        root,
        appDir,
        config: commercialConfig,
        now: () => clock,
        env: {},
        adapters: [],
      });
      const missingKey = await commercial.collect({
        sourceId: 'commercial_api_example',
        query: { limit: 1 },
        actor: 'tester',
        purpose: 'test',
      }).catch((caught: unknown) => caught);
      expect(missingKey).toMatchObject({ code: RADAR_SOURCE_DENIED });
      const invalidQuery = await service.collect({
        sourceId: 'user_import',
        query: { limit: 0 },
        actor: 'tester',
        purpose: 'test',
      }).catch((caught: unknown) => caught);
      expect(invalidQuery).toMatchObject({ code: 'MD_SCHEMA_INVALID' });

      const limitedConfig = parseRadarSources({
        schema_version: 1,
        radar: {
          enabled: true,
          sources: [
            { id: 'user_import', source_kind: 'user_import', license: 'user_authorized', rate_limit: { per_minute: 1, daily: 1 } },
          ],
        },
      });
      const limited = new RadarService({
        root,
        appDir,
        config: limitedConfig,
        now: () => clock,
        env: {},
        adapters: [createUserImportAdapter({ fixture: [{ url: 'https://example.com/rl', title: 'RL' }] })],
      });
      await limited.collect({ sourceId: 'user_import', query: { limit: 1 }, actor: 'tester', purpose: 'rate' });
      const rateLimited = await limited.collect({ sourceId: 'user_import', query: { limit: 1 }, actor: 'tester', purpose: 'rate' }).catch((caught: unknown) => caught);
      expect(rateLimited).toMatchObject({ code: 'MD_RADAR_RATE_LIMITED' });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
