import { MdeskError } from '@mediadesk/core';

export const CREDITS_INSUFFICIENT = 'MD_CREDITS_INSUFFICIENT';
export const CREDITS_INVALID = 'MD_CREDITS_INVALID';
export const CREDITS_RESERVE_NOT_FOUND = 'MD_CREDITS_RESERVE_NOT_FOUND';
export const CREDITS_TRIAL_CLAIMED = 'MD_CREDITS_TRIAL_CLAIMED';
export const CREDITS_LOCK_BUSY = 'MD_CREDITS_LOCK_BUSY';
export const CREDITS_CONFIG = 'MD_CREDITS_CONFIG';
export const CREDITS_DISABLED = 'MD_CREDITS_DISABLED';
export const CREDITS_CACHE_INVALID = 'MD_CREDITS_CACHE_INVALID';

export type CreditsErrorCode =
  | typeof CREDITS_INSUFFICIENT
  | typeof CREDITS_INVALID
  | typeof CREDITS_RESERVE_NOT_FOUND
  | typeof CREDITS_TRIAL_CLAIMED
  | typeof CREDITS_LOCK_BUSY
  | typeof CREDITS_CONFIG
  | typeof CREDITS_DISABLED
  | typeof CREDITS_CACHE_INVALID;

export interface CreditsErrorOptions {
  remediation?: string;
  details?: unknown;
  cause?: unknown;
}

export function creditsError(
  code: CreditsErrorCode,
  message: string,
  options: CreditsErrorOptions = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
