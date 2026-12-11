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

// Relative-performance tier for a work vs its creator baseline median.
// >=3x 爆款, >=1.5x 潜力, <=0.3x 扑街 (baseline excludes works <7 days old).
export function outlierTier(score: number | null | undefined): { label: string; accent: boolean } | null {
  if (score === null || score === undefined) return null;
  const text = `×${score.toFixed(1)}`;
  if (score >= 3) return { label: `爆款 ${text}`, accent: true };
  if (score >= 1.5) return { label: `潜力 ${text}`, accent: true };
  if (score <= 0.3) return { label: `扑街 ${text}`, accent: false };
  return null;
}

export function pctText(rate: number | null | undefined): string | null {
  if (rate === null || rate === undefined) return null;
  return `${(rate * 100).toFixed(1)}%`;
}

export function appendDedup<T extends { id: string }>(prev: T[], next: T[]): T[] {
  const seen = new Set(prev.map((item) => item.id));
  return [...prev, ...next.filter((item) => !seen.has(item.id))];
}
