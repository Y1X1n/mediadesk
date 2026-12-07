import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LICENSE_FEATURE_FLAGS,
  NullLicenseProvider,
  licenseStatusLabel,
} from '@mediadesk/core';
import { readLatestCrash, recordCrash } from '../src/main/crash.js';
import { installCrashCapture } from '../src/main/crash.js';
import { ackCrash, readUnacknowledgedCrash, isValidCrashFileName } from '../src/main/crash.js';
import {
  cleanLogFiles,
  listLogFiles,
  writeDiagnosticsBundle,
} from '../src/main/diagnostics-bundle.js';

const NOW = () => new Date('2026-06-01T12:00:00.000Z');

describe('License 占位（NullLicenseProvider）', () => {
  it('恒为未启用、能力位默认关闭、无网络依赖；显示文案明确“接口预留”', async () => {
    const provider = new NullLicenseProvider();
    const status = await provider.getStatus();
    expect(status).toEqual({ active: false, plan: null, expiresAt: null });
    expect(await provider.hasFeature('license.advanced')).toBe(false);
    expect(await provider.hasFeature('license.multi_account')).toBe(false);
    // 能力位默认全部 false（不得默认开启）。
    expect(Object.values(LICENSE_FEATURE_FLAGS).every((value) => value === false)).toBe(true);
    expect(licenseStatusLabel(status)).toContain('未启用（接口预留）');
    // 状态只有这三个字段，不暴露任何密钥/凭据。
    expect(Object.keys(status).sort()).toEqual(['active', 'expiresAt', 'plan']);
  });
});

describe('崩溃捕获（本地脱敏 jsonl）', () => {
  it('记录崩溃并脱敏 sk-key/Bearer/家目录；读回最近一次记录', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-crash-'));
    try {
      const home = 'C:\\Users\\tester';
      const error = new Error(`boom at ${home}\\secret sk-abcdef1234567890abcdef Bearer token-value`);
      error.stack = `Error: boom\n    at ${home}\\work\\app.js:1:1`;
      const file = await recordCrash(
        'uncaughtException',
        error,
        { path: `${home}\\media\\final.mp4`, attempt: 2 },
        { appDir, now: NOW, homeDir: home },
      );
      expect(file).toContain(join('logs', 'crash-'));
      const raw = await readFile(file, 'utf8');
      expect(raw).not.toContain('sk-abcdef1234567890abcdef');
      expect(raw).not.toContain('token-value');
      expect(raw).not.toContain(home);
      expect(raw).toContain('~');
      expect(raw).toContain('"kind":"uncaughtException"');

      const latest = await readLatestCrash(appDir);
      expect(latest).toMatchObject({ kind: 'uncaughtException', details: { attempt: 2 } });
      expect(latest?.message).toContain('sk-***');
      expect(latest?.message).toContain('Bearer ***');
      expect(latest?.message).not.toContain(home);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('无记录返回 undefined；非 Error 值也能记录', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-crash-'));
    try {
      expect(await readLatestCrash(appDir)).toBeUndefined();
      await recordCrash('unhandledRejection', 'string-reason', { type: 'utility' }, { appDir, now: NOW });
      const latest = await readLatestCrash(appDir);
      expect(latest?.message).toBe('string-reason');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('致命异常：先落盘再退出（D1）', () => {
  /** 假 app/proc：捕获监听器，便于手动触发。 */
  function fakeDeps(appDir: string) {
    const appListeners = new Map<string, (...args: unknown[]) => void>();
    const procListeners = new Map<string, (...args: unknown[]) => void>();
    const exits: number[] = [];
    const app = {
      on(event: string, listener: (...args: never[]) => void) {
        appListeners.set(event, listener as (...args: unknown[]) => void);
        return app;
      },
      exit(code: number) {
        exits.push(code);
      },
    };
    const proc = {
      on(event: string, listener: (...args: never[]) => void) {
        procListeners.set(event, listener as (...args: unknown[]) => void);
        return proc;
      },
    };
    installCrashCapture({
      app,
      proc,
      exit: (code) => exits.push(code),
      appDir,
      now: NOW,
    });
    return { appListeners, procListeners, exits };
  }

  it('uncaughtException：先写日志（文件已存在且内容完整）后才 exit(1)', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-crash-install-'));
    try {
      const { procListeners, exits } = fakeDeps(appDir);
      const handler = procListeners.get('uncaughtException');
      expect(handler).toBeDefined();

      handler!(new Error('fatal boom'));
      // 处理器返回时落盘与退出已完成（await 链）。
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));

      // 已退出且退出码为 1。
      expect(exits).toEqual([1]);
      // 退出时日志已落盘（readLatestCrash 可读回）。
      const latest = await readLatestCrash(appDir);
      expect(latest?.kind).toBe('uncaughtException');
      expect(latest?.message).toContain('fatal boom');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('unhandledRejection：写日志但不退出（不静默）', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-crash-install-'));
    try {
      const { procListeners, exits } = fakeDeps(appDir);
      const handler = procListeners.get('unhandledRejection');
      expect(handler).toBeDefined();

      handler!('promise-reason');
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));

      expect(exits).toEqual([]);
      const latest = await readLatestCrash(appDir);
      expect(latest?.kind).toBe('unhandledRejection');
      expect(latest?.message).toBe('promise-reason');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('崩溃提示确认（D2）', () => {
  it('写崩溃 → 读有（带 fileName）→ ack → 读 null；新崩溃仍能提示', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-crash-ack-'));
    try {
      const firstFile = await recordCrash(
        'uncaughtException',
        new Error('first crash'),
        {},
        { appDir, now: () => new Date('2026-06-01T10:00:00.000Z') },
      );
      const first = await readUnacknowledgedCrash(appDir);
      expect(first?.record.message).toBe('first crash');
      expect(first?.fileName).toMatch(/^crash-.*\.jsonl$/);
      expect(firstFile.endsWith(first!.fileName)).toBe(true);

      await ackCrash(appDir, first!.fileName);
      // ack 后不再返回该条。
      expect(await readUnacknowledgedCrash(appDir)).toBeUndefined();

      // 更晚的一条崩溃仍能提示（不被旧 ack 屏蔽）。
      await recordCrash(
        'unhandledRejection',
        'second crash',
        {},
        { appDir, now: () => new Date('2026-06-02T10:00:00.000Z') },
      );
      const second = await readUnacknowledgedCrash(appDir);
      expect(second?.record.message).toBe('second crash');
      expect(second?.fileName).not.toBe(first?.fileName);

      // ack 文件内容正确。
      const ack = JSON.parse(await readFile(join(appDir, 'logs', '.crash-ack.json'), 'utf8')) as {
        schema_version: number;
        acked: string[];
      };
      expect(ack.schema_version).toBe(1);
      expect(ack.acked).toContain(first!.fileName);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('非法 fileName 被拒（路径穿越/非法名），不写 ack 文件', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-crash-ack-'));
    try {
      for (const bad of ['../crash-evil.jsonl', 'crash-a/../b.jsonl', 'evil.jsonl', 'crash-.jsonl', 'crash-x.txt']) {
        expect(isValidCrashFileName(bad)).toBe(false);
        await expect(ackCrash(appDir, bad)).rejects.toThrow();
      }
      expect(await readFile(join(appDir, 'logs', '.crash-ack.json'), 'utf8').catch(() => undefined)).toBeUndefined();
      // 合法名可确认。
      expect(isValidCrashFileName('crash-2026-06-01T10-00-00-000Z.jsonl')).toBe(true);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('诊断包（真实 doctor/文件系统）', () => {
  it('生成目录含 manifest/diagnostics/doctor/logs，逐文件 sha256 一致且不含密钥', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-diagb-'));
    try {
      const logsDir = join(appDir, 'logs');
      await mkdir(logsDir, { recursive: true });
      await writeFile(
        join(logsDir, 't_11112222.jsonl'),
        `${JSON.stringify({ ts: '2026-06-01T00:00:00.000Z', level: 'info', event: 'queued', message: 'key sk-LEAK1234567890abcdef' })}\n`,
        'utf8',
      );
      await writeFile(join(logsDir, 't_22223333.jsonl'), '{"message":"Bearer abcdef"}\n', 'utf8');
      // 4 个日志只取最近 3 个。
      for (const id of ['t_33334444', 't_44445555']) {
        await writeFile(join(logsDir, `${id}.jsonl`), '{"ok":true}\n', 'utf8');
      }

      // 明确让含密钥的日志成为最新（保证被选入 3 个）。
      const { utimes } = await import('node:fs/promises');
      const newest = new Date('2027-01-01T00:00:00.000Z');
      await utimes(join(logsDir, 't_11112222.jsonl'), newest, newest);
      const doctor = { checks: [], channels: [], summary: { pass: 0, warn: 0, fail: 0 } };
      const bundle = await writeDiagnosticsBundle({
        appDir,
        root: join(appDir, 'workspace'),
        version: '0.1.0',
        platform: 'win32',
        arch: 'x64',
        safeStorage: { available: true, backend: 'safeStorage', insecure: false },
        doctor,
        now: NOW,
        maxLogs: 3,
      });
      expect((await stat(bundle.dir)).isDirectory()).toBe(true);
      expect((await stat(join(bundle.dir, 'manifest.json'))).isFile()).toBe(true);
      expect((await stat(join(bundle.dir, 'doctor.json'))).isFile()).toBe(true);
      expect((await stat(join(bundle.dir, 'diagnostics.json'))).isFile()).toBe(true);
      expect(bundle.files.map((entry) => entry.file)).toEqual(
        expect.arrayContaining(['diagnostics.json', 'doctor.json']),
      );
      // 日志最多 3 个。
      const logFiles = bundle.files.filter((entry) => entry.file.startsWith('logs/'));
      expect(logFiles).toHaveLength(3);

      // manifest 与实际文件一致（真实 sha256）。
      const manifest = JSON.parse(await readFile(join(bundle.dir, 'manifest.json'), 'utf8')) as {
        files: Array<{ file: string; sha256: string; bytes: number }>;
      };
      expect(manifest.files).toEqual(bundle.files);
      for (const entry of manifest.files) {
        const content = await readFile(join(bundle.dir, entry.file));
        expect(content.byteLength).toBe(entry.bytes);
        const { createHash } = await import('node:crypto');
        expect(createHash('sha256').update(content).digest('hex')).toBe(entry.sha256);
      }

      // 不含密钥：所有文件文本均脱敏。
      const texts = await Promise.all(
        manifest.files.map(async (entry) => readFile(join(bundle.dir, entry.file), 'utf8')),
      );
      const joined = texts.join('\n');
      expect(joined).not.toContain('sk-LEAK1234567890abcdef');
      expect(joined).not.toContain('Bearer abcdef');
      expect(joined).toContain('sk-***');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('日志保留/清理', () => {
  it('只删超过 14 天的文件；最近 5 个任务日志始终保留；list 返回大小/时间', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-logs-'));
    try {
      const logsDir = join(appDir, 'logs');
      await mkdir(logsDir, { recursive: true });
      const now = new Date('2026-06-15T00:00:00.000Z');
      // 6 个旧文件（>14 天）与 2 个新文件。
      const oldNames: string[] = [];
      for (let index = 0; index < 6; index += 1) {
        const name = `t_0000000${String(index)}.jsonl`;
        oldNames.push(name);
        await writeFile(join(logsDir, name), '{"old":true}\n', 'utf8');
        const { utimes } = await import('node:fs/promises');
        const oldTime = new Date(now.getTime() - (30 + index) * 24 * 60 * 60 * 1000);
        await utimes(join(logsDir, name), oldTime, oldTime);
      }
      for (const name of ['t_99999998.jsonl', 't_99999999.jsonl']) {
        await writeFile(join(logsDir, name), '{"new":true}\n', 'utf8');
      }
      // 让两个新文件 mtime 最新。
      const { utimes } = await import('node:fs/promises');
      const fresh = new Date(now.getTime() - 1000);
      await utimes(join(logsDir, 't_99999998.jsonl'), fresh, fresh);
      await utimes(join(logsDir, 't_99999999.jsonl'), fresh, fresh);

      const listed = await listLogFiles(appDir);
      expect(listed).toHaveLength(8);
      // 最近 5 个（2 新 + 3 旧）保留；6 旧中仅 1 个超过 14 天且非最近 5 个。
      expect(listed[0]?.bytes).toBeGreaterThan(0);
      expect(listed[0]?.mtime).toMatch(/^\d{4}-\d{2}-\d{2}T/);

      const cleaned = await cleanLogFiles({ appDir, now: () => now });
      // 最近 5 个保留（2 新 + 3 最新旧文件）；其余 3 个旧文件（>14 天）删除。
      expect(cleaned.removed).toHaveLength(3);
      expect(cleaned.kept).toBe(5);
      expect(await listLogFiles(appDir)).toHaveLength(5);
      // 最近 5 个中的旧文件仍在。
      expect(cleaned.removed).not.toContain('t_00000000.jsonl');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
