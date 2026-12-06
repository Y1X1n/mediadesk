import { saveSnapshot, type SaveSnapshotInput } from './store.js';
import { CONNECTOR_PLATFORMS } from '@mediadesk/core';
import type { MetricSource } from './schema.js';

export interface ImportRowError {
  /** 数据行号（表头为第 1 行）。 */
  line: number;
  reason: string;
}

export interface ImportMetricsResult {
  added: number;
  updated: number;
  duplicate: number;
  keptExisting: number;
  failed: ImportRowError[];
  total: number;
}

export interface ImportMetricsOptions {
  root: string;
  accountId: string;
  content: string;
  format?: 'csv' | 'json';
  /** 缺省 source：user_import。 */
  source?: MetricSource;
  now?: () => Date;
}

interface ParsedRow {
  line: number;
  value: Record<string, unknown>;
}

const HEADER = ['platform', 'platform_account_id', 'date', 'followers', 'reads', 'plays', 'daily_new'];

/** 极简 CSV 解析（支持双引号转义），返回原始行号。 */
function parseCsv(content: string): ParsedRow[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => line.trim().length > 0);
  if (headerIndex === -1) {
    throw new Error('CSV 为空');
  }
  const header = splitCsvLine(lines[headerIndex] as string).map((value) => value.trim());
  for (const column of HEADER) {
    if (!header.includes(column)) {
      throw new Error(`CSV 缺少列: ${column}`);
    }
  }
  const rows: ParsedRow[] = [];
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] as string;
    if (line.trim().length === 0) {
      continue;
    }
    const cells = splitCsvLine(line);
    const value: Record<string, unknown> = {};
    header.forEach((column, columnIndex) => {
      value[column] = (cells[columnIndex] ?? '').trim();
    });
    rows.push({ line: index + 1, value });
  }
  return rows;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] as string;
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

function parseJson(content: string): ParsedRow[] {
  let raw: unknown;
  try {
    raw = JSON.parse(content) as unknown;
  } catch {
    throw new Error('指标数据不是合法 JSON');
  }
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { items?: unknown }).items)
      ? ((raw as { items: unknown[] }).items)
      : undefined;
  if (list === undefined) {
    throw new Error('指标数据必须是数组或 { items: [...] }');
  }
  return list.map((value, index) => ({ line: index + 1, value: (value ?? {}) as Record<string, unknown> }));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

function metric(value: unknown, field: string): number | null {
  const raw = text(value);
  if (raw === '' || raw === 'N/A' || raw.toLowerCase() === 'null') {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${field} 必须是非负整数或留空（缺失为 N/A，不得填 0）`);
  }
  return parsed;
}

function normalizeRow(
  row: ParsedRow,
  options: { source: MetricSource },
): SaveSnapshotInput {
  const value = row.value;
  const platform = text(value['platform']);
  if (!(CONNECTOR_PLATFORMS as readonly string[]).includes(platform)) {
    throw new Error(`platform 非法: ${platform || '（空）'}`);
  }
  const platformAccountId = text(value['platform_account_id']);
  if (!/^pa_[a-f0-9]{8}$/.test(platformAccountId)) {
    throw new Error('platform_account_id 非法');
  }
  const date = text(value['date']);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('date 非法（需 YYYY-MM-DD）');
  }
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new Error('date 非法（不存在的日期）');
  }
  return {
    accountId: '',
    platform: platform as SaveSnapshotInput['platform'],
    platformAccountId,
    date,
    followers: metric(value['followers'], 'followers'),
    reads: metric(value['reads'], 'reads'),
    plays: metric(value['plays'], 'plays'),
    dailyNew: metric(value['daily_new'], 'daily_new'),
    source: options.source,
  };
}

/**
 * 导入指标（CSV/JSON）：逐行校验；非法日期/重复/缺失显式失败或计入 duplicate。
 * 缺失指标为 null（N/A），不填 0；低优先级不覆盖高优先级。
 */
export async function importMetrics(options: ImportMetricsOptions): Promise<ImportMetricsResult> {
  const format =
    options.format ??
    (options.content.trimStart().startsWith('[') || options.content.trimStart().startsWith('{')
      ? 'json'
      : 'csv');
  let rows: ParsedRow[];
  try {
    rows = format === 'json' ? parseJson(options.content) : parseCsv(options.content);
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
  const source = options.source ?? 'user_import';
  let added = 0;
  let updated = 0;
  let duplicate = 0;
  let keptExisting = 0;
  const failed: ImportRowError[] = [];

  for (const row of rows) {
    let input: SaveSnapshotInput;
    try {
      input = normalizeRow(row, { source });
    } catch (error) {
      failed.push({ line: row.line, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const result = await saveSnapshot(options.root, {
      ...input,
      accountId: options.accountId,
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    if (result.duplicate) {
      duplicate += 1;
    } else if (result.keptExisting) {
      keptExisting += 1;
    } else if (result.isNew) {
      added += 1;
    } else {
      updated += 1;
    }
  }
  return { added, updated, duplicate, keptExisting, failed, total: rows.length };
}
