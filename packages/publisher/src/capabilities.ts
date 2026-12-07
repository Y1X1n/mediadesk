import type { PublishPlatform } from '@mediadesk/core';
import { capabilities } from './adapters.js';

/**
 * 发布能力矩阵（V22-PUB3，UI/CLI 唯一真相源）。
 * - official_api：YouTube/X（OAuth）；抖音/B站（需企业资质/应用审核，默认 export_package）。
 * - export_package：小红书/视频号（无公开个人发布 API，仅导出+人工上传）。
 * - none：不可用（不显示假按钮）。
 */
export interface PublishCapabilityView {
  platform: PublishPlatform;
  label: string;
  /** 可发布方式。 */
  publish: 'official_api' | 'export_package' | 'none';
  metrics: boolean;
  requires_qualification: boolean;
  requires_oauth: boolean;
  /** 仅导出包（无自动发布能力）。 */
  export_only: boolean;
  /** 是否可在 UI 显示“直发”按钮（export_only/未获批时 false）。 */
  can_direct_publish: boolean;
  title_limit: number;
  requirements: string[];
  unavailable_reason: string | null;
}

const LABELS: Record<PublishPlatform, string> = {
  douyin: '抖音',
  xiaohongshu: '小红书',
  wechat_channels: '视频号',
  bilibili: 'B 站',
  youtube: 'YouTube',
  x: 'X',
};

const QUALIFICATION: Record<PublishPlatform, boolean> = {
  douyin: true,
  xiaohongshu: true,
  wechat_channels: false,
  bilibili: true,
  youtube: false,
  x: false,
};

const OAUTH: Record<PublishPlatform, boolean> = {
  douyin: true,
  xiaohongshu: false,
  wechat_channels: false,
  bilibili: true,
  youtube: true,
  x: true,
};

/**
 * 生成能力矩阵。export_only 平台永远 can_direct_publish=false；
 * adapter=none 时 publish='none'（不可用，不显示按钮）。
 */
export function publishCapabilityMatrix(): PublishCapabilityView[] {
  return capabilities().map((capability) => {
    const exportOnly = capability.adapter !== 'official_api';
    return {
      platform: capability.platform,
      label: LABELS[capability.platform],
      publish: capability.adapter,
      metrics: capability.platform !== 'wechat_channels' ? true : false,
      requires_qualification: QUALIFICATION[capability.platform],
      requires_oauth: OAUTH[capability.platform],
      export_only: exportOnly,
      can_direct_publish: capability.adapter === 'official_api',
      title_limit: capability.titleLimit,
      requirements: capability.requirements,
      unavailable_reason: capability.unavailableReason ?? null,
    };
  });
}

export function publishCapabilityFor(platform: PublishPlatform): PublishCapabilityView {
  const entry = publishCapabilityMatrix().find((item) => item.platform === platform);
  if (entry === undefined) {
    throw new Error(`未登记平台: ${platform}`);
  }
  return entry;
}
