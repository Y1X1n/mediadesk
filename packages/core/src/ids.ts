import { MdeskError } from './errors.js';

export const ACCOUNT_ID_PATTERN = /^[a-z][a-z0-9_]{2,31}$/;
export const SHEET_ID_PATTERN = /^(?:\d{8}_\d{6}_[a-f0-9]{4}|\d{8}_\d{3})$/;
export const CORPUS_ID_PATTERN = /^c_[a-f0-9]{8}$/;

export function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && ACCOUNT_ID_PATTERN.test(value);
}

export function isSheetId(value: unknown): value is string {
  return typeof value === 'string' && SHEET_ID_PATTERN.test(value);
}

export function assertAccountId(value: unknown, label = 'account_id'): asserts value is string {
  if (!isAccountId(value)) {
    throw new MdeskError('MD_ACC_INVALID_ID', `${label} 非法`, {
      remediation: '使用 ^[a-z][a-z0-9_]{2,31}$ 形式的账号 ID',
      details: { field: label },
    });
  }
}

export function assertSheetId(value: unknown, label = 'sheet_id'): asserts value is string {
  if (!isSheetId(value)) {
    throw new MdeskError('MD_SCHEMA_INVALID', `${label} 非法`, {
      remediation: '使用 YYYYMMDD_HHmmss_<4hex> 或 YYYYMMDD_<3位> 形式的制片单 ID',
      details: { field: label },
    });
  }
}