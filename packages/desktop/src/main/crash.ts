import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { redactText, resolveAppStateDir } from '@mediadesk/core';

/**
 * 崩溃捕获（S4-3）：记录脱敏崩溃事件到 `logs/crash-<ts>.jsonl`。
 * 仅本地文件，不做云端上报；message/stack 经 redactText（去密钥/家目录）。
 * 启动时读取最近一次崩溃记录，供 UI 提示“上次异常退出”。
 */

export type CrashKind =
  | 'render-process-gone'
  | 'child-process-gone'
  | 'uncaughtException'
  | 'unhandledRejection';

export interface CrashRecord {
  schema_version: 1;
  at: string;
  kind: CrashKind;
  message: string;
  stack: string | null;
  details: Record<string, string | number | boolean | null>;
}

export interface CrashLoggerOptions {
  appDir?: string;
  now?: () => Date;
  homeDir?: string;
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

function crashDir(appDir?: string): string {
  return join(appDir ?? resolveAppStateDir(), 'logs');
}

function serializeError(error: unknown): { message: string; stack: string | null } {
  if (error instanceof Error) {
    return { message: error.message, stack: error.stack ?? null };
  }
  return { message: typeof error === 'string' ? error : JSON.stringify(error), stack: null };
}

/** 写入一条崩溃记录；返回文件路径。仅记录脱敏文本，不落任何原始对象。 */
export async function recordCrash(
  kind: CrashKind,
  error: unknown,
  details: Record<string, string | number | boolean | null> = {},
  options: CrashLoggerOptions = {},
): Promise<string> {
  const now = options.now?.() ?? new Date();
  const dir = crashDir(options.appDir);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `crash-${stamp(now)}.jsonl`);
  const { message, stack } = serializeError(error);
  const home = options.homeDir;
  const redact = (value: string): string =>
    home === undefined ? redactText(value) : redactText(value, home);
  const record: CrashRecord = {
    schema_version: 1,
    at: now.toISOString(),
    kind,
    message: redact(message),
    stack: stack === null ? null : redact(stack),
    details: Object.fromEntries(
      Object.entries(details).map(([key, value]) => [
        key,
        typeof value === 'string' ? redact(value) : value,
      ]),
    ),
  };
  await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8');
  return file;
}

/** 读取最近一次崩溃记录（供启动提示）；无记录返回 undefined。 */
export async function readLatestCrash(appDir?: string): Promise<CrashRecord | undefined> {
  const dir = crashDir(appDir);
  const { readdir, readFile } = await import('node:fs/promises');
  let entries: string[];
  try {
    entries = (await readdir(dir)).filter((name) => /^crash-.*\.jsonl$/.test(name)).sort();
  } catch {
    return undefined;
  }
  const latest = entries.at(-1);
  if (latest === undefined) {
    return undefined;
  }
  try {
    const lines = (await readFile(join(dir, latest), 'utf8'))
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    const last = lines.at(-1);
    if (last === undefined) {
      return undefined;
    }
    return JSON.parse(last) as CrashRecord;
  } catch {
    return undefined;
  }
}
