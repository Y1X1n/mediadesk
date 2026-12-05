import { MdeskError } from '@mediadesk/core';
import { z } from 'zod';
import {
  MATERIAL_FETCH_FAILED,
  MATERIAL_RATE_LIMITED,
  MATERIAL_SOURCE_DENIED,
  MATERIALS_DISABLED,
  materialError,
} from './errors.js';
import { appendMaterialsAudit, type MaterialsAuditOptions } from './audit.js';
import { MaterialsRateLimiter, Semaphore } from './rate-limit.js';
import type {
  AdapterCapability,
  MaterialQuery,
  MaterialSourceAdapter,
  MaterialsConfig,
  RawMaterial,
} from './types.js';
import { findSourceConfig, isMaterialsDisabled } from './whitelist.js';

const CAPABILITIES = new Set<AdapterCapability>(['hotspot', 'benchmark', 'metadata']);

const PROHIBITED_FIELDS = new Set([
  'login',
  'loginBypass',
  'bypassLogin',
  'drm',
  'captcha',
  'solveCaptcha',
  'stealth',
  'userAgent',
  'setUserAgent',
  'fingerprint',
  'hotlink',
  'referer',
  'antiBot',
  'proxyRotate',
]);

const querySchema = z
  .object({
    keyword: z.string().min(1).max(200).optional(),
    url: z.string().regex(/^https?:\/\/[^\s]+$/).optional(),
    limit: z.number().int().min(1).max(50),
  })
  .strict()
  .refine((query) => query.keyword !== undefined || query.url !== undefined, {
    message: 'keyword 或 url 至少提供一个',
  });

export interface CollectAuthorization {
  confirmed: boolean;
}

export interface CollectOptions {
  sourceId: string;
  query: MaterialQuery;
  actor: string;
  purpose: string;
  /** 显式授权；requiresAuthorization 源必须提供。 */
  authorization?: CollectAuthorization | string;
  /** 用户 API key；requiresUserKey 源必须提供；不会写入审计。 */
  apiKey?: string;
  /** true 表示请求下载；allowsDownload=false 的源必须拒绝。 */
  download?: boolean;
  signal?: AbortSignal;
}

function hasExplicitAuthorization(
  authorization: CollectAuthorization | string | undefined,
): boolean {
  if (authorization === undefined) {
    return false;
  }
  if (typeof authorization === 'string') {
    return authorization.trim().length > 0;
  }
  return authorization.confirmed === true;
}

export interface MaterialsCollectorOptions extends MaterialsAuditOptions {
  config: MaterialsConfig;
  adapters: readonly MaterialSourceAdapter[];
  env?: NodeJS.ProcessEnv;
  concurrency?: number;
}

function assertAdapterCompliant(adapter: MaterialSourceAdapter): void {
  const keys = Object.keys(adapter as unknown as Record<string, unknown>);
  const forbidden = keys.find((key) => PROHIBITED_FIELDS.has(key));
  if (forbidden !== undefined) {
    throw materialError(
      MATERIAL_SOURCE_DENIED,
      '数据源包含禁止能力',
      { sourceId: adapter.id, capability: forbidden },
      1,
      '移除登录绕过/DRM/验证码/反爬/伪造指纹等能力',
    );
  }
  for (const capability of adapter.capabilities) {
    if (!CAPABILITIES.has(capability)) {
      throw materialError(
        MATERIAL_SOURCE_DENIED,
        '数据源声明了未允许的能力',
        { sourceId: adapter.id, capability },
        1,
        '仅允许 hotspot/benchmark/metadata 元数据能力',
      );
    }
  }
  if (typeof adapter.fetch !== 'function') {
    throw materialError(
      MATERIAL_SOURCE_DENIED,
      '数据源缺少 fetch 实现',
      { sourceId: adapter.id },
      1,
      '提供只读元数据 fetch 适配器',
    );
  }
}

function queryError(error: z.ZodError): MdeskError {
  return new MdeskError('MD_SCHEMA_INVALID', '素材查询参数非法', {
    remediation: '提供 keyword 或 http(s) url，limit 1–50',
    details: {
      issues: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    },
  });
}

export class MaterialsCollector {
  private readonly adapters = new Map<string, MaterialSourceAdapter>();
  private readonly rateLimiter = new MaterialsRateLimiter();
  private readonly semaphore: Semaphore;

  constructor(private readonly options: MaterialsCollectorOptions) {
    for (const adapter of options.adapters) {
      assertAdapterCompliant(adapter);
      if (this.adapters.has(adapter.id)) {
        throw new MdeskError('MD_CFG_INVALID', `数据源重复注册: ${adapter.id}`, {
          exitCode: 3,
          remediation: '每个白名单源仅保留一个适配器',
        });
      }
      this.adapters.set(adapter.id, adapter);
    }
    this.semaphore = new Semaphore(options.concurrency ?? 1);
  }

  private auditBase(
    sourceId: string,
    query: MaterialQuery,
    actor: string,
    purpose: string,
    license: 'public' | 'commercial_api' | 'user_authorized' | 'unknown',
    authorization: 'not_required' | 'required' | 'denied',
  ): Omit<Parameters<typeof appendMaterialsAudit>[0], 'result' | 'error_code'> {
    return {
      actor,
      source_id: sourceId,
      url: query.url ?? null,
      purpose,
      license,
      authorization,
    };
  }

  async collect(options: CollectOptions): Promise<RawMaterial[]> {
    const queryResult = querySchema.safeParse(options.query);
    const source = findSourceConfig(this.options.config, options.sourceId);
    const adapter = this.adapters.get(options.sourceId);
    const license = source?.license ?? adapter?.license ?? 'unknown';
    const authorization =
      source?.requiresAuthorization !== true
        ? 'not_required'
        : hasExplicitAuthorization(options.authorization)
          ? 'required'
          : 'denied';
    const auditBase = this.auditBase(
      options.sourceId,
      options.query,
      options.actor,
      options.purpose,
      license,
      authorization,
    );

    if (isMaterialsDisabled(this.options.config, this.options.env ?? process.env)) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'disabled', error_code: MATERIALS_DISABLED },
        this.options,
      );
      throw materialError(
        MATERIALS_DISABLED,
        '素材采集已关闭',
        {},
        1,
        '移除 MEDIADESK_MATERIALS_DISABLED=1 或开启 materials.enabled',
      );
    }
    if (source === undefined || !source.enabled) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'denied', error_code: MATERIAL_SOURCE_DENIED },
        this.options,
      );
      throw materialError(
        MATERIAL_SOURCE_DENIED,
        `数据源未登记或已关闭: ${options.sourceId}`,
        { sourceId: options.sourceId },
        1,
        '仅在 config/materials_sources.json 登记已评审源',
      );
    }
    if (source.requiresAuthorization && !hasExplicitAuthorization(options.authorization)) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'denied', error_code: MATERIAL_SOURCE_DENIED },
        this.options,
      );
      throw materialError(
        MATERIAL_SOURCE_DENIED,
        '数据源需要显式授权',
        { sourceId: source.id, reason: 'authorization_required' },
        1,
        '在调用前提供显式 authorization 确认',
      );
    }
    if (
      source.requiresUserKey &&
      (options.apiKey === undefined || options.apiKey.trim().length === 0)
    ) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'denied', error_code: MATERIAL_SOURCE_DENIED },
        this.options,
      );
      throw materialError(
        MATERIAL_SOURCE_DENIED,
        '数据源需要用户 API key',
        { sourceId: source.id, reason: 'api_key_required' },
        1,
        '通过安全的密钥配置或环境变量提供用户 key',
      );
    }
    if (options.download === true && source.allowsDownload !== true) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'denied', error_code: MATERIAL_SOURCE_DENIED },
        this.options,
      );
      throw materialError(
        MATERIAL_SOURCE_DENIED,
        '该数据源不允许下载，仅可采集元数据',
        { sourceId: source.id, reason: 'download_not_allowed' },
        1,
        '仅保存 canonical URL 与元数据，不下载素材文件',
      );
    }
    if (adapter === undefined || adapter.id !== source.id) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'denied', error_code: MATERIAL_SOURCE_DENIED },
        this.options,
      );
      throw materialError(
        MATERIAL_SOURCE_DENIED,
        '数据源缺少已批准适配器',
        { sourceId: options.sourceId },
        1,
        '提供与白名单匹配的只读适配器',
      );
    }
    if (!queryResult.success) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'failure', error_code: 'MD_SCHEMA_INVALID' },
        this.options,
      );
      throw queryError(queryResult.error);
    }

    const now = this.options.now?.() ?? new Date();
    const decision = this.rateLimiter.consume(source.id, source.rateLimit, now);
    if (!decision.allowed) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'failure', error_code: MATERIAL_RATE_LIMITED },
        this.options,
      );
      throw materialError(
        MATERIAL_RATE_LIMITED,
        '素材源触发速率限制',
        {
          sourceId: source.id,
          reason: decision.reason,
          retry_after_ms: decision.retryAfterMs ?? 60_000,
        },
        4,
        `等待 ${decision.retryAfterMs ?? 60_000}ms 后重试`,
      );
    }

    try {
      const materials = await this.semaphore.run(() =>
        adapter.fetch(queryResult.data, {
          actor: options.actor,
          purpose: options.purpose,
          now,
          env: this.options.env ?? process.env,
          metadataOnly: true,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        }),
      );
      await appendMaterialsAudit(
        { ...auditBase, result: 'success', error_code: null },
        this.options,
      );
      return materials;
    } catch (error) {
      await appendMaterialsAudit(
        { ...auditBase, result: 'failure', error_code: MATERIAL_FETCH_FAILED },
        this.options,
      );
      if (error instanceof MdeskError) {
        throw error;
      }
      throw new MdeskError(MATERIAL_FETCH_FAILED, '素材采集失败', {
        exitCode: 6,
        cause: error,
        remediation: '检查数据源可用性与授权后重试',
        details: { sourceId: source.id },
      });
    }
  }
}