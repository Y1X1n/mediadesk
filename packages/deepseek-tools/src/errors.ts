import { MdeskError } from '@mediadesk/core';

export const DS_TOOLS_DISABLED = 'MD_DS_TOOLS_DISABLED';
export const DS_TOOLS_AUTH = 'MD_DS_TOOLS_AUTH';
export const DS_TOOLS_RATE_LIMIT = 'MD_DS_TOOLS_RATE_LIMIT';
export const DS_TOOLS_TIMEOUT = 'MD_DS_TOOLS_TIMEOUT';
export const DS_TOOLS_FAILED = 'MD_DS_TOOLS_FAILED';
export const DS_TOOLS_BUDGET = 'MD_DS_TOOLS_BUDGET';

export type DeepseekToolsErrorCode =
  | typeof DS_TOOLS_DISABLED
  | typeof DS_TOOLS_AUTH
  | typeof DS_TOOLS_RATE_LIMIT
  | typeof DS_TOOLS_TIMEOUT
  | typeof DS_TOOLS_FAILED
  | typeof DS_TOOLS_BUDGET;

export interface DeepseekToolsErrorOptions {
  remediation?: string;
  details?: unknown;
  cause?: unknown;
}

/** 统一构造 DeepSeek 工具错误；退出码来自 core ERROR_CODES，禁止调用点覆盖。 */
export function dsToolsError(
  code: DeepseekToolsErrorCode,
  message: string,
  options: DeepseekToolsErrorOptions = {},
): MdeskError {
  return new MdeskError(code, message, {
    ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
  });
}
