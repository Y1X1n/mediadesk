import { MdeskError } from '@mediadesk/core';

export const ASR_CONSENT_REQUIRED = 'MD_ASR_CONSENT_REQUIRED';
export const ASR_BUDGET = 'MD_ASR_BUDGET';
export const ASR_SHEET_NOT_FOUND = 'MD_ASR_SHEET_NOT_FOUND';
export const ASR_INPUT = 'MD_ASR_INPUT';
export const ASR_CONFIG = 'MD_ASR_CONFIG';
export const ASR_PROVIDER_UNAVAILABLE = 'MD_ASR_PROVIDER_UNAVAILABLE';
export const ASR_FFMPEG = 'MD_ASR_FFMPEG';
export const ASR_TIMEOUT = 'MD_ASR_TIMEOUT';
export const ASR_AUTH_FAILED = 'MD_ASR_AUTH_FAILED';
export const ASR_RATE_LIMITED = 'MD_ASR_RATE_LIMITED';
export const ASR_REQUEST_FAILED = 'MD_ASR_REQUEST_FAILED';
export const ASR_FALLBACK_LOCAL = 'MD_ASR_FALLBACK_LOCAL';
export const ASR_OUTPUT_INVALID = 'MD_ASR_OUTPUT_INVALID';
// 本地 ASR（S3-2）
export const ASR_LOCAL_INSTALL = 'MD_ASR_LOCAL_INSTALL';
export const ASR_LOCAL_MODEL = 'MD_ASR_LOCAL_MODEL';
export const ASR_LOCAL_CRASH = 'MD_ASR_LOCAL_CRASH';
export const ASR_LOCAL_TIMEOUT = 'MD_ASR_LOCAL_TIMEOUT';
export const ASR_LOCAL_CANCELLED = 'MD_ASR_LOCAL_CANCELLED';
export const ASR_LOCAL_PROTOCOL = 'MD_ASR_LOCAL_PROTOCOL';

export type AsrErrorCode =
  | typeof ASR_CONSENT_REQUIRED
  | typeof ASR_BUDGET
  | typeof ASR_SHEET_NOT_FOUND
  | typeof ASR_INPUT
  | typeof ASR_CONFIG
  | typeof ASR_PROVIDER_UNAVAILABLE
  | typeof ASR_FFMPEG
  | typeof ASR_TIMEOUT
  | typeof ASR_AUTH_FAILED
  | typeof ASR_RATE_LIMITED
  | typeof ASR_REQUEST_FAILED
  | typeof ASR_FALLBACK_LOCAL
  | typeof ASR_OUTPUT_INVALID
  | typeof ASR_LOCAL_INSTALL
  | typeof ASR_LOCAL_MODEL
  | typeof ASR_LOCAL_CRASH
  | typeof ASR_LOCAL_TIMEOUT
  | typeof ASR_LOCAL_CANCELLED
  | typeof ASR_LOCAL_PROTOCOL;

export interface AsrErrorOptions {
  remediation?: string;
  details?: unknown;
  cause?: unknown;
}

/** 统一构造 ASR 错误；退出码全部来自 core ERROR_CODES，禁止在调用点显式覆盖。 */
export function asrError(
  code: AsrErrorCode,
  message: string,
  options: AsrErrorOptions = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
