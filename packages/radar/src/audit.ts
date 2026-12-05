import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { redactText, resolveAppStateDir } from '@mediadesk/core';

const SENSITIVE_QUERY_KEY = /(?:token|key|secret|password|auth)/i;

export interface RadarAuditRecord {
  ts: string;
  actor: string;
  source_id: string;
  url: string | null;
  purpose: string;
  license: string;
  result: 'success' | 'failure' | 'denied' | 'disabled' | 'unavailable';
  error_code: string | null;
}

export interface RadarAuditOptions {
  appDir?: string;
  logPath?: string;
  now?: () => Date;
}

export function radarAuditPath(options: RadarAuditOptions = {}): string {
  if (options.logPath !== undefined) {
    return options.logPath;
  }
  return join(options.appDir ?? resolveAppStateDir(), 'logs', 'radar-audit.jsonl');
}

function sanitizeUrl(value: string): string {
  try {
    const parsed = new URL(redactText(value));
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        parsed.searchParams.set(key, '***');
      }
    }
    return parsed.toString();
  } catch {
    return redactText(value);
  }
}

/** 单行 JSONL 审计，只记录元数据/来源/许可/结果，不记录正文或密钥。 */
export async function appendRadarAudit(
  record: Omit<RadarAuditRecord, 'ts'>,
  options: RadarAuditOptions = {},
): Promise<RadarAuditRecord> {
  const now = options.now?.() ?? new Date();
  const line: RadarAuditRecord = {
    ts: now.toISOString(),
    actor: redactText(record.actor),
    source_id: redactText(record.source_id),
    url: record.url === null ? null : sanitizeUrl(record.url),
    purpose: redactText(record.purpose),
    license: record.license,
    result: record.result,
    error_code: record.error_code,
  };
  const path = radarAuditPath(options);
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(line)}\n`, { encoding: 'utf8', mode: 0o600 });
  return line;
}
