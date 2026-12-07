import { MdeskError } from '@mediadesk/core';

export const PUBLISH_INVALID = 'MD_PUBLISH_INVALID';
export const PUBLISH_TITLE_TOO_LONG = 'MD_PUBLISH_TITLE_TOO_LONG';
/** 导出前按平台标题上限拒绝（V22-PUB3）。 */
export const PUBLISH_TITLE_LIMIT = 'MD_PUBLISH_TITLE_LIMIT';
export const PUBLISH_MEDIA_MISSING = 'MD_PUBLISH_MEDIA_MISSING';
export const PUBLISH_ADAPTER_UNAVAILABLE = 'MD_PUBLISH_ADAPTER_UNAVAILABLE';
export const PUBLISH_TASK_NOT_FOUND = 'MD_PUBLISH_TASK_NOT_FOUND';
export const PUBLISH_TASK_INVALID = 'MD_PUBLISH_TASK_INVALID';
export const PUBLISH_RATE_LIMITED = 'MD_PUBLISH_RATE_LIMITED';
export const PUBLISH_EXPORT_FAILED = 'MD_PUBLISH_EXPORT_FAILED';
export const PUBLISH_CREDENTIAL_MISSING = 'MD_PUBLISH_CREDENTIAL_MISSING';
export const PUBLISH_AUTH_FAILED = 'MD_PUBLISH_AUTH_FAILED';
export const PUBLISH_QUOTA_EXCEEDED = 'MD_PUBLISH_QUOTA_EXCEEDED';
export const PUBLISH_PLATFORM_UNAVAILABLE = 'MD_PUBLISH_PLATFORM_UNAVAILABLE';
export const PUBLISH_MANUAL_ONLY = 'MD_PUBLISH_MANUAL_ONLY';
export const PUBLISH_UPLOAD_FAILED = 'MD_PUBLISH_UPLOAD_FAILED';

export type PublishErrorCode =
  | typeof PUBLISH_INVALID
  | typeof PUBLISH_TITLE_TOO_LONG
  | typeof PUBLISH_TITLE_LIMIT
  | typeof PUBLISH_MEDIA_MISSING
  | typeof PUBLISH_ADAPTER_UNAVAILABLE
  | typeof PUBLISH_TASK_NOT_FOUND
  | typeof PUBLISH_TASK_INVALID
  | typeof PUBLISH_RATE_LIMITED
  | typeof PUBLISH_EXPORT_FAILED
  | typeof PUBLISH_CREDENTIAL_MISSING
  | typeof PUBLISH_AUTH_FAILED
  | typeof PUBLISH_QUOTA_EXCEEDED
  | typeof PUBLISH_PLATFORM_UNAVAILABLE
  | typeof PUBLISH_MANUAL_ONLY
  | typeof PUBLISH_UPLOAD_FAILED;

export function publishError(
  code: PublishErrorCode,
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
