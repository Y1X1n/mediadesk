import { describe, expect, it } from 'vitest';
import {
  assertAccountId,
  isAccountId,
  isWindowsReservedName,
} from '../src/ids.js';
import { accountIdSchema } from '../src/schema/common.js';
import { MdeskError } from '../src/errors.js';

describe('account id Windows 保留名', () => {
  it('保留名与大小写均拒绝，普通 ID 通过', () => {
    for (const reserved of ['con', 'CON', 'prn', 'aux', 'nul', 'com1', 'lpt9']) {
      expect(isWindowsReservedName(reserved)).toBe(true);
      expect(isAccountId(reserved)).toBe(false);
      expect(accountIdSchema.safeParse(reserved).success).toBe(false);
      let thrown: unknown;
      try {
        assertAccountId(reserved);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(MdeskError);
      expect(thrown).toMatchObject({ code: 'MD_ACC_INVALID_ID' });
    }
    expect(isWindowsReservedName('console')).toBe(false);
    expect(isAccountId('acc_main')).toBe(true);
    expect(accountIdSchema.safeParse('acc_main').success).toBe(true);
  });
});