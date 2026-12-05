import { MdeskError } from '@mediadesk/core';

export const MATERIAL_SOURCE_DENIED = 'MD_MATERIAL_SOURCE_DENIED';
export const MATERIALS_DISABLED = 'MD_MATERIALS_DISABLED';
export const MATERIAL_RATE_LIMITED = 'MD_MATERIAL_RATE_LIMITED';
export const MATERIAL_FETCH_FAILED = 'MD_MATERIAL_FETCH_FAILED';

export type MaterialErrorCode =
  | typeof MATERIAL_SOURCE_DENIED
  | typeof MATERIALS_DISABLED
  | typeof MATERIAL_RATE_LIMITED
  | typeof MATERIAL_FETCH_FAILED;

export function materialError(
  code: MaterialErrorCode,
  message: string,
  details: Record<string, unknown>,
  exitCode: 1 | 4 | 6,
  remediation: string,
): MdeskError {
  return new MdeskError(code, message, {
    exitCode,
    remediation,
    details,
  });
}