import {
  PUBLISH_DEFAULT_TITLE_LIMITS,
  PUBLISH_PLATFORM_LABELS,
  type PublishAdapterKind,
  type PublishPlatform,
} from '@mediadesk/core';
import {
  publishError,
  PUBLISH_ADAPTER_UNAVAILABLE,
  PUBLISH_INVALID,
  PUBLISH_MANUAL_ONLY,
  PUBLISH_TITLE_TOO_LONG,
} from './errors.js';
import type {
  AdapterPrepareInput,
  AdapterPrepareResult,
  AdapterPublishResult,
  AdapterStatusResult,
  PlatformCapability,
  PublishAdapter,
} from './types.js';

export interface PlatformOverride {
  adapter?: PublishAdapterKind;
  titleLimit?: number;
}

/** 无公开个人发布 API 的平台：只能生成导出包，必须人工上传。 */
export const MANUAL_ONLY_PLATFORMS = ['xiaohongshu', 'wechat_channels'] as const;

export function isManualOnlyPlatform(platform: PublishPlatform): boolean {
  return (MANUAL_ONLY_PLATFORMS as readonly string[]).includes(platform);
}

export function manualOnlyError(platform: PublishPlatform): ReturnType<typeof publishError> {
  return publishError(PUBLISH_MANUAL_ONLY, `${PUBLISH_PLATFORM_LABELS[platform]} 无公开个人发布 API，请人工上传`, {
    remediation: '本产品只生成导出包（视频/双封面/文案）；请在平台官方创作者后台人工发布，不支持自动发布',
    details: { platform, manual_only: true },
  });
}

export interface CapabilityOptions {
  /** 账号/资质覆盖：例如未认证微信降级为 export_package，未获批抖音降级。 */
  overrides?: Partial<Record<PublishPlatform, PlatformOverride>>;
  titleLimits?: Partial<Record<PublishPlatform, number>>;
}

const BASE: Record<PublishPlatform, Omit<PlatformCapability, 'titleLimit' | 'adapter'>> = {
  youtube: {
    platform: 'youtube',
    official: true,
    exportable: true,
    supports: { video: true, covers: ['16x9', '3x4'], original: true, collection: false, section: true },
    requirements: ['OAuth 授权', 'YouTube Data API 配额'],
  },
  x: {
    platform: 'x',
    official: true,
    exportable: true,
    supports: { video: true, covers: ['16x9', '3x4'], original: false, collection: false, section: false },
    requirements: ['OAuth 2.0 用户授权', 'API 计费额度'],
  },
  douyin: {
    platform: 'douyin',
    official: true,
    exportable: true,
    supports: { video: true, covers: ['16x9', '3x4'], original: true, collection: true, section: false },
    requirements: ['video.create 权限', '用户授权/企业资质'],
  },
  bilibili: {
    platform: 'bilibili',
    official: true,
    exportable: true,
    supports: { video: true, covers: ['16x9', '3x4'], original: true, collection: true, section: true },
    requirements: ['企业资质/公函', '开放平台应用审核'],
  },
  xiaohongshu: {
    platform: 'xiaohongshu',
    official: false,
    exportable: true,
    supports: { video: true, covers: ['3x4'], original: true, collection: false, section: false },
    requirements: ['无个人发布 API；官方合作方可直发'],
  },
  wechat_channels: {
    platform: 'wechat_channels',
    official: false,
    exportable: true,
    supports: { video: true, covers: ['16x9', '3x4'], original: true, collection: true, section: false },
    requirements: ['无公开视频发布 API'],
  },
};

const DEFAULT_ADAPTERS: Record<PublishPlatform, PublishAdapterKind> = {
  youtube: 'official_api',
  x: 'official_api',
  douyin: 'export_package',
  bilibili: 'export_package',
  xiaohongshu: 'export_package',
  wechat_channels: 'export_package',
};

/** 计算平台能力矩阵（含标题上限/适配器覆盖）。 */
export function capabilityFor(
  platform: PublishPlatform,
  options: CapabilityOptions = {},
): PlatformCapability {
  const base = BASE[platform];
  const override = options.overrides?.[platform];
  const titleLimit =
    options.titleLimits?.[platform] ??
    override?.titleLimit ??
    PUBLISH_DEFAULT_TITLE_LIMITS[platform];
  let adapter = override?.adapter ?? DEFAULT_ADAPTERS[platform];
  if (adapter === 'official_api' && !base.official) {
    adapter = 'export_package';
  }
  const unavailableReason =
    adapter === 'none'
      ? `${PUBLISH_PLATFORM_LABELS[platform]} 当前不可用`
      : base.official
        ? undefined
        : '无公开发布 API，仅导出包/人工发布';
  return {
    ...base,
    adapter,
    titleLimit,
    ...(unavailableReason === undefined ? {} : { unavailableReason }),
  };
}

export function capabilities(options: CapabilityOptions = {}): PlatformCapability[] {
  return (Object.keys(BASE) as PublishPlatform[]).map((platform) => capabilityFor(platform, options));
}

export interface FixtureAdapterOptions {
  platform: PublishPlatform;
  kind?: PublishAdapterKind;
  /** 故障注入：返回 'auth' | 'rate_limited' | 'server' | 'uncertain'。 */
  failWith?: 'auth' | 'rate_limited' | 'server' | 'uncertain';
  titleLimit?: number;
}

function assertTitle(input: AdapterPrepareInput, limit: number, platform: PublishPlatform): void {
  const length = Array.from(input.title).length;
  if (length > limit) {
    throw publishError(PUBLISH_TITLE_TOO_LONG, '标题超出平台上限', {
      remediation: `缩短到 ${String(limit)} 字以内`,
      details: { platform, length, limit },
    });
  }
}

/**
 * 离线 fixture 适配器：不发任何真实网络请求。
 * 用于队列/幂等/重试/状态机验收；真实平台适配见后续 Issue。
 */
export function createFixtureAdapter(options: FixtureAdapterOptions): PublishAdapter {
  const capability = capabilityFor(options.platform, {
    ...(options.titleLimit === undefined ? {} : { titleLimits: { [options.platform]: options.titleLimit } }),
    ...(options.kind === undefined ? {} : { overrides: { [options.platform]: { adapter: options.kind } } }),
  });
  return {
    kind: options.kind ?? capability.adapter,
    platform: options.platform,
    capabilities: () => capability,
    async prepare(input: AdapterPrepareInput): Promise<AdapterPrepareResult> {
      if ((options.kind ?? capability.adapter) === 'none') {
        throw publishError(PUBLISH_ADAPTER_UNAVAILABLE, '该平台不可用', {
          details: { platform: options.platform },
        });
      }
      assertTitle(input, capability.titleLimit, options.platform);
      return {
        normalized: {
          platform: options.platform,
          adapter: options.kind ?? capability.adapter,
          title: input.title,
          body: input.body,
          tags: input.tags,
          original: input.original,
          collection: input.collection,
          section: input.section,
          schedule_at: input.scheduleAt,
          timezone: input.timezone,
          idempotency_key: input.idempotencyKey,
        },
        warnings: isManualOnlyPlatform(options.platform)
          ? ['无公开个人发布 API，请人工上传；本产品仅生成导出包']
          : capability.official
            ? []
            : ['该平台无公开 API，将生成导出包人工发布'],
      };
    },
    async publish(input: AdapterPrepareInput): Promise<AdapterPublishResult> {
      if (isManualOnlyPlatform(options.platform)) {
        throw manualOnlyError(options.platform);
      }
      if (options.failWith === 'auth') {
        throw publishError(PUBLISH_INVALID, '认证失败', { details: { reason: 'auth' } });
      }
      if (options.failWith === 'rate_limited') {
        throw publishError('MD_PUBLISH_RATE_LIMITED', '平台限流', { details: { retryable: true } });
      }
      if (options.failWith === 'server') {
        throw publishError('MD_PUBLISH_EXPORT_FAILED', '平台 5xx', { details: { retryable: true } });
      }
      if (options.failWith === 'uncertain') {
        return { externalId: `fx_${input.idempotencyKey.slice(0, 12)}`, status: 'uncertain' };
      }
      return {
        externalId: `fx_${input.idempotencyKey.slice(0, 12)}`,
        status: 'succeeded',
      };
    },
    async status(externalId: string): Promise<AdapterStatusResult> {
      return { externalId, status: 'published', readbackUrl: `https://example.invalid/${externalId}` };
    },
  };
}
