import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { atomicWriteFile, atomicWriteJson, redactText, resolveAppStateDir, runDoctor } from '@mediadesk/core';

/**
 * 诊断包（S4-3）：`~/.mediadesk/diagnostics/{ts}/` 目录，含：
 * - manifest.json（文件清单 + sha256）
 * - diagnostics.json（现有脱敏诊断）
 * - doctor.json（真实 doctor 输出）
 * - logs/ 最近 3 个脱敏日志文件
 * 不含密钥/音频/成片/用户正文；断言由测试覆盖。
 */

export interface DiagnosticsBundleInput {
  appDir?: string;
  root: string;
  version: string;
  platform: string;
  arch: string;
  safeStorage: { available: boolean; backend: string; insecure: boolean };
  /** 真实 doctor（可注入以便测试离线）；缺省现场运行 runDoctor。 */
  doctor?: unknown;
  now?: () => Date;
  homeDir?: string;
  /** 测试注入：最多打包日志数（默认 3）。 */
  maxLogs?: number;
}

export interface DiagnosticsBundleResult {
  dir: string;
  files: Array<{ file: string; sha256: string; bytes: number }>;
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

async function sha256File(path: string): Promise<{ sha256: string; bytes: number }> {
  const content = await readFile(path);
  return { sha256: createHash('sha256').update(content).digest('hex'), bytes: content.byteLength };
}

async function listLogs(appDir: string): Promise<Array<{ name: string; path: string; mtimeMs: number }>> {
  const logsDir = join(appDir, 'logs');
  const results: Array<{ name: string; path: string; mtimeMs: number }> = [];
  let entries: string[];
  try {
    entries = await readdir(logsDir);
  } catch {
    return results;
  }
  for (const name of entries) {
    if (!name.endsWith('.jsonl')) {
      continue;
    }
    const path = join(logsDir, name);
    try {
      const metadata = await stat(path);
      if (metadata.isFile()) {
        results.push({ name, path, mtimeMs: metadata.mtimeMs });
      }
    } catch {
      // 跳过不可读文件。
    }
  }
  return results.sort((left, right) => right.mtimeMs - left.mtimeMs);
}

/**
 * 生成诊断包目录。doctor 由调用方注入真实结果（离线可测）；
 * 日志只复制最近 N 个并按行脱敏，避免密钥/家目录泄漏。
 */
export async function writeDiagnosticsBundle(input: DiagnosticsBundleInput): Promise<DiagnosticsBundleResult> {
  const now = input.now?.() ?? new Date();
  const appDir = input.appDir ?? resolveAppStateDir();
  const dir = join(appDir, 'diagnostics', stamp(now));
  const logsOut = join(dir, 'logs');
  await mkdir(logsOut, { recursive: true });

  const redact = (value: string): string =>
    input.homeDir === undefined ? redactText(value) : redactText(value, input.homeDir);

  const doctor = input.doctor ?? (await runDoctor({
    root: input.root,
    strict: false,
    online: false,
    requireJianying: false,
  }));

  const diagnostics = {
    schema_version: 1,
    generated_at: now.toISOString(),
    app: { name: 'MediaDesk', version: input.version },
    runtime: { platform: input.platform, arch: input.arch },
    workspace_root: redact(input.root),
    safe_storage: input.safeStorage,
  };

  await atomicWriteJson(join(dir, 'diagnostics.json'), diagnostics);
  await atomicWriteJson(join(dir, 'doctor.json'), doctor);

  const logs = await listLogs(appDir);
  const selected = logs.slice(0, input.maxLogs ?? 3);
  const logFiles: string[] = [];
  for (const log of selected) {
    try {
      const lines = (await readFile(log.path, 'utf8'))
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0)
        .map((line) => redact(line));
      const target = join(logsOut, log.name);
      await atomicWriteFile(target, `${lines.join('\n')}\n`);
      logFiles.push(`logs/${log.name}`);
    } catch {
      // 单个日志不可读不影响整体。
    }
  }

  const files = ['diagnostics.json', 'doctor.json', ...logFiles];
  const manifestFiles: Array<{ file: string; sha256: string; bytes: number }> = [];
  for (const file of files) {
    const { sha256, bytes } = await sha256File(join(dir, file));
    manifestFiles.push({ file, sha256, bytes });
  }
  const manifest = {
    schema_version: 1,
    generated_at: now.toISOString(),
    app: { name: 'MediaDesk', version: input.version },
    files: manifestFiles,
  };
  await atomicWriteJson(join(dir, 'manifest.json'), manifest);

  return { dir, files: manifestFiles };
}

export interface LogFileInfo {
  name: string;
  bytes: number;
  mtime: string;
}

/** 列出 `logs/` 下的日志文件（文件名/大小/时间，倒序）。 */
export async function listLogFiles(appDir?: string): Promise<LogFileInfo[]> {
  const dir = join(appDir ?? resolveAppStateDir(), 'logs');
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }
  const result: LogFileInfo[] = [];
  for (const name of entries) {
    if (!name.endsWith('.jsonl')) {
      continue;
    }
    try {
      const metadata = await stat(join(dir, name));
      if (metadata.isFile()) {
        result.push({ name, bytes: metadata.size, mtime: metadata.mtime.toISOString() });
      }
    } catch {
      // 跳过。
    }
  }
  return result.sort((left, right) => right.mtime.localeCompare(left.mtime));
}

export interface LogCleanResult {
  removed: string[];
  kept: number;
}

/**
 * 日志清理：只删除 `logs/` 下超过 14 天的文件；最近 5 个任务日志始终保留。
 */
export async function cleanLogFiles(
  options: { appDir?: string; now?: () => Date; retentionDays?: number; keepRecent?: number } = {},
): Promise<LogCleanResult> {
  const now = options.now?.() ?? new Date();
  const retentionMs = (options.retentionDays ?? 14) * 24 * 60 * 60 * 1000;
  const keepRecent = options.keepRecent ?? 5;
  const dir = join(options.appDir ?? resolveAppStateDir(), 'logs');
  const logs = await listLogFiles(options.appDir);
  // listLogFiles 已按 mtime 倒序；前 keepRecent 个保留。
  const protectedNames = new Set(logs.slice(0, keepRecent).map((log) => log.name));
  const removed: string[] = [];
  for (const log of logs) {
    if (protectedNames.has(log.name)) {
      continue;
    }
    if (now.getTime() - Date.parse(log.mtime) > retentionMs) {
      try {
        await unlink(join(dir, log.name));
        removed.push(log.name);
      } catch {
        // 删除失败保留，不阻塞。
      }
    }
  }
  return { removed, kept: logs.length - removed.length };
}
