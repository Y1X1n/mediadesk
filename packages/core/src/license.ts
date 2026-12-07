/**
 * License 接口占位（S4-3 / Issue #31）。
 *
 * 本版本**不做任何订阅、支付、发票、退款或联网校验**；仅预留接口供后续接入。
 * 默认实现 `NullLicenseProvider` 恒为未启用，`license.*` 能力位默认关闭。
 */

export interface LicenseStatus {
  active: boolean;
  plan: string | null;
  expiresAt: string | null;
}

/** 许可证能力位：默认全部 false（不得默认开启）。 */
export const LICENSE_FEATURE_FLAGS = {
  'license.advanced': false,
  'license.multi_account': false,
  'license.priority_support': false,
} as const;

export type LicenseFeatureFlag = keyof typeof LICENSE_FEATURE_FLAGS;

export interface LicenseProvider {
  getStatus(): Promise<LicenseStatus>;
  /** 能力位查询；未启用许可证时一律 false。 */
  hasFeature(flag: LicenseFeatureFlag): Promise<boolean>;
}

const INACTIVE: LicenseStatus = { active: false, plan: null, expiresAt: null };

/** 恒为未启用的占位实现：无网络、无支付、无校验。 */
export class NullLicenseProvider implements LicenseProvider {
  async getStatus(): Promise<LicenseStatus> {
    return INACTIVE;
  }

  async hasFeature(_flag: LicenseFeatureFlag): Promise<boolean> {
    return false;
  }
}

/** 供 UI 显示的统一文案。 */
export function licenseStatusLabel(status: LicenseStatus): string {
  return status.active ? `已启用（${status.plan ?? '未知计划'}）` : '未启用（接口预留）';
}
