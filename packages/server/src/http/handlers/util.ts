import { MediaDeskError } from '../../infra/errors.js';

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

export function optionalNumberOrNull(
  record: Record<string, unknown>,
  field: string,
): number | null | undefined {
  if (!(field in record)) {
    return undefined;
  }
  if (record[field] === null || record[field] === '') {
    return null;
  }
  const value = readOptionalNumber(record, field);
  return value === undefined ? undefined : Math.round(value);
}
