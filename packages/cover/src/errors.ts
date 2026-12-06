import { MdeskError } from '@mediadesk/core';

export const IMAGE_CHANNEL_DISABLED = 'MD_IMAGE_CHANNEL_DISABLED';
export const IMAGE_GENERATION_FAILED = 'MD_IMAGE_GENERATION_FAILED';
export const COVER_TEMPLATE_INVALID = 'MD_COVER_TEMPLATE_INVALID';

export type CoverErrorCode =
  | typeof IMAGE_CHANNEL_DISABLED
  | typeof IMAGE_GENERATION_FAILED
  | typeof COVER_TEMPLATE_INVALID;

export interface CoverErrorOptions {
  remediation?: string;
  details?: unknown;
  cause?: unknown;
}

export function coverError(
  code: CoverErrorCode,
  message: string,
  options: CoverErrorOptions = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
