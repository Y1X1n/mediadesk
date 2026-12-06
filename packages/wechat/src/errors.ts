import { MdeskError } from '@mediadesk/core';

export const WECHAT_INVALID = 'MD_WECHAT_INVALID';
export const WECHAT_IMPORT = 'MD_WECHAT_IMPORT';
export const WECHAT_LIMIT = 'MD_WECHAT_LIMIT';
export const WECHAT_IMAGE = 'MD_WECHAT_IMAGE';
export const WECHAT_ENGINE_FAILED = 'MD_WECHAT_ENGINE_FAILED';
export const WECHAT_ARTICLE_INVALID = 'MD_WECHAT_ARTICLE_INVALID';

export type WechatErrorCode =
  | typeof WECHAT_INVALID
  | typeof WECHAT_IMPORT
  | typeof WECHAT_LIMIT
  | typeof WECHAT_IMAGE
  | typeof WECHAT_ENGINE_FAILED
  | typeof WECHAT_ARTICLE_INVALID;

export function wechatError(
  code: WechatErrorCode,
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
