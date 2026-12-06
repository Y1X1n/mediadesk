import { MdeskError } from '@mediadesk/core';

export const DIRECTOR_INVALID = 'MD_DIRECTOR_INVALID';
export const DIRECTOR_ENGINE_FAILED = 'MD_DIRECTOR_ENGINE_FAILED';
export const DIRECTOR_EVIDENCE_INVALID = 'MD_DIRECTOR_EVIDENCE_INVALID';
export const DIRECTOR_NOT_FOUND = 'MD_DIRECTOR_NOT_FOUND';
export const DIRECTOR_NOT_CHIEF = 'MD_DIRECTOR_NOT_CHIEF';

export type DirectorErrorCode =
  | typeof DIRECTOR_INVALID
  | typeof DIRECTOR_ENGINE_FAILED
  | typeof DIRECTOR_EVIDENCE_INVALID
  | typeof DIRECTOR_NOT_FOUND
  | typeof DIRECTOR_NOT_CHIEF;

export function directorError(
  code: DirectorErrorCode,
  message: string,
  options: { remediation?: string; details?: unknown; cause?: unknown } = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
