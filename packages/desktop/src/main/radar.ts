import { access } from 'node:fs/promises';
import type { RadarItem } from '@mediadesk/core';
import { readFile } from 'node:fs/promises';
import {
  RadarService,
  defaultRadarConfigPath,
  SUPPORTED_REFERENCE_SOURCES,
  importReferences,
  loadRadarSourcesFile,
  saveReference,
  radarItemsToCsv,
  type ImportReferencesResult,
  type RadarConfig,
  type RadarFilter,
  type RadarSourceConfig,
} from '@mediadesk/radar';
import type {
  RadarConfigDto,
  RadarImportResultDto,
  RadarFilterInput,
  RadarItemDto,
  RadarSearchDto,
  RadarSourceStatusDto,
  RadarTopicDto,
} from '../shared/ipc.js';

export const CSV_PAGE_SIZE = 100;

export interface RadarDataOptions {
  root: string;
  appDir?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

function emptyConfig(): RadarConfig {
  return { enabled: false, lowFanThreshold: 5_000, sources: [] };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function loadConfig(options: RadarDataOptions): Promise<{
  config: RadarConfig;
  error: { code: string; message: string } | null;
}> {
  const path =
    options.env?.['MEDIADESK_RADAR_SOURCES'] ?? defaultRadarConfigPath(options.root);
  if (!(await exists(path))) {
    return {
      config: emptyConfig(),
      error: { code: 'MD_RADAR_CONFIG', message: '未找到 config/radar_sources.json' },
    };
  }
  try {
    return { config: await loadRadarSourcesFile(path), error: null };
  } catch (error) {
    return {
      config: emptyConfig(),
      error: {
        code: 'MD_RADAR_CONFIG',
        message: error instanceof Error ? error.message : '雷达配置非法',
      },
    };
  }
}

function sourceStatus(source: RadarSourceConfig): RadarSourceStatusDto {
  let status: RadarSourceStatusDto['status'];
  let note: string | null = null;
  if (source.sourceKind === 'commercial_api') {
    status = 'commercial_disabled';
    note = '商业 API 仅骨架，未购买/未接入';
  } else if (!source.enabled) {
    status = 'disabled';
    note = '源已关闭';
  } else if (source.requiresUserKey) {
    status = 'needs_key';
    note = '需要用户 API key';
  } else {
    status = 'ready';
  }
  return {
    id: source.id,
    sourceKind: source.sourceKind,
    enabled: source.enabled,
    license: source.license,
    requiresUserKey: source.requiresUserKey,
    status,
    note,
  };
}

function toItemDto(item: RadarItem): RadarItemDto {
  return {
    radarItemId: item.radar_item_id,
    source: item.source,
    sourceKind: item.source_kind,
    form: item.form ?? null,
    url: item.url,
    author: item.author,
    title: item.title,
    excerpt: item.excerpt,
    followers: item.followers,
    fansUnknown: item.followers === null,
    likes: item.likes,
    saves: item.saves,
    plays: item.plays,
    likeFanRatio: item.like_fan_ratio,
    publishedAt: item.published_at ?? null,
    importedAt: item.imported_at,
    license: item.license,
    status: item.status,
    accountId: item.account_id ?? null,
  };
}

function toTopicDto(topic: {
  topic_id: string;
  radar_item_id: string;
  account_id: string;
  title: string;
  url: string;
  note: string;
  created_at: string;
}): RadarTopicDto {
  return {
    topicId: topic.topic_id,
    radarItemId: topic.radar_item_id,
    accountId: topic.account_id,
    title: topic.title,
    url: topic.url,
    note: topic.note,
    createdAt: topic.created_at,
  };
}

export class RadarData {
  private readonly service: RadarService;
  private readonly config: RadarConfig;
  private readonly configError: { code: string; message: string } | null;
  private readonly options: RadarDataOptions;

  private constructor(
    options: RadarDataOptions,
    config: RadarConfig,
    configError: { code: string; message: string } | null,
  ) {
    this.options = options;
    this.config = config;
    this.configError = configError;
    this.service = new RadarService({
      root: options.root,
      config,
      adapters: [],
      ...(options.appDir === undefined ? {} : { appDir: options.appDir }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  static async create(options: RadarDataOptions): Promise<RadarData> {
    const loaded = await loadConfig(options);
    return new RadarData(options, loaded.config, loaded.error);
  }

  configDto(): RadarConfigDto {
    return {
      enabled: this.config.enabled,
      lowFanThreshold: this.config.lowFanThreshold,
      sources: this.config.sources.map(sourceStatus),
      error: this.configError,
    };
  }

  async search(input: RadarFilterInput): Promise<RadarSearchDto> {
    const filter: RadarFilter = {};
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) {
        (filter as Record<string, unknown>)[key] = value;
      }
    }
    const result = await this.service.search(filter);
    const today = await this.service.search({ todayOnly: true, page: 1, pageSize: 1 });
    return {
      items: result.items.map(toItemDto),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      hasMore: result.hasMore,
      emptyReason: result.emptyReason,
      todayCount: today.total,
      lowFanThreshold: this.config.lowFanThreshold,
    };
  }

  async listTopics(accountId: string): Promise<RadarTopicDto[]> {
    return (await this.service.listTopics(accountId)).map(toTopicDto);
  }

  async addTopic(input: {
    accountId: string;
    radarItemId: string;
    note?: string | undefined;
  }): Promise<RadarTopicDto> {
    const topic = await this.service.shortlist({
      radarItemId: input.radarItemId,
      accountId: input.accountId,
      ...(input.note === undefined ? {} : { note: input.note }),
    });
    return toTopicDto(topic);
  }

  async removeTopic(accountId: string, topicId: string): Promise<{ topicId: string }> {
    return this.service.removeTopic(accountId, topicId);
  }

  /** F02 留作参考：把雷达条目写入 reference_item（幂等）。 */
  async keepReference(input: { accountId: string; radarItemId: string }): Promise<{ referenceId: string }> {
    const item = await this.service.get(input.radarItemId);
    const reference = await saveReference({
      root: this.options.root,
      accountId: input.accountId,
      source: item.source,
      canonicalUrl: item.url,
      author: item.author,
      title: item.title,
      publishedAt: item.published_at ?? null,
      metrics: {
        followers: item.followers,
        likes: item.likes,
        saves: item.saves,
        plays: item.plays,
      },
      license: item.license,
      usageScope: item.license === 'unknown' ? 'analysis_only' : 'internal_reference',
      ...(this.options.now === undefined ? {} : { now: this.options.now }),
    });
    return { referenceId: reference.reference_id };
  }
  /** F01 参考入库：读取用户选择文件（main 侧）并逐行导入。 */
  async importReferences(input: {
    accountId: string;
    filePath: string;
  }): Promise<RadarImportResultDto> {
    const content = await readFile(input.filePath, 'utf8');
    const result: ImportReferencesResult = await importReferences({
      root: this.options.root,
      content,
      accountId: input.accountId,
      // F01/#81：未登记源整行失败（合规），与 CLI 入口保持一致。
      allowedSources: SUPPORTED_REFERENCE_SOURCES,
      ...(this.options.now === undefined ? {} : { now: this.options.now }),
    });
    return result;
  }

  async exportCsv(
    input: RadarFilterInput,
  ): Promise<{ filename: string; content: string; rows: number; total: number; truncated: boolean }> {
    const filter: RadarFilter = { page: 1, pageSize: CSV_PAGE_SIZE };
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) {
        (filter as Record<string, unknown>)[key] = value;
      }
    }
    filter.page = 1;
    filter.pageSize = CSV_PAGE_SIZE;
    const result = await this.service.search(filter);
    const content = radarItemsToCsv(result.items);
    return {
      filename: `radar-${new Date().toISOString().slice(0, 10)}.csv`,
      content,
      rows: result.items.length,
      total: result.total,
      truncated: result.total > result.items.length,
    };
  }
}

