import { describe, expect, it } from 'vitest';
import { MdeskError } from '@mediadesk/core';
import {
  CREDITS_DISCLAIMER,
  DisabledLicenseProvider,
  assertLicenseEnabled,
  CREDITS_DISABLED,
} from '../src/index.js';

describe('License/支付占位', () => {
  it('默认关闭、无网络依赖，并给本地账本声明', async () => {
    const provider = new DisabledLicenseProvider();
    expect(provider.id).toBe('disabled');
    expect(await provider.isEnabled()).toBe(false);
    expect(CREDITS_DISCLAIMER).toBe('本地用量账本，非付费凭证');
    try {
      assertLicenseEnabled(provider);
    } catch (error) {
      expect(error).toBeInstanceOf(MdeskError);
      expect((error as MdeskError).code).toBe(CREDITS_DISABLED);
      expect((error as MdeskError).exitCode).toBe(1);
      return;
    }
    throw new Error('预期抛出 MD_CREDITS_DISABLED');
  });
});
