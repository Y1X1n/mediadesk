import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { atomicWriteJson, resolveAppStateDir } from '@mediadesk/core';
import { DS_TOOLS_AUTH, dsToolsError } from './errors.js';

export type ConsentScope = 'asr_upload' | 'tts_text' | 'ocr_image';

export interface ConsentRecord {
  schema_version: 1;
  scope: ConsentScope;
  consented_at: string;
  /** 供应商标识，避免跨供应商复用同意。 */
  vendor: string;
}

/** 磁盘上的同意文件：按 scope 分键存储，多次授权互不覆盖。 */
interface ConsentFile {
  schema_version: 1;
  /** key = scope，value = 该 scope 的同意记录。 */
  consents: Partial<Record<ConsentScope, ConsentRecord>>;
}

export interface ConsentOptions {
  appDir?: string;
  consentPath?: string;
  now?: () => Date;
  vendor?: string;
}

export const CONSENT_SCOPES: ConsentScope[] = ['asr_upload', 'tts_text', 'ocr_image'];

const SCOPE_LABELS: Record<ConsentScope, string> = {
  asr_upload: '上传音频到 DeepSeek ASR',
  tts_text: '上传文本到 DeepSeek TTS',
  ocr_image: '上传图片/文档到 DeepSeek OCR',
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

/** 读取同意文件；损坏或缺失返回空记录集，不抛错。 */
async function readConsentFile(path: string): Promise<ConsentFile> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
    if (typeof raw !== 'object' || raw === null) {
      return { schema_version: 1, consents: {} };
    }
    const consents = (raw as { consents?: unknown }).consents;
    if (typeof consents !== 'object' || consents === null) {
      return { schema_version: 1, consents: {} };
    }
    return { schema_version: 1, consents: consents as ConsentFile['consents'] };
  } catch {
    return { schema_version: 1, consents: {} };
  }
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
  // 先读后合并：保留其他 scope 的既有同意，避免互相撤销。
  const current = await readConsentFile(path);
  const next: ConsentFile = {
    schema_version: 1,
    consents: { ...current.consents, [scope]: record },
  };
  await atomicWriteJson(path, next);
  return record;
}

export async function hasConsent(options: ConsentOptions, scope: ConsentScope): Promise<boolean> {
  const vendor = options.vendor ?? 'deepseek';
  const file = await readConsentFile(consentFilePath(options));
  return isConsentRecord(file.consents[scope], scope, vendor);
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

/** 撤销单个 scope 的同意；不影响其他 scope。 */
export async function revokeConsent(options: ConsentOptions, scope: ConsentScope): Promise<void> {
  const path = consentFilePath(options);
  const current = await readConsentFile(path);
  if (current.consents[scope] === undefined) {
    return;
  }
  const consents = { ...current.consents };
  delete consents[scope];
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteJson(path, { schema_version: 1, consents });
}
