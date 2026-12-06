import type { PublishPlatform } from '@mediadesk/core';
import { publishError, PUBLISH_PLATFORM_UNAVAILABLE } from './errors.js';
import { capabilityFor } from './adapters.js';
import type {
  AdapterPrepareInput,
  AdapterPrepareResult,
  AdapterPublishResult,
  AdapterStatusResult,
  PublishAdapter,
} from './types.js';

/**
 * 抖音 / B 站官方适配器骨架（V22-PUB2 / Issue #50）。
 *
 * 两者均需企业资质与应用审核，默认 disabled。调用即返回
 * MD_PUBLISH_PLATFORM_UNAVAILABLE（退出码 4），并提示降级导出包；
 * 不发起任何网络请求，不伪造成功。获批后在此接入 video.create / 开放平台 API。
 */

export interface EnterpriseAdapterOptions {
  platform: 'douyin' | 'bilibili';
  /** 默认 false；仅获批且用户显式开启时为 true（本 Issue 不实现具体上传）。 */
  approved?: boolean;
  /** 资质说明（UI 展示）。 */
  requirement?: string;
}

export class EnterpriseSkeletonAdapter implements PublishAdapter {
  readonly kind = 'export_package' as const;
  readonly platform: PublishPlatform;
  private readonly options: EnterpriseAdapterOptions;

  constructor(options: EnterpriseAdapterOptions) {
    this.options = options;
    this.platform = options.platform;
  }

  capabilities() {
    return capabilityFor(this.platform);
  }

  private unavailable(): never {
    throw publishError(PUBLISH_PLATFORM_UNAVAILABLE, `${this.platform} 官方直发不可用（需企业资质/应用审核）`, {
      remediation:
        this.options.requirement ??
        '申请开放平台权限并配置凭据后启用；当前请使用导出包在官方创作者后台人工发布',
      details: { platform: this.platform, approved: this.options.approved === true, adapter: 'export_package' },
    });
  }

  async prepare(_input: AdapterPrepareInput): Promise<AdapterPrepareResult> {
    this.unavailable();
  }

  async publish(_input: AdapterPrepareInput): Promise<AdapterPublishResult> {
    this.unavailable();
  }

  async status(_externalId: string): Promise<AdapterStatusResult> {
    this.unavailable();
  }
}
