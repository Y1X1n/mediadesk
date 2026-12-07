import { appendFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteJson, redactText, resolveAppStateDir } from '@mediadesk/core';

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

/** 读取最近一次未确认的崩溃记录及其文件名；无（或已确认）返回 undefined。 */
export async function readUnacknowledgedCrash(
  appDir?: string,
): Promise<{ fileName: string; record: CrashRecord } | undefined> {
  const dir = crashDir(appDir);
  const acked = await readCrashAck(appDir);
  let entries: string[];
  try {
    entries = (await readdir(dir)).filter((name) => /^crash-.*\.jsonl$/.test(name)).sort();
  } catch {
    return undefined;
  }
  // 从最新往前找第一条未确认的崩溃。
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const name = entries[index] as string;
    if (acked.has(name)) {
      continue;
    }
    try {
      const lines = (await readFile(join(dir, name), 'utf8'))
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0);
      const last = lines.at(-1);
      if (last === undefined) {
        continue;
      }
      return { fileName: name, record: JSON.parse(last) as CrashRecord };
    } catch {
      // 损坏记录跳过，继续向前找。
    }
  }
  return undefined;
}

export const CRASH_ACK_FILE = '.crash-ack.json';

interface CrashAckFile {
  schema_version: 1;
  acked: string[];
}

/** 文件名合法性：crash-<ts>.jsonl，禁止路径穿越。 */
export function isValidCrashFileName(fileName: string): boolean {
  return /^crash-[A-Za-z0-9._-]+\.jsonl$/.test(fileName) && !fileName.includes('..');
}

async function readCrashAck(appDir?: string): Promise<Set<string>> {
  const path = join(crashDir(appDir), CRASH_ACK_FILE);
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as Partial<CrashAckFile>;
    if (Array.isArray(raw.acked)) {
      return new Set(raw.acked.filter((name): name is string => typeof name === 'string'));
    }
  } catch {
    // 缺失/损坏视为无确认记录。
  }
  return new Set();
}

/**
 * 确认（关闭）某条崩溃提示：把文件名记入 logs/.crash-ack.json（原子写），
 * 之后 readUnacknowledgedCrash / IPC 不再返回该条；仍保留原始崩溃日志供诊断。
 */
export async function ackCrash(appDir: string | undefined, fileName: string): Promise<void> {
  if (!isValidCrashFileName(fileName)) {
    throw new Error(`非法崩溃文件名：${fileName}`);
  }
  const dir = crashDir(appDir);
  await mkdir(dir, { recursive: true });
  const existing = await readCrashAck(appDir);
  existing.add(fileName);
  const value: CrashAckFile = { schema_version: 1, acked: [...existing].sort() };
  await atomicWriteJson(join(dir, CRASH_ACK_FILE), value);
}

/** 可测试的崩溃捕获安装器：注入 app/proc/exit，避免真实杀进程。 */
export interface CrashCaptureDeps {
  /** Electron app：仅用 on('render-process-gone'|'child-process-gone') 与 exit(code)。 */
  app: {
    on(event: string, listener: (...args: never[]) => void): unknown;
    exit(code: number): void;
  };
  /** Node process：仅用 on('uncaughtException'|'unhandledRejection')。 */
  proc: {
    on(event: string, listener: (...args: never[]) => void): unknown;
  };
  /** 退出钩子（默认真实 app.exit）；测试可注入断言退出发生在落盘之后。 */
  exit?: (code: number) => void;
  appDir?: string;
  now?: () => Date;
  homeDir?: string;
}

/**
 * 安装崩溃捕获（S4-3）：
 * - render/child-process-gone：记录（Electron 自行处理渲染进程崩溃）。
 * - uncaughtException：**先 await 落盘再 app.exit(1)**，避免主进程带未知状态继续运行或丢日志。
 * - unhandledRejection：落盘但不退出（Electron 常见做法），不静默。
 */
export function installCrashCapture(deps: CrashCaptureDeps): void {
  const exit = deps.exit ?? ((code: number) => deps.app.exit(code));
  const write = (
    kind: CrashKind,
    error: unknown,
    details: Record<string, string | number | boolean | null> = {},
  ): Promise<string> =>
    recordCrash(kind, error, details, {
      ...(deps.appDir === undefined ? {} : { appDir: deps.appDir }),
      ...(deps.now === undefined ? {} : { now: deps.now }),
      ...(deps.homeDir === undefined ? {} : { homeDir: deps.homeDir }),
    });

  deps.app.on('render-process-gone', ((_event: unknown, _contents: unknown, details: { reason: string; exitCode: number }) => {
    void write('render-process-gone', new Error(`renderer gone: ${details.reason}`), {
      reason: details.reason,
      exitCode: details.exitCode,
    }).catch(() => undefined);
  }) as (...args: never[]) => void);

  deps.app.on('child-process-gone', ((_event: unknown, details: { type: string; reason: string; exitCode?: number }) => {
    void write('child-process-gone', new Error(`child gone: ${details.reason}`), {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode ?? null,
    }).catch(() => undefined);
  }) as (...args: never[]) => void);

  deps.proc.on('uncaughtException', ((error: unknown) => {
    void write('uncaughtException', error)
      .catch(() => undefined)
      .finally(() => {
        exit(1);
      });
  }) as (...args: never[]) => void);

  deps.proc.on('unhandledRejection', ((reason: unknown) => {
    // 记录但不退出：未处理的 Promise 拒绝不应直接终止主进程。
    void write('unhandledRejection', reason).catch(() => undefined);
  }) as (...args: never[]) => void);
}
