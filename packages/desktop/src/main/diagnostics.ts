import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  atomicWriteFile,
  redactText,
  resolveAppStateDir,
} from '@mediadesk/core';

export interface DiagnosticsInput {
  appDir?: string;
  version: string;
  root: string;
  platform: string;
  arch: string;
  safeStorage: { available: boolean; backend: string; insecure: boolean };
  /** 已脱敏日志行（调用方负责 redact；这里再兜底一次）。 */
  logs?: string[];
  ffmpeg?: { version: string | null; source: string | null };
  now?: () => Date;
}

export interface DiagnosticsResult {
  file: string;
  bytes: number;
}

function safeStamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

/**
 * 诊断 JSON：版本/平台/工作区根脱敏/doctor/safeStorage/FFmpeg 信息；
 * 不含密钥、音频、成片、绝对家目录。
 */
export async function writeDiagnostics(input: DiagnosticsInput): Promise<DiagnosticsResult> {
  const now = input.now?.() ?? new Date();
  const appDir = input.appDir ?? resolveAppStateDir();
  const dir = join(appDir, 'diagnostics');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${safeStamp(now)}.json`);
  const payload = {
    schema_version: 1,
    generated_at: now.toISOString(),
    app: { name: 'MediaDesk', version: input.version },
    runtime: { platform: input.platform, arch: input.arch },
    workspace_root: redactText(input.root),
    safe_storage: input.safeStorage,
    ffmpeg: input.ffmpeg ?? { version: null, source: null },
    logs: (input.logs ?? []).map((line) => redactText(line)),
  };
  const content = `${JSON.stringify(payload, null, 2)}\n`;
  await atomicWriteFile(file, content);
  return { file, bytes: Buffer.byteLength(content, 'utf8') };
}

/** 读取最近一次诊断（供 UI 展示；已脱敏）。 */
export async function readLatestDiagnostics(appDir?: string): Promise<unknown | undefined> {
  const dir = join(appDir ?? resolveAppStateDir(), 'diagnostics');
  const { readdir } = await import('node:fs/promises');
  let entries: string[];
  try {
    entries = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  } catch {
    return undefined;
  }
  const latest = entries.at(-1);
  if (latest === undefined) {
    return undefined;
  }
  return JSON.parse(await readFile(join(dir, latest), 'utf8')) as unknown;
}
