import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

describe('cli / 命令发现与退出码', () => {
  it('--help 列出 doctor/account/corpus/sheet', () => {
    const result = runCli(['--help']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('doctor');
    expect(result.stdout).toContain('account');
    expect(result.stdout).toContain('corpus');
    expect(result.stdout).toContain('sheet');
  });

  it('--version 输出 CLI 版本号', () => {
    const result = runCli(['--version']);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('0.1.0');
  });

  it('未知命令返回用法错误 2', () => {
    const result = runCli(['no-such-command']);
    expect(result.status).toBe(2);
  });

  it('未知命令在 JSON 模式仍只输出一行 envelope', () => {
    const result = runCli(['no-such-command', '--json']);
    expect(result.status).toBe(2);
    const lines = result.stdout.trim().split('\n');
    expect(lines).toHaveLength(1);
    const envelope = JSON.parse(lines[0]!) as { ok: boolean; error: { code: string } };
    expect(envelope.ok).toBe(false);
    expect(envelope.error.code).toBe('MD_USAGE');
  });

  const usageCases = [
    ['doctor', '--strict', '--json'],
    ['account', '--json'],
    ['account', 'badsub', '--json'],
    ['doctor', 'extra', '--json'],
  ] as const;
  for (const args of usageCases) {
    it(`子命令用法错误输出 JSON envelope 并退出 2：${args.join(' ')}`, () => {
      const result = runCli([...args]);
      expect(result.status).toBe(2);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        command: string;
        error: { code: string };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe('MD_USAGE');
      expect(envelope.command.length).toBeGreaterThan(0);
      expect(result.stderr).toContain('MD_USAGE');
      expect(result.stderr).not.toContain('error:');
    });
  }

  it('--json 无命令时帮助写 stderr 且退出 0', () => {
    const result = runCli(['--json']);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('Usage: mdesk');
    expect(result.stderr).toContain('Commands:');
  });

  it('桩命令 doctor 输出 MD_NOT_IMPLEMENTED 且退出 6', () => {
    const result = runCli(['doctor', '--json']);
    expect(result.status).toBe(6);
    const lines = result.stdout.trim().split('\n');
    expect(lines).toHaveLength(1);
    const envelope = JSON.parse(lines[0]!) as { ok: boolean; error: { code: string } };
    expect(envelope.ok).toBe(false);
    expect(envelope.error.code).toBe('MD_NOT_IMPLEMENTED');
  });

  it('嵌套桩命令保留完整命令名并退出 6', () => {
    const result = runCli(['account', 'init', '--json']);
    expect(result.status).toBe(6);
    const envelope = JSON.parse(result.stdout.trim()) as {
      ok: boolean;
      command: string;
      error: { code: string };
    };
    expect(envelope.command).toBe('account init');
    expect(envelope.error.code).toBe('MD_NOT_IMPLEMENTED');
  });

  it('夹具命令可被自动发现并执行（JSON 单行 envelope）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-fixture-'));
    try {
      await writeFile(
        join(dir, 'fixture.command.js'),
        `export const command = { path: ['fixture', 'ping'], summary: 'fixture', run: async (_argv, ctx) => ({ data: { ping: 'pong', root: ctx.root, rootSource: ctx.rootSource }, warnings: [] }) };\n`,
      );
      const result = runCli(['--root', './sandbox', '--json', 'fixture', 'ping'], {
        MEDIADESK_COMMAND_DIR: dir,
      });
      expect(result.status).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        command: string;
        data: { ping: string; root: string; rootSource: string };
      };
      expect(envelope).toEqual(
        expect.objectContaining({
          ok: true,
          command: 'fixture ping',
          data: {
            ping: 'pong',
            root: '<root>',
            rootSource: 'flag',
          },
        }),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('重复叶子路径启动失败并退出 6', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-duplicate-'));
    const body = `export const command = { path: ['dup'], summary: 'dup', run: async () => ({}) };\n`;
    try {
      await writeFile(join(dir, 'a.command.js'), body);
      await writeFile(join(dir, 'b.command.js'), body);
      const result = runCli(['--json'], { MEDIADESK_COMMAND_DIR: dir });
      expect(result.status).toBe(6);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as { ok: boolean; error: { code: string } };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe('MD_COMMAND_DUPLICATE');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});