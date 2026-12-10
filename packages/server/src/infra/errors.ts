export type MediaDeskErrorCode =
  | 'ERR_INVALID_ARGUMENT'
  | 'ERR_NOT_FOUND'
  | 'ERR_CONFLICT'
  | 'ERR_PATH_TRAVERSAL'
  | 'ERR_PATH_OUTSIDE_WORKSPACE'
  | 'ERR_SSRF_BLOCKED'
  | 'ERR_FILE_TOO_LARGE'
  | 'ERR_NO_PROVIDER_CONFIGURED'
  | 'ERR_PROVIDER_AUTH'
  | 'ERR_PROVIDER_REQUEST'
  | 'ERR_AI_SCHEMA_INVALID'
  | 'ERR_DB'
  | 'ERR_IO'
  | 'ERR_UNSUPPORTED'
  | 'ERR_ABORTED'
  | 'ERR_UNAUTHORIZED'
  | 'ERR_NEEDS_HUMAN_ACTION'
  | 'ERR_INTERNAL';

export interface ErrorEnvelope {
  code: MediaDeskErrorCode;
  message: string;
  detail?: string;
}

export class MediaDeskError extends Error {
  readonly code: MediaDeskErrorCode;
  readonly detail?: string;

  constructor(code: MediaDeskErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'MediaDeskError';
    this.code = code;
    if (detail !== undefined) {
      this.detail = detail;
    }
  }
}

export class PathTraversalError extends MediaDeskError {
  constructor(message: string, detail?: string) {
    super('ERR_PATH_TRAVERSAL', message, detail);
    this.name = 'PathTraversalError';
  }
}

export class SsrfBlockedError extends MediaDeskError {
  constructor(message: string, detail?: string) {
    super('ERR_SSRF_BLOCKED', message, detail);
    this.name = 'SsrfBlockedError';
  }
}

export class NoProviderConfiguredError extends MediaDeskError {
  constructor(message = '尚未配置任何可用的模型服务，请先在设置页填入 API Key。') {
    super('ERR_NO_PROVIDER_CONFIGURED', message);
    this.name = 'NoProviderConfiguredError';
  }
}

const FALLBACK_MESSAGE = '发生未知错误，请查看详细日志。';

export function isMediaDeskError(error: unknown): error is MediaDeskError {
  return error instanceof MediaDeskError;
}

export function toErrorEnvelope(error: unknown): ErrorEnvelope {
  if (error instanceof MediaDeskError) {
    return error.detail === undefined
      ? { code: error.code, message: error.message }
      : { code: error.code, message: error.message, detail: error.detail };
  }
  if (error instanceof Error) {
    return { code: 'ERR_INTERNAL', message: error.message || FALLBACK_MESSAGE };
  }
  return { code: 'ERR_INTERNAL', message: FALLBACK_MESSAGE };
}

export function toError(error: unknown): MediaDeskError {
  if (error instanceof MediaDeskError) {
    return error;
  }
  if (error instanceof Error) {
    return new MediaDeskError('ERR_INTERNAL', error.message);
  }
  return new MediaDeskError('ERR_INTERNAL', FALLBACK_MESSAGE);
}

export function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是非空字符串。`);
  }
  return value;
}

export function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是字符串。`);
  }
  return value;
}

export function nowIso(): string {
  return new Date().toISOString();
}
