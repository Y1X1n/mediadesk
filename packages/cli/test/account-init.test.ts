import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT_ID = 'acc_cli';

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mdesk-cli-account-'));
}

function runAccount(args: string[]): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [MAIN, 'account', 'init', ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1' },
  });
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
}

describe('mdesk account init 集成', () => {
  it('JSON 成功：单行 envelope、相对 paths、handbook 落盘、warning 仅在 stderr', async () => {
    const root = await tempRoot();
    try {
      const result = runAccount(['--id', ACCOUNT_ID, '--mode', '1', '--root', root, '--json']);
      expect(result.status).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as {
        ok: boolean;
        command: string;
        data: {
          accountId: string;
          mode: number;
          paths: Record<string, string>;
        };
        warnings: string[];
      };
      expect(envelope.ok).toBe(true);
      expect(envelope.command).toBe('account init');
      expect(envelope.data.accountId).toBe(ACCOUNT_ID);
      expect(envelope.data.mode).toBe(1);
      expect(envelope.data.paths).toEqual({
        account: `workspaces/${ACCOUNT_ID}`,
        handbook: `workspaces/${ACCOUNT_ID}/handbook.json`,
        corpus: `workspaces/${ACCOUNT_ID}/corpus`,
        sheets: `workspaces/${ACCOUNT_ID}/sheets`,
      });
      expect(JSON.stringify(envelope.data.paths)).not.toContain(root);
      expect(envelope.warnings[0]).toContain('master_template');
      expect(result.stderr).toContain('警告: master_template');
      expect(result.stdout).not.toContain(root);

      const handbook = await readJson(
        join(root, 'workspaces', ACCOUNT_ID, 'handbook.json'),
      );
      expect(handbook).toMatchObject({
        schema_version: 1,
        account_id: ACCOUNT_ID,
        display_name: ACCOUNT_ID,
        mode: 1,
      });
      expect('matrix_group_id' in handbook).toBe(false);
      expect(existsSync(join(root, 'workspaces', ACCOUNT_ID, 'corpus'))).toBe(true);
      expect(existsSync(join(root, 'workspaces', ACCOUNT_ID, 'sheets'))).toBe(true);
      expect(existsSync(join(root, 'workspaces', ACCOUNT_ID, '.lock'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('Mode-1 与 Mode-3 物理隔离；Mode-3 写入 matrix_group_id', async () => {
    const root = await tempRoot();
    try {
      const first = runAccount(['--id', 'acc_one', '--mode', '1', '--root', root, '--json']);
      const second = runAccount([
        '--id',
        'acc_three',
        '--mode',
        '3',
        '--name',
        '矩阵号',
        '--role',
        '口播',
        '--audience',
        '职场人',
        '--matrix-group',
        'matrix_group_1',
        '--root',
        root,
        '--json',
      ]);
      expect(first.status).toBe(0);
      expect(second.status).toBe(0);

      const one = await readJson(join(root, 'workspaces', 'acc_one', 'handbook.json'));
      const three = await readJson(join(root, 'workspaces', 'acc_three', 'handbook.json'));
      expect('matrix_group_id' in one).toBe(false);
      expect(three).toMatchObject({
        account_id: 'acc_three',
        display_name: '矩阵号',
        mode: 3,
        matrix_group_id: 'matrix_group_1',
      });
      expect(existsSync(join(root, 'workspaces', 'acc_one', 'handbook.json'))).toBe(true);
      expect(existsSync(join(root, 'workspaces', 'acc_three', 'handbook.json'))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('重复创建退出 4，JSON failure envelope 单行', async () => {
    const root = await tempRoot();
    try {
      expect(
        runAccount(['--id', ACCOUNT_ID, '--mode', '1', '--root', root, '--json']).status,
      ).toBe(0);
      const result = runAccount([
        '--id',
        ACCOUNT_ID,
        '--mode',
        '2',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(4);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const envelope = JSON.parse(lines[0]!) as { ok: boolean; error: { code: string } };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe('MD_ACC_EXISTS');
      expect(result.stderr).toContain('MD_ACC_EXISTS');
      const handbook = await readJson(
        join(root, 'workspaces', ACCOUNT_ID, 'handbook.json'),
      );
      expect(handbook.mode).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法 ID 退出 1 且不创建根/账号目录', async () => {
    const parent = await tempRoot();
    const root = join(parent, 'not-created');
    try {
      const result = runAccount(['--id', 'a1', '--mode', '1', '--root', root, '--json']);
      expect(result.status).toBe(1);
      const envelope = JSON.parse(result.stdout.trim()) as { error: { code: string } };
      expect(envelope.error.code).toBe('MD_ACC_INVALID_ID');
      expect(existsSync(root)).toBe(false);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it('父路径不可用退出 3，不产生半账号目录', async () => {
    const parent = await tempRoot();
    try {
      const blocker = join(parent, 'blocker');
      await writeFile(blocker, 'x', 'utf8');
      const root = join(blocker, 'workspace');
      const result = runAccount([
        '--id',
        ACCOUNT_ID,
        '--mode',
        '1',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(3);
      const envelope = JSON.parse(result.stdout.trim()) as { error: { code: string } };
      expect(envelope.error.code).toBe('MD_ROOT_NOT_WRITABLE');
      expect(existsSync(root)).toBe(false);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it('人类模式输出固定成功文案，warning 在 stderr', async () => {
    const root = await tempRoot();
    try {
      const result = runAccount([
        '--id',
        ACCOUNT_ID,
        '--mode',
        '1',
        '--root',
        root,
      ]);
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe(`已创建账号 ${ACCOUNT_ID}（Mode-1）`);
      expect(result.stderr).toContain('警告: master_template');
      expect(result.stdout).not.toContain(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('缺少必填 --id 或 --mode 返回用法错误 2', async () => {
    const root = await tempRoot();
    try {
      const missingMode = runAccount(['--id', ACCOUNT_ID, '--root', root, '--json']);
      expect(missingMode.status).toBe(2);
      const missingId = runAccount(['--mode', '1', '--root', root, '--json']);
      expect(missingId.status).toBe(2);
      expect(existsSync(join(root, 'workspaces'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('已有模板时不产生 warning', async () => {
    const root = await tempRoot();
    try {
      await mkdir(join(root, 'templates', `${ACCOUNT_ID}_master`), { recursive: true });
      const result = runAccount([
        '--id',
        ACCOUNT_ID,
        '--mode',
        '1',
        '--root',
        root,
        '--json',
      ]);
      expect(result.status).toBe(0);
      const envelope = JSON.parse(result.stdout.trim()) as { warnings: string[] };
      expect(envelope.warnings).toEqual([]);
      expect(result.stderr).toBe('');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});