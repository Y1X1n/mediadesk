import { mkdir, appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { redactText, resolveAppStateDir } from '@mediadesk/core';
import type { MaterialsAuditRecord } from './types.js';

const SENSITIVE_QUERY_KEY = /(?:token|key|secret|password|auth)/i;

export interface MaterialsAuditOptions {
  appDir?: string;
  logPath?: string;
  now?: () => Date;
}

export function materialsAuditPath(options: MaterialsAuditOptions = {}): string {
  if (options.logPath !== undefined) {
    return options.logPath;
  }
  const appDir = options.appDir ?? resolveAppStateDir();
  return join(appDir, 'logs', 'materials-audit.jsonl');
}

function sanitizeUrl(value: string): string {
  const redacted = redactText(value);
  try {
    const parsed = new URL(redacted);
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
    return redacted;
  }
}

/** 写入单行审计 JSONL；字段白名单，不含正文/密钥/家目录。 */
export async function appendMaterialsAudit(
  record: Omit<MaterialsAuditRecord, 'ts'>,
  options: MaterialsAuditOptions = {},
): Promise<MaterialsAuditRecord> {
  const now = options.now?.() ?? new Date();
  const line: MaterialsAuditRecord = {
    ts: now.toISOString(),
    actor: redactText(record.actor),
    source_id: redactText(record.source_id),
    url: record.url === null ? null : sanitizeUrl(record.url),
    purpose: redactText(record.purpose),
    license: record.license,
    authorization: record.authorization,
    result: record.result,
    error_code: record.error_code,
  };
  const path = materialsAuditPath(options);
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(line)}\n`, { encoding: 'utf8', mode: 0o600 });
  return line;
}