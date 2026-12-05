import { resolveAppStateDir } from '@mediadesk/core';
import { createCommercialRadarSkeletonAdapter, createGitHubSearchAdapter, createRssAdapter, createUserImportAdapter, createYouTubeSearchAdapter } from './adapters.js';
import { loadRadarSourcesFile } from './whitelist.js';
import { RadarService } from './service.js';
import type { RadarSourceAdapter } from './types.js';

export interface RadarRuntimeOptions {
  root: string;
  configPath?: string;
  appDir?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  fixtures?: Partial<Record<string, unknown>>;
}

export interface RadarRuntime {
  service: RadarService;
  configPath: string;
  appDir: string;
  adapters: RadarSourceAdapter[];
}

export function defaultRadarConfigPath(root: string): string {
  return `${root}/config/radar_sources.json`;
}

/** 构建离线雷达运行时：所有源只读 fixture；商业源仅注册默认关闭骨架。 */
export async function createRadarRuntime(options: RadarRuntimeOptions): Promise<RadarRuntime> {
  const env = options.env ?? process.env;
  const configPath =
    options.configPath ??
    env['MEDIADESK_RADAR_SOURCES'] ??
    defaultRadarConfigPath(options.root);
  const config = await loadRadarSourcesFile(configPath);
  const adapters: RadarSourceAdapter[] = [];
  for (const source of config.sources) {
    if (source.sourceKind === 'youtube') {
      adapters.push(createYouTubeSearchAdapter({ id: source.id, license: source.license, rateLimit: source.rateLimit, fixture: options.fixtures?.[source.id] }));
    } else if (source.sourceKind === 'github') {
      adapters.push(createGitHubSearchAdapter({ id: source.id, license: source.license, rateLimit: source.rateLimit, fixture: options.fixtures?.[source.id] }));
    } else if (source.sourceKind === 'rss') {
      adapters.push(createRssAdapter({ id: source.id, license: source.license, rateLimit: source.rateLimit, fixture: options.fixtures?.[source.id] }));
    } else if (source.sourceKind === 'user_import') {
      adapters.push(createUserImportAdapter({ id: source.id, license: source.license, rateLimit: source.rateLimit, fixture: options.fixtures?.[source.id] }));
    } else {
      adapters.push(createCommercialRadarSkeletonAdapter({
        id: source.id,
        apiKeyEnv: `${source.id.toUpperCase()}_API_KEY`,
        termsUrl: `config/radar_sources.json#${source.id}`,
      }));
    }
  }
  const appDir = options.appDir ?? resolveAppStateDir({ env });
  const service = new RadarService({
    root: options.root,
    config,
    adapters,
    appDir,
    env,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  return { service, configPath, appDir, adapters };
}
