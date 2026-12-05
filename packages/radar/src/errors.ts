import { MdeskError } from '@mediadesk/core';

export const RADAR_SOURCE_DENIED = 'MD_RADAR_SOURCE_DENIED';
export const RADAR_DISABLED = 'MD_RADAR_DISABLED';
export const RADAR_RATE_LIMITED = 'MD_RADAR_RATE_LIMITED';
export const RADAR_FETCH_FAILED = 'MD_RADAR_FETCH_FAILED';
export const RADAR_SOURCE_UNAVAILABLE = 'MD_RADAR_SOURCE_UNAVAILABLE';
export const RADAR_STORE_INVALID = 'MD_RADAR_STORE_INVALID';
export const RADAR_NOT_FOUND = 'MD_RADAR_NOT_FOUND';
export const RADAR_CONFIG = 'MD_RADAR_CONFIG';

export type RadarErrorCode =
  | typeof RADAR_SOURCE_DENIED
  | typeof RADAR_DISABLED
  | typeof RADAR_RATE_LIMITED
  | typeof RADAR_FETCH_FAILED
  | typeof RADAR_SOURCE_UNAVAILABLE
  | typeof RADAR_STORE_INVALID
  | typeof RADAR_NOT_FOUND
  | typeof RADAR_CONFIG;

export function radarError(
  code: RadarErrorCode,
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
