import type { ErrorEnvelope, IpcResult } from '../shared/types';

export class ApiError extends Error {
  readonly code: string;
  readonly detail?: string;

  constructor(envelope: ErrorEnvelope) {
    super(envelope.message);
    this.name = 'ApiError';
    this.code = envelope.code;
    if (envelope.detail !== undefined) {
      this.detail = envelope.detail;
    }
  }
}

export async function unwrap<T>(promise: Promise<IpcResult<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) {
    throw new ApiError(result.error);
  }
  return result.data;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '发生未知错误。';
}

export const PAGE_SIZE = 200;

export function appendDedup<T extends { id: string }>(prev: T[], next: T[]): T[] {
  const seen = new Set(prev.map((item) => item.id));
  return [...prev, ...next.filter((item) => !seen.has(item.id))];
}
