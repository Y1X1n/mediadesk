import {
  createMaterialsRuntime,
  type MaterialLicense,
  type MaterialSourceKind,
} from '@mediadesk/materials';
import { MdeskError } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

const MATERIAL_LICENSES = new Set<MaterialLicense>([
  'public_domain',
  'licensed_api',
  'user_owned',
  'user_authorized',
  'unknown',
]);

interface MaterialsFetchFlags {
  source: string;
  keyword: string | undefined;
  url: string | undefined;
  limit: number;
  account: string | undefined;
  config: string | undefined;
  fixture: string | undefined;
}

const materialsFetchFlags: MaterialsFetchFlags = {
  source: '',
  keyword: undefined,
  url: undefined,
  limit: 10,
  account: undefined,
  config: undefined,
  fixture: undefined,
};

function mapLicense(
  adapterLicense: 'public' | 'commercial_api' | 'user_authorized' | 'unknown',
  rawLicense: string | undefined,
): MaterialLicense {
  if (rawLicense !== undefined && MATERIAL_LICENSES.has(rawLicense as MaterialLicense)) {
    return rawLicense as MaterialLicense;
  }
  if (adapterLicense === 'public') {
    return 'public_domain';
  }
  if (adapterLicense === 'commercial_api') {
    return 'licensed_api';
  }
  if (adapterLicense === 'user_authorized') {
    return 'user_authorized';
  }
  return 'unknown';
}

function mapSourceKind(sourceId: string, capabilities: readonly string[]): MaterialSourceKind {
  if (sourceId === 'user_export') {
    return 'user_export';
  }
  if (capabilities.includes('benchmark')) {
    return 'benchmark';
  }
  return 'hotspot';
}

export const command = defineCommand({
  path: ['materials', 'fetch'],
  summary: '从已登记元数据源采集素材并写入公海素材库（离线 fixture）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--source <id>', '白名单源 ID');
    cmd.option('--keyword <text>', '关键词');
    cmd.option('--url <url>', '精确 URL');
    cmd.option('--limit <n>', '数量上限 1–50', '10');
    cmd.option('--account <id>', '关联账号（可选）');
    cmd.option('--config <path>', 'materials_sources.json 路径');
    cmd.option('--fixture <path>', '公开 API 录制响应路径');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        source?: string;
        keyword?: string;
        url?: string;
        limit?: string;
        account?: string;
        config?: string;
        fixture?: string;
      };
      materialsFetchFlags.source = opts.source ?? '';
      materialsFetchFlags.keyword = opts.keyword;
      materialsFetchFlags.url = opts.url;
      materialsFetchFlags.limit = Number(opts.limit ?? 10);
      materialsFetchFlags.account = opts.account;
      materialsFetchFlags.config = opts.config;
      materialsFetchFlags.fixture = opts.fixture;
    });
  },
  async run(_argv, ctx) {
    if (
      !Number.isInteger(materialsFetchFlags.limit) ||
      materialsFetchFlags.limit < 1 ||
      materialsFetchFlags.limit > 50
    ) {
      throw new MdeskError('MD_SCHEMA_INVALID', 'limit 必须为 1–50 的整数', {
        details: { field: 'limit' },
      });
    }
    if (materialsFetchFlags.keyword === undefined && materialsFetchFlags.url === undefined) {
      throw new MdeskError('MD_SCHEMA_INVALID', '--keyword 与 --url 至少提供一个', {
        details: { field: 'query' },
      });
    }
    const runtime = await createMaterialsRuntime({
      root: ctx.root,
      env: ctx.env,
      ...(materialsFetchFlags.config === undefined
        ? {}
        : { configPath: materialsFetchFlags.config }),
      ...(materialsFetchFlags.fixture === undefined
        ? {}
        : { fixturePath: materialsFetchFlags.fixture }),
    });
    const source = runtime.config.sources.find(
      (candidate) => candidate.id === materialsFetchFlags.source,
    );
    if (source === undefined) {
      throw new MdeskError('MD_MATERIAL_SOURCE_DENIED', '数据源未登记', {
        exitCode: 1,
        details: { sourceId: materialsFetchFlags.source },
      });
    }
    const actor = ctx.env['USERNAME'] ?? ctx.env['USER'] ?? 'cli';
    const rawItems = await runtime.collector.collect({
      sourceId: source.id,
      query: {
        ...(materialsFetchFlags.keyword === undefined
          ? {}
          : { keyword: materialsFetchFlags.keyword }),
        ...(materialsFetchFlags.url === undefined ? {} : { url: materialsFetchFlags.url }),
        limit: materialsFetchFlags.limit,
      },
      actor,
      purpose: 'metadata_fetch',
    });
    const saved = [];
    let duplicates = 0;
    for (const raw of rawItems) {
      const result = await runtime.store.save({
        sourceId: source.id,
        sourceKind: mapSourceKind(source.id, source.capabilities),
        license: mapLicense(source.license, raw.license),
        ...(materialsFetchFlags.account === undefined
          ? {}
          : { accountId: materialsFetchFlags.account }),
        ...(raw.canonical_url === undefined ? {} : { canonicalUrl: raw.canonical_url }),
        title: raw.title,
        summary: raw.summary,
        ...(raw.content_hash === undefined ? {} : { contentHash: raw.content_hash }),
        ...(raw.captured_at === undefined ? {} : { capturedAt: raw.captured_at }),
        ...(raw.tags === undefined ? {} : { tags: raw.tags }),
      });
      if (result.duplicate) {
        duplicates += 1;
      }
      saved.push({
        materialId: result.item.material_id,
        duplicate: result.duplicate,
        refreshed: result.refreshed,
        title: result.item.title,
        license: result.item.license,
        status: result.item.status,
      });
    }
    return {
      data: {
        sourceId: source.id,
        fetched: rawItems.length,
        duplicates,
        saved,
      },
      human: `已采集 ${rawItems.length} 条元数据，写入 ${saved.length} 条（重复 ${duplicates}）`,
    };
  },
});