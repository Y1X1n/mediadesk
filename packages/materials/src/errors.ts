import { MdeskError } from '@mediadesk/core';

export const MATERIAL_SOURCE_DENIED = 'MD_MATERIAL_SOURCE_DENIED';
export const MATERIALS_DISABLED = 'MD_MATERIALS_DISABLED';
export const MATERIAL_RATE_LIMITED = 'MD_MATERIAL_RATE_LIMITED';
export const MATERIAL_FETCH_FAILED = 'MD_MATERIAL_FETCH_FAILED';
export const MATERIAL_NOT_FOUND = 'MD_MATERIAL_NOT_FOUND';
export const MATERIAL_DOWNLOAD_DENIED = 'MD_MATERIAL_DOWNLOAD_DENIED';
export const MATERIAL_STORE_INVALID = 'MD_MATERIAL_STORE_INVALID';

export type MaterialErrorCode =
  | typeof MATERIAL_SOURCE_DENIED
  | typeof MATERIALS_DISABLED
  | typeof MATERIAL_RATE_LIMITED
  | typeof MATERIAL_FETCH_FAILED
  | typeof MATERIAL_NOT_FOUND
  | typeof MATERIAL_DOWNLOAD_DENIED
  | typeof MATERIAL_STORE_INVALID;

export function materialError(
  code: MaterialErrorCode,
  message: string,
  details: Record<string, unknown>,
  exitCode: 1 | 3 | 4 | 6,
  remediation: string,
): MdeskError {
  return new MdeskError(code, message, {
    exitCode,
    remediation,
    details,
  });
}