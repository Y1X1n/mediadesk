import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MdeskError } from '@mediadesk/core';
import { runCli } from '../src/run.js';
import type { CommandContext } from '../src/define.js';
import { command as doctorCommand } from '../src/commands/doctor.command.js';
import { command as accountInitCommand } from '../src/commands/account-init.command.js';
import { command as corpusAddCommand } from '../src/commands/corpus-add.command.js';
import { command as sheetNewCommand } from '../src/commands/sheet-new.command.js';

const DIST_COMMANDS = fileURLToPath(new URL('../dist/commands/', import.meta.url));

beforeEach(() => {
  process.env['MEDIADESK_COMMAND_DIR'] = DIST_COMMANDS;
});

afterEach(() => {
  delete process.env['MEDIADESK_COMMAND_DIR'];
});

interface Capture {
  stdout: string[];
  stderr: string[];
  restore(): void;
}

function captureOutput(): Capture {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const outSpy = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      stdout.push(String(chunk));
      return true;
    });
  const errSpy = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    });
  return {
    stdout,
    stderr,
    restore: () => {
      outSpy.mockRestore();
      errSpy.mockRestore();
    },
  };
}

async function withFixtureCommand(
  body: string,
  fn: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'mdesk-run-'));
  const previous = process.env['MEDIADESK_COMMAND_DIR'];
  process.env['MEDIADESK_COMMAND_DIR'] = dir;
  try {
    await writeFile(join(dir, 'fixture.command.js'), body, 'utf8');
    await fn(dir);
  } finally {
    if (previous === undefined) {
      delete process.env['MEDIADESK_COMMAND_DIR'];
    } else {
      process.env['MEDIADESK_COMMAND_DIR'] = previous;
    }
    await rm(dir, { recursive: true, force: true });
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runCli（进程内）', () => {
  it('--help 与无参数均输出帮助并退出 0', async () => {
    const capture = captureOutput();
    try {
      expect(await runCli({ argv: ['--help'], env: {} })).toBe(0);
      const help = capture.stdout.join('');
      expect(help).toContain('doctor');
      expect(help).toContain('account');
      expect(help).toContain('corpus');
      expect(help).toContain('sheet');

      capture.stdout.length = 0;
      expect(await runCli({ argv: [], env: {} })).toBe(0);
      expect(capture.stdout.join('')).toContain('Usage: mdesk');
    } finally {
      capture.restore();
    }
  });

  it('--version 输出版本并退出 0', async () => {
    const capture = captureOutput();
    try {
      expect(await runCli({ argv: ['--version'], env: {} })).toBe(0);
      expect(capture.stdout.join('').trim()).toBe('0.1.0');
    } finally {
      capture.restore();
    }
  });

  it('桩命令 doctor 在 JSON 模式输出 envelope 并退出 6', async () => {
    const capture = captureOutput();
    try {
      expect(await runCli({ argv: ['doctor', '--json'], env: {} })).toBe(6);
      const lines = capture.stdout.join('').trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as { ok: boolean; error: { code: string } };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe('MD_NOT_IMPLEMENTED');
      expect(capture.stderr.join('')).toContain('MD_NOT_IMPLEMENTED');
    } finally {
      capture.restore();
    }
  });

  it('未知命令与类型错误映射为用法错误 2', async () => {
    const capture = captureOutput();
    try {
      expect(await runCli({ argv: ['no-such-command', '--json'], env: {} })).toBe(2);
      const envelope = JSON.parse(capture.stdout.join('').trim()) as {
        ok: boolean;
        error: { code: string };
      };
      expect(envelope).toEqual(expect.objectContaining({ ok: false }));
      expect(envelope.error.code).toBe('MD_USAGE');
      expect(capture.stderr.length).toBeGreaterThan(0);
    } finally {
      capture.restore();
    }
  });

  it('未知命令人类模式输出去向 stderr 并含建议', async () => {
    const capture = captureOutput();
    try {
      expect(await runCli({ argv: ['no-such-command'], env: {} })).toBe(2);
      expect(capture.stdout.join('')).toBe('');
      expect(capture.stderr.join('')).toContain('建议');
    } finally {
      capture.restore();
    }
  });

  it('夹具命令成功：JSON 单行、警告到 stderr、全局选项生效', async () => {
    const capture = captureOutput();
    try {
      await withFixtureCommand(
        `export const command = {
          path: ['fixture', 'ping'],
          summary: 'fixture',
          run: async (_argv, ctx) => ({
            data: { ping: 'pong', root: ctx.root, rootSource: ctx.rootSource, color: ctx.color },
            warnings: ['w1'],
          }),
        };\n`,
        async () => {
          const code = await runCli({
            argv: ['fixture', 'ping', '--json', '--root', './sandbox', '--no-color'],
            env: {},
          });
          expect(code).toBe(0);
          const lines = capture.stdout.join('').trim().split('\n');
          expect(lines).toHaveLength(1);
          const envelope = JSON.parse(lines[0]!) as {
            ok: boolean;
            command: string;
            data: { ping: string; rootSource: string; color: boolean };
            warnings: string[];
          };
          expect(envelope).toEqual(
            expect.objectContaining({
              ok: true,
              command: 'fixture ping',
              data: expect.objectContaining({
                ping: 'pong',
                rootSource: 'flag',
                color: false,
              }),
              warnings: ['w1'],
            }),
          );
          expect(capture.stderr.join('')).toContain('w1');
        },
      );
    } finally {
      capture.restore();
    }
  });

  it('夹具命令人类模式输出 human/summary', async () => {
    const capture = captureOutput();
    try {
      await withFixtureCommand(
        `export const command = {
          path: ['fixture', 'human'],
          summary: 'fixture human',
          run: async () => ({ human: '人类可读摘要' }),
        };\n`,
        async () => {
          const code = await runCli({ argv: ['fixture', 'human'], env: {} });
          expect(code).toBe(0);
          expect(capture.stdout.join('')).toContain('人类可读摘要');
        },
      );
    } finally {
      capture.restore();
    }
  });

  it('夹具命令抛错：人类模式输出错误与 remediation，verbose 输出 details', async () => {
    const capture = captureOutput();
    try {
      await withFixtureCommand(
        `export const command = {
           path: ['fixture', 'fail'],
           summary: 'fixture fail',
           run: async () => {
             throw new Error('坏数据');
           },
         };\n`,
        async () => {
          const code = await runCli({ argv: ['fixture', 'fail', '--verbose'], env: {} });
          expect(code).toBe(6);
          expect(capture.stderr.join('')).toContain('MD_INTERNAL');
          expect(capture.stderr.join('')).toContain('详情');
        },
      );
    } finally {
      capture.restore();
    }
  });

  it('四个桩命令直接调用均返回 MD_NOT_IMPLEMENTED', () => {
    const dummy = {} as CommandContext;
    for (const command of [
      doctorCommand,
      accountInitCommand,
      corpusAddCommand,
      sheetNewCommand,
    ]) {
      let thrown: unknown;
      try {
        command.run([], dummy);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(MdeskError);
      expect(thrown).toMatchObject({ code: 'MD_NOT_IMPLEMENTED', exitCode: 6 });
    }
  });
});