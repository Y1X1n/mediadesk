import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { atomicWriteJson, resolveAppStateDir } from '@mediadesk/core';
import { DS_TOOLS_AUTH, dsToolsError } from './errors.js';

export type ConsentScope = 'asr_upload' | 'tts_text';

export interface ConsentRecord {
  schema_version: 1;
  scope: ConsentScope;
  consented_at: string;
  /** 供应商标识，避免跨供应商复用同意。 */
  vendor: string;
}

export interface ConsentOptions {
  appDir?: string;
  consentPath?: string;
  now?: () => Date;
  vendor?: string;
}

export const CONSENT_SCOPES: ConsentScope[] = ['asr_upload', 'tts_text'];

const SCOPE_LABELS: Record<ConsentScope, string> = {
  asr_upload: '上传音频到 DeepSeek ASR',
  tts_text: '上传文本到 DeepSeek TTS',
};

export function consentFilePath(options: ConsentOptions): string {
  if (options.consentPath !== undefined) {
    return options.consentPath;
  }
  const appDir = options.appDir ?? resolveAppStateDir();
  return join(appDir, 'consent', 'deepseek-tools.json');
}

function isConsentRecord(value: unknown, scope: ConsentScope, vendor: string): value is ConsentRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record['schema_version'] === 1 &&
    record['scope'] === scope &&
    record['vendor'] === vendor &&
    typeof record['consented_at'] === 'string'
  );
}

/** 记录显式同意（调用方必须在 UI 上获得用户明确确认后才调用）。 */
export async function grantConsent(options: ConsentOptions, scope: ConsentScope): Promise<ConsentRecord> {
  const vendor = options.vendor ?? 'deepseek';
  const record: ConsentRecord = {
    schema_version: 1,
    scope,
    consented_at: (options.now?.() ?? new Date()).toISOString(),
    vendor,
  };
  const path = consentFilePath(options);
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteJson(path, record);
  return record;
}

export async function hasConsent(options: ConsentOptions, scope: ConsentScope): Promise<boolean> {
  const vendor = options.vendor ?? 'deepseek';
  try {
    const raw = JSON.parse(await readFile(consentFilePath(options), 'utf8')) as unknown;
    return isConsentRecord(raw, scope, vendor);
  } catch {
    return false;
  }
}

/** 上传前强制检查；缺失即拒绝，不缓存跨用户同意。 */
export async function assertConsent(options: ConsentOptions, scope: ConsentScope): Promise<void> {
  if (await hasConsent(options, scope)) {
    return;
  }
  throw dsToolsError(DS_TOOLS_AUTH, '未获得上传同意', {
    remediation: `先在设置中显式同意「${SCOPE_LABELS[scope]}」；同意只针对 DeepSeek 工具，不跨供应商复用`,
    details: { scope, consent_required: true },
  });
}
