import { creditsError, CREDITS_DISABLED } from './errors.js';

/** UI/DTO 固定声明；本地账本不能作为真实账单/付费凭证。 */
export const CREDITS_DISCLAIMER = '本地用量账本，非付费凭证';

export interface LicenseProvider {
  readonly id: string;
  isEnabled(): Promise<boolean>;
}

/** 当前不接 License/支付服务：默认关闭且不联网。 */
export class DisabledLicenseProvider implements LicenseProvider {
  readonly id = 'disabled';

  async isEnabled(): Promise<boolean> {
    return false;
  }
}

export function assertLicenseEnabled(provider: LicenseProvider): void {
  void provider;
  throw creditsError(CREDITS_DISABLED, 'License/支付接口默认关闭', {
    remediation: '本阶段仅本地用量账本；商业版接入服务端 License 后启用',
  });
}
