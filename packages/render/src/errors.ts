import { MdeskError } from '@mediadesk/core';

export const RENDER_FFMPEG_MISSING = 'MD_RENDER_FFMPEG_MISSING';
export const RENDER_FFPROBE_MISSING = 'MD_RENDER_FFPROBE_MISSING';
export const RENDER_TIMEOUT = 'MD_RENDER_TIMEOUT';
export const RENDER_VALIDATION = 'MD_RENDER_VALIDATION';
export const RENDER_FAILED = 'MD_RENDER_FAILED';
// 剪映草稿导出（S3-6）
export const JIANYING_DIR_NOT_FOUND = 'MD_JIANYING_DIR_NOT_FOUND';
export const JIANYING_VERSION_UNSUPPORTED = 'MD_JIANYING_VERSION_UNSUPPORTED';
export const JIANYING_EXPORT_INVALID = 'MD_JIANYING_EXPORT_INVALID';

export type RenderErrorCode =
  | typeof RENDER_FFMPEG_MISSING
  | typeof RENDER_FFPROBE_MISSING
  | typeof RENDER_TIMEOUT
  | typeof RENDER_VALIDATION
  | typeof RENDER_FAILED
  | typeof JIANYING_DIR_NOT_FOUND
  | typeof JIANYING_VERSION_UNSUPPORTED
  | typeof JIANYING_EXPORT_INVALID;

export interface RenderErrorOptions {
  remediation?: string;
  details?: unknown;
  cause?: unknown;
}

export function renderError(
  code: RenderErrorCode,
  message: string,
  options: RenderErrorOptions = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
