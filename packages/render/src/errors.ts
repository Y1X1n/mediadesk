import { MdeskError } from '@mediadesk/core';

export const RENDER_FFMPEG_MISSING = 'MD_RENDER_FFMPEG_MISSING';
export const RENDER_FFPROBE_MISSING = 'MD_RENDER_FFPROBE_MISSING';
export const RENDER_TIMEOUT = 'MD_RENDER_TIMEOUT';
export const RENDER_VALIDATION = 'MD_RENDER_VALIDATION';
export const RENDER_FAILED = 'MD_RENDER_FAILED';

export type RenderErrorCode =
  | typeof RENDER_FFMPEG_MISSING
  | typeof RENDER_FFPROBE_MISSING
  | typeof RENDER_TIMEOUT
  | typeof RENDER_VALIDATION
  | typeof RENDER_FAILED;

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
