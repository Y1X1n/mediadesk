import { MdeskError } from '@mediadesk/core';

export const SUBTITLE_INVALID = 'MD_SUBTITLE_INVALID';
export const SUBTITLE_OUTPUT = 'MD_SUBTITLE_OUTPUT';

export type SubtitleErrorCode = typeof SUBTITLE_INVALID | typeof SUBTITLE_OUTPUT;

export function subtitleError(
  code: SubtitleErrorCode,
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
