import { z } from 'zod';
import { MaterialsRateLimiter } from '@mediadesk/materials';
import { MdeskError, isMdeskError } from '@mediadesk/core';
import {
  radarError,
  RADAR_DISABLED,
  RADAR_FETCH_FAILED,
  RADAR_RATE_LIMITED,
  RADAR_SOURCE_DENIED,
  RADAR_SOURCE_UNAVAILABLE,
} from './errors.js';
import { appendRadarAudit, type RadarAuditOptions } from './audit.js';
import { findRadarSource, isRadarDisabled } from './whitelist.js';
import { RadarStore } from './store.js';
import type {
  RadarAdapterQuery,
  RadarCollectOptions,
  RadarCollectResult,
  RadarConfig,
  RadarFilter,
  RadarSearchResult,
  RadarSourceAdapter,
  RadarTopic,
  ShortlistOptions,
} from './types.js';

const querySchema = z
  .object({
    keyword: z.string().min(1).max(200).optional(),
    url: z.string().regex(/^https?:\/\/[^\s]+$/).optional(),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();

export interface RadarServiceOptions extends RadarAuditOptions {
  root: string;
  config: RadarConfig;
  adapters: readonly RadarSourceAdapter[];
  store?: RadarStore;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

function queryError(error: z.ZodError): MdeskError {
  return new MdeskError('MD_SCHEMA_INVALID', '雷达查询参数非法', {
    remediation: 'keyword/url 可选，limit 1–50',
    details: {
      issues: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    },
  });
}

export class RadarService {
  private readonly store: RadarStore;
  private readonly adapters = new Map<string, RadarSourceAdapter>();
  private readonly rateLimiter = new MaterialsRateLimiter();

  constructor(private readonly options: RadarServiceOptions) {
    this.store = options.store ?? new RadarStore({
      root: options.root,
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    for (const adapter of options.adapters) {
      if (this.adapters.has(adapter.id)) {
        throw new MdeskError('MD_CFG_INVALID', `雷达源适配器重复: ${adapter.id}`, {
          exitCode: 3,
          remediation: '每个源仅注册一个适配器',
        });
      }
      this.adapters.set(adapter.id, adapter);
    }
  }

  async collect(options: RadarCollectOptions): Promise<RadarCollectResult> {
    const env = this.options.env ?? process.env;
    const source = findRadarSource(this.options.config, options.sourceId);
    const license = source?.license ?? 'unknown';
    const auditBase = {
      actor: options.actor,
      source_id: options.sourceId,
      url: options.query.url ?? null,
      purpose: options.purpose,
      license,
    };

    if (isRadarDisabled(this.options.config, env)) {
      await appendRadarAudit(
        { ...auditBase, result: 'disabled', error_code: RADAR_DISABLED },
        this.options,
      );
      throw radarError(RADAR_DISABLED, '雷达采集已关闭', {
        remediation: '移除 MEDIADESK_RADAR_DISABLED=1 或开启 radar.enabled',
      });
    }
    if (source === undefined || !source.enabled) {
      await appendRadarAudit(
        { ...auditBase, result: 'denied', error_code: RADAR_SOURCE_DENIED },
        this.options,
      );
      throw radarError(RADAR_SOURCE_DENIED, '雷达源未登记或已关闭', {
        remediation: '仅在 config/radar_sources.json 登记已评审源',
        details: { sourceId: options.sourceId },
      });
    }
    const adapter = this.adapters.get(source.id);
    if (adapter === undefined || adapter.sourceKind !== source.sourceKind) {
      await appendRadarAudit(
        { ...auditBase, result: 'denied', error_code: RADAR_SOURCE_DENIED },
        this.options,
      );
      throw radarError(RADAR_SOURCE_DENIED, '雷达源缺少匹配适配器', {
        remediation: '提供与白名单 source_kind 匹配的只读适配器',
        details: { sourceId: source.id },
      });
    }
    if (source.requiresUserKey && (options.apiKey === undefined || options.apiKey.trim().length === 0)) {
      await appendRadarAudit(
        { ...auditBase, result: 'denied', error_code: RADAR_SOURCE_DENIED },
        this.options,
      );
      throw radarError(RADAR_SOURCE_DENIED, '雷达源需要用户 API key', {
        remediation: '通过安全的环境变量提供用户 key',
        details: { sourceId: source.id, reason: 'api_key_required' },
      });
    }
    const queryResult = querySchema.safeParse(options.query);
    if (!queryResult.success) {
      await appendRadarAudit(
        { ...auditBase, result: 'failure', error_code: 'MD_SCHEMA_INVALID' },
        this.options,
      );
      throw queryError(queryResult.error);
    }
    const now = this.options.now?.() ?? new Date();
    const decision = this.rateLimiter.consume(source.id, source.rateLimit, now);
    if (!decision.allowed) {
      await appendRadarAudit(
        { ...auditBase, result: 'failure', error_code: RADAR_RATE_LIMITED },
        this.options,
      );
      throw radarError(RADAR_RATE_LIMITED, '雷达源触发速率限制', {
        remediation: `等待 ${decision.retryAfterMs ?? 60_000}ms 后重试`,
        details: {
          sourceId: source.id,
          reason: decision.reason,
          retry_after_ms: decision.retryAfterMs ?? 60_000,
        },
      });
    }
    let rawItems;
    try {
      rawItems = await adapter.fetch(queryResult.data as RadarAdapterQuery, {
        actor: options.actor,
        purpose: options.purpose,
        now,
        env,
        metadataOnly: true,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch (error) {
      const normalized = isMdeskError(error) ? error : undefined;
      const unavailable =
        normalized?.code === RADAR_FETCH_FAILED &&
        normalized.details !== null &&
        typeof normalized.details === 'object' &&
        (normalized.details as { reason?: unknown }).reason === 'commercial_skeleton';
      await appendRadarAudit(
        {
          ...auditBase,
          result: unavailable ? 'unavailable' : 'failure',
          error_code: unavailable ? RADAR_SOURCE_UNAVAILABLE : RADAR_FETCH_FAILED,
        },
        this.options,
      );
      if (unavailable) {
        throw radarError(RADAR_SOURCE_UNAVAILABLE, '雷达源不可用', {
          cause: error,
          remediation: '配置商业 API key/ToS 或改用用户导入',
          details: { sourceId: source.id, reason: 'commercial_skeleton' },
        });
      }
      if (normalized !== undefined) {
        throw normalized;
      }
      throw radarError(RADAR_FETCH_FAILED, '雷达源采集失败', {
        cause: error,
        remediation: '检查源可用性/许可后重试',
        details: { sourceId: source.id },
      });
    }
    const items = [];
    let duplicates = 0;
    for (const raw of rawItems) {
      try {
        const saved = await this.store.save(raw, source);
        if (saved.duplicate) {
          duplicates += 1;
        } else {
          items.push(saved.item);
        }
      } catch (error) {
        const normalized = isMdeskError(error)
          ? error
          : radarError(RADAR_FETCH_FAILED, '雷达条目入库失败', {
              cause: error,
              remediation: '检查条目 URL/字段/许可后重试',
              details: { sourceId: source.id },
            });
        await appendRadarAudit(
          {
            ...auditBase,
            result: 'failure',
            error_code: normalized.code,
          },
          this.options,
        );
        throw normalized;
      }
    }
    await appendRadarAudit(
      { ...auditBase, result: 'success', error_code: null },
      this.options,
    );
    return { sourceId: source.id, collected: items.length, duplicates, items };
  }

  async search(filter: RadarFilter = {}): Promise<RadarSearchResult> {
    return this.store.search({
      ...filter,
      lowFanThreshold: filter.lowFanThreshold ?? this.options.config.lowFanThreshold,
    });
  }

  /** 读取单个雷达条目（供「留作参考」等复用）。 */
  async get(radarItemId: string): Promise<import('@mediadesk/core').RadarItem> {
    return this.store.get(radarItemId);
  }

  async shortlist(options: ShortlistOptions): Promise<RadarTopic> {
    return this.store.shortlist({
      ...options,
      ...(options.now === undefined && this.options.now !== undefined
        ? { now: this.options.now }
        : {}),
    });
  }

  async listTopics(accountId: string): Promise<RadarTopic[]> {
    return this.store.listTopics(accountId);
  }

  async removeTopic(accountId: string, topicId: string): Promise<{ topicId: string; removed: true }> {
    return this.store.removeTopic(accountId, topicId);
  }

  getConfig(): RadarConfig {
    return this.options.config;
  }
}