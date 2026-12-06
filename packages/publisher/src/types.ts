import type { PublishAdapterKind, PublishPlatform } from '@mediadesk/core';

/** 平台能力矩阵：唯一真相源，UI/队列据此显示官方/导出/不可用，不显示假按钮。 */
export interface PlatformCapability {
  platform: PublishPlatform;
  /** 默认适配器（可被账号/资质覆盖）。 */
  adapter: PublishAdapterKind;
  /** 是否可走官方 API（需用户资质/授权）。 */
  official: boolean;
  /** 是否可生成导出包供人工发布。 */
  exportable: boolean;
  /** 标题上限（初始默认，上线前按官方规则复核）。 */
  titleLimit: number;
  /** 支持的内容形态。 */
  supports: { video: boolean; covers: ('16x9' | '3x4')[]; original: boolean; collection: boolean; section: boolean };
  /** 需要的资质/凭据说明（不含密钥）。 */
  requirements: string[];
  /** 不可用原因（adapter=none 时）。 */
  unavailableReason?: string;
}

export interface AdapterPrepareInput {
  platform: PublishPlatform;
  title: string;
  body: string;
  tags: string[];
  video: string;
  cover16x9: string;
  cover3x4: string;
  original: boolean;
  collection: string | null;
  section: string | null;
  scheduleAt: string;
  timezone: string;
  idempotencyKey: string;
}

export interface AdapterPrepareResult {
  /** 规范化后的元数据（不写密钥）。 */
  normalized: Record<string, unknown>;
  warnings: string[];
}

export interface AdapterPublishResult {
  externalId: string | null;
  /** uncertain 表示平台已接收但回读不确定，禁止自动重试。 */
  status: 'succeeded' | 'uncertain';
  detail?: Record<string, unknown>;
}

export interface AdapterStatusResult {
  externalId: string | null;
  status: 'pending' | 'published' | 'failed' | 'uncertain';
  readbackUrl?: string;
}

export interface PublishAdapter {
  readonly kind: PublishAdapterKind;
  readonly platform: PublishPlatform;
  capabilities(): PlatformCapability;
  /** 本地预检 + 生成提交体（fixture 不联网）。 */
  prepare(input: AdapterPrepareInput): Promise<AdapterPrepareResult>;
  /** 提交（fixture 返回确定性 external_id）。 */
  publish(input: AdapterPrepareInput): Promise<AdapterPublishResult>;
  /** 状态回读（fixture 返回 published）。 */
  status(externalId: string): Promise<AdapterStatusResult>;
}
