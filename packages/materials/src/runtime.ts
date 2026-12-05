import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveAppStateDir } from '@mediadesk/core';
import { MaterialsCollector } from './collector.js';
import { MaterialsStore } from './store.js';
import { loadMaterialsSourcesFile } from './whitelist.js';
import {
  createCommercialApiSkeletonAdapter,
  createPublicApiFixtureAdapter,
  createUserExportAdapter,
} from './sources/public-api-fixture.js';
import type { MaterialSourceAdapter, MaterialsConfig } from './types.js';

export interface MaterialsRuntimeOptions {
  root: string;
  configPath?: string;
  fixturePath?: string;
  appDir?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

export interface MaterialsRuntime {
  config: MaterialsConfig;
  configPath: string;
  fixturePath: string;
  collector: MaterialsCollector;
  store: MaterialsStore;
  appDir: string;
}

export function defaultMaterialsConfigPath(root: string): string {
  return join(root, 'config', 'materials_sources.json');
}

export function defaultPublicFixturePath(root: string): string {
  return join(root, 'config', 'public_api_fixture.json');
}

async function loadFixture(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch {
    return { items: [] };
  }
}

/**
 * 构建离线素材运行时：公开源读取本地 fixture，商业 API 仅注册默认关闭骨架；
 * 不包含任何登录/反爬/DRM/伪造 UA 适配器。
 */
export async function createMaterialsRuntime(
  options: MaterialsRuntimeOptions,
): Promise<MaterialsRuntime> {
  const env = options.env ?? process.env;
  const configPath =
    options.configPath ??
    env['MEDIADESK_MATERIALS_SOURCES'] ??
    defaultMaterialsConfigPath(options.root);
  const fixturePath =
    options.fixturePath ??
    env['MEDIADESK_PUBLIC_API_FIXTURE'] ??
    defaultPublicFixturePath(options.root);
  const config = await loadMaterialsSourcesFile(configPath);
  const adapters: MaterialSourceAdapter[] = [];
  for (const source of config.sources) {
    if (source.id === 'public_api_fixture') {
      adapters.push(
        createPublicApiFixtureAdapter({
          id: source.id,
          fixture: await loadFixture(fixturePath),
          license: source.license,
          rateLimit: source.rateLimit,
        }),
      );
      continue;
    }
    if (source.id === 'user_export') {
      // user_export 元数据由 MaterialsStore.importUserExport 写入；
      // 运行时只注册空适配器以通过白名单注册，fetch 返回空集，避免隐式读取。
      adapters.push(createUserExportAdapter([], source.rateLimit));
      continue;
    }
    if (source.requiresUserKey) {
      adapters.push(
        createCommercialApiSkeletonAdapter({
          id: source.id,
          apiKeyEnv: `${source.id.toUpperCase()}_API_KEY`,
          termsUrl: `config/materials_sources.json#${source.id}`,
        }),
      );
    }
  }
  const appDir = options.appDir ?? resolveAppStateDir({ env });
  const collector = new MaterialsCollector({
    config,
    adapters,
    appDir,
    env,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const store = new MaterialsStore({
    root: options.root,
    appDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  return { config, configPath, fixturePath, collector, store, appDir };
}