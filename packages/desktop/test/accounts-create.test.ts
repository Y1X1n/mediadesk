import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import { accountCreateSchema, parseInput } from '../src/main/ipc-schemas.js';
import { prepareWorkspaceSkeleton } from '../src/main/workspace-bootstrap.js';

const handlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, payload: unknown) => Promise<unknown>) => {
      handlers.set(channel, listener);
    },
  },
  BrowserWindow: { getAllWindows: () => [] },
  clipboard: { writeText: () => undefined },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => false,
    getSelectedStorageBackend: () => 'basic_text',
    encryptStringAsync: async (value: string) => Buffer.from(value, 'utf8'),
    decryptStringAsync: async (buffer: Buffer) => ({ shouldReEncrypt: false, result: buffer.toString('utf8') }),
  },
}));

function catchInput(payload: unknown): MdeskError {
  try {
    parseInput(accountCreateSchema, payload);
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期 IPC 入参被拒绝');
}

describe('accounts.create 入参（zod 严格）', () => {
  it('合法输入通过；非法 id / 非法 mode / 多余字段拒绝', () => {
    expect(
      parseInput(accountCreateSchema, { id: 'acc_main', mode: 1 }),
    ).toEqual({ id: 'acc_main', mode: 1 });
    expect(
      parseInput(accountCreateSchema, {
        id: 'acc_shop',
        mode: 2,
        name: '老王小吃',
        role: '店主',
        audience: '本地顾客',
      }),
    ).toMatchObject({ id: 'acc_shop', mode: 2, name: '老王小吃' });

    for (const invalid of [
      { id: '..', mode: 1 },
      { id: 'Bad Id', mode: 1 },
      { id: 'acc_x', mode: 4 },
      { id: 'acc_x', mode: 1, extra: true },
      { id: 'acc_x' },
    ]) {
      expect(catchInput(invalid).code).toBe('MD_SCHEMA_INVALID');
    }
  });
});

describe('IPC accounts:create（真实 initAccount）', () => {
  it('成功建号；重复 ID 返回 MD_ACC_EXISTS（退出 4）；非法 ID 被 schema 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-acc-create-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-acc-create-app-'));
    try {
      const { registerIpc } = await import('../src/main/ipc.js');
      await registerIpc({ root, version: '0.0.0-test', appDir });
      const handler = handlers.get('mdesk:accounts:create');
      expect(handler).toBeDefined();

      const ok = (await handler!({}, {
        id: 'acc_main',
        mode: 1,
        name: '老王小吃',
        role: '店主',
        audience: '本地顾客',
      })) as { ok: boolean; data?: { accountId: string; mode: number } };
      expect(ok.ok).toBe(true);
      expect(ok.data).toEqual({ accountId: 'acc_main', mode: 1 });
      // 账号目录 + handbook 已落盘。
      expect((await stat(join(root, 'workspaces', 'acc_main', 'handbook.json'))).isFile()).toBe(true);

      // 列表可见。
      const list = (await handlers.get('mdesk:accounts:list')!({}, {})) as {
        ok: boolean;
        data?: { accounts: Array<{ id: string }> };
      };
      expect(list.ok).toBe(true);
      expect(list.data?.accounts.map((entry) => entry.id)).toContain('acc_main');

      // 重复 ID：MD_ACC_EXISTS（退出 4），不覆盖。
      const dup = (await handler!({}, { id: 'acc_main', mode: 2 })) as {
        ok: boolean;
        error?: { code: string };
      };
      expect(dup.ok).toBe(false);
      expect(dup.error?.code).toBe('MD_ACC_EXISTS');
      // 未覆盖：仍为 Mode-1。
      const after = (await handlers.get('mdesk:accounts:list')!({}, {})) as {
        data: { accounts: Array<{ id: string; mode: number }> };
      };
      expect(after.data.accounts.find((entry) => entry.id === 'acc_main')?.mode).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('非法 ID（schema 通过 accountIdSchema 前置校验）→ MD_ACC_INVALID_ID', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-acc-create-'));
    try {
      const { initAccount } = await import('@mediadesk/core');
      // 直接调用 initAccount 证明底层错误码（schema 层会先拦非法 id）。
      const error = await initAccount({ root, id: 'Bad Id', mode: 1 }).catch(
        (caught: unknown) => caught,
      );
      expect((error as MdeskError).code).toBe('MD_ACC_INVALID_ID');
      expect((await readdir(join(root, 'workspaces')).catch(() => [] as string[]))).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('首次启动工作区骨架', () => {
  it('空 root 会创建 workspaces/config/templates；幂等且不覆盖已有文件', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-ws-'));
    // 用子目录模拟“尚未初始化的默认根”。
    const target = join(root, 'workspace');
    try {
      const first = await prepareWorkspaceSkeleton(target);
      expect(first.created).toEqual(expect.arrayContaining(['.', 'workspaces', 'config', 'templates']));
      for (const dir of ['workspaces', 'config', 'templates']) {
        expect((await stat(join(target, dir))).isDirectory()).toBe(true);
      }

      // 幂等：第二次不再创建（created 为空）。
      const second = await prepareWorkspaceSkeleton(target);
      expect(second.created).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
