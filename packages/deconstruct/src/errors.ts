import { MdeskError } from '@mediadesk/core';

export const DECONSTRUCT_INVALID = 'MD_DECONSTRUCT_INVALID';
export const DECONSTRUCT_SOURCE_UNAVAILABLE = 'MD_DECONSTRUCT_SOURCE_UNAVAILABLE';
export const DECONSTRUCT_ENGINE_FAILED = 'MD_DECONSTRUCT_ENGINE_FAILED';
export const DECONSTRUCT_CACHE_INVALID = 'MD_DECONSTRUCT_CACHE_INVALID';
export const DECONSTRUCT_REPORT_INVALID = 'MD_DECONSTRUCT_REPORT_INVALID';

export type DeconstructErrorCode =
  | typeof DECONSTRUCT_INVALID
  | typeof DECONSTRUCT_SOURCE_UNAVAILABLE
  | typeof DECONSTRUCT_ENGINE_FAILED
  | typeof DECONSTRUCT_CACHE_INVALID
  | typeof DECONSTRUCT_REPORT_INVALID;

export function deconstructError(
  code: DeconstructErrorCode,
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
