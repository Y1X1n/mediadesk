import { ipcMain } from 'electron';
import { logger, toErrorEnvelope, MediaDeskError } from '@mediadesk/engine';
import type { IpcResult } from '../../shared/types.js';

export function handle(channel: string, fn: (payload: unknown) => Promise<unknown>): void {
  ipcMain.handle(channel, async (_event, payload: unknown): Promise<IpcResult<unknown>> => {
    try {
      const data = await fn(payload);
      return { ok: true, data };
    } catch (error) {
      const envelope = toErrorEnvelope(error);
      logger.warn(`IPC 调用失败：${channel}`, envelope);
      return { ok: false, error: envelope };
    }
  });
}

export function asRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', '无效的请求参数：需要对象。');
  }
  return raw as Record<string, unknown>;
}

export function readString(raw: Record<string, unknown>, field: string): string {
  const value = raw[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是非空字符串。`);
  }
  return value;
}

/** 读取可能为空的字符串字段（用于主稿内容与需要清空的人设字段）。 */
export function readText(raw: Record<string, unknown>, field: string): string {
  const value = raw[field];
  if (typeof value !== 'string') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是字符串。`);
  }
  return value;
}

export function readPresentString(raw: Record<string, unknown>, field: string): string | undefined {
  if (!(field in raw)) {
    return undefined;
  }
  return readText(raw, field);
}

export function readOptionalString(
  raw: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = raw[field];
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是字符串。`);
  }
  return value;
}

export function readOptionalNullableString(
  raw: Record<string, unknown>,
  field: string,
): string | null | undefined {
  const value = raw[field];
  if (value === undefined) {
    return undefined;
  }
  if (value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是字符串或 null。`);
  }
  return value;
}

export function readOptionalNumber(
  raw: Record<string, unknown>,
  field: string,
): number | undefined {
  const value = raw[field];
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是数字。`);
  }
  return value;
}

export function readBoolean(raw: Record<string, unknown>, field: string): boolean | undefined {
  const value = raw[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'boolean') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是布尔值。`);
  }
  return value;
}

export function readStringArray(raw: Record<string, unknown>, field: string): string[] | undefined {
  const value = raw[field];
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是字符串数组。`);
  }
  return value.map((item) => {
    if (typeof item !== 'string') {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是字符串数组。`);
    }
    return item;
  });
}

export function readStringField(raw: Record<string, unknown>, field: string): string | undefined {
  const value = raw[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `参数「${field}」必须是字符串。`);
  }
  return value;
}
