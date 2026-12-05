import { basename } from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';
import { z } from 'zod';
import {
  MdeskError,
  accountIdSchema,
  resolveAppStateDir,
  sheetIdSchema,
  toMdeskError,
} from '@mediadesk/core';
import type {
  CreateSheetTaskInput,
  ScriptTaskInput,
  SelectScriptTaskInput,
  TaskDto,
  TaskFilterInput,
  UiResult,
} from '../shared/ipc.js';
import { readAccountList, readArtifactPreview, readSheetDetail, readSheetList } from './data.js';
import { readAgentInfo } from './agent.js';
import { TaskQueue } from './tasks.js';
import { createTaskExecutors } from './workflows.js';

const emptyInput = z.object({}).strict();
const accountInput = z.object({ accountId: accountIdSchema }).strict();
const sheetInput = z
  .object({ accountId: accountIdSchema, sheetId: sheetIdSchema })
  .strict();

function parseInput<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'IPC 入参非法', {
      remediation: '检查调用参数后重试',
      details: { issues: result.error.issues.map((issue) => issue.message) },
    });
  }
  return result.data;
}

function delayForE2e(): Promise<void> {
  const raw = Number(process.env['MEDESK_E2E_DELAY_MS'] ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolveDelay) => setTimeout(resolveDelay, Math.min(raw, 5000)));
}

async function invoke<T>(work: () => Promise<T>): Promise<UiResult<T>> {
  try {
    await delayForE2e();
    return { ok: true, data: await work() };
  } catch (error) {
    const normalized = toMdeskError(error);
    return {
      ok: false,
      error: {
        code: normalized.code,
        message: normalized.message,
        ...(normalized.remediation === undefined
          ? {}
          : { remediation: normalized.remediation }),
      },
    };
  }
}

export interface IpcContext {
  root: string;
  version: string;
  appDir?: string;
}

const taskIdSchema = z.string().regex(/^t_[a-f0-9]{8}$/);
const createSheetTaskSchema = z
  .object({
    accountId: accountIdSchema,
    idea: z.string().min(1).max(2000),
    goal: z.enum(['traffic', 'persona', 'conversion']).optional(),
    framework: z.string().min(1).max(300).optional(),
    corpusIds: z.array(z.string().min(1).max(100)).max(10).optional(),
  })
  .strict();
const scriptTaskSchema = z
  .object({ accountId: accountIdSchema, sheetId: sheetIdSchema })
  .strict();
const selectTaskSchema = scriptTaskSchema
  .extend({ variantId: z.enum(['v1', 'v2', 'v3']) })
  .strict();
const taskFilterSchema = z
  .object({
    status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
    type: z.enum(['sheet_new', 'script_generate', 'sheet_select', 'prep_generate']).optional(),
  })
  .strict();
const taskIdInputSchema = z.object({ taskId: taskIdSchema }).strict();

function broadcastTask(task: TaskDto): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('mdesk:task:event', task);
  }
}

export async function registerIpc(context: IpcContext): Promise<void> {
  const appDir = context.appDir ?? process.env['MEDESK_E2E_APP_DIR'] ?? resolveAppStateDir({ env: process.env });
  const queue = new TaskQueue({
    root: context.root,
    appDir,
    executors: createTaskExecutors({ root: context.root, appDir }),
    onEvent: broadcastTask,
  });
  await queue.init();
  ipcMain.handle('mdesk:app:info', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const fixture = process.env['MEDESK_E2E_FIXTURE'] === '1';
      return {
        version: context.version,
        // 渲染进程只需要显示名；真实绝对 root 仅保留在 main 进程。
        root: basename(context.root) || '<root>',
        offline: true as const,
        fixture,
      };
    });
  });

  ipcMain.handle('mdesk:accounts:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return readAccountList(context.root);
    });
  });

  ipcMain.handle('mdesk:sheets:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(accountInput, payload);
      return readSheetList(context.root, input.accountId);
    });
  });

  ipcMain.handle('mdesk:sheet:read', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(sheetInput, payload);
      return readSheetDetail(context.root, input.accountId, input.sheetId);
    });
  });

  ipcMain.handle('mdesk:sheet:artifact-preview', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(
        sheetInput.extend({ path: z.string().min(1).max(500) }).strict(),
        payload,
      );
      return readArtifactPreview(context.root, input.accountId, input.sheetId, input.path);
    });
  });

  ipcMain.handle('mdesk:tasks:list', async (_event, payload: unknown) => {
    return invoke(async () => {
      const filter = parseInput(taskFilterSchema, payload ?? {});
      return { tasks: await queue.list(filter as TaskFilterInput) };
    });
  });

  ipcMain.handle('mdesk:tasks:get', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(taskIdInputSchema, payload);
      return queue.get(input.taskId);
    });
  });

  ipcMain.handle('mdesk:tasks:create-sheet', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(createSheetTaskSchema, payload) as CreateSheetTaskInput;
      return queue.create('sheet_new', input as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:generate-script', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(scriptTaskSchema, payload) as ScriptTaskInput;
      return queue.create('script_generate', input as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:select-script', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(selectTaskSchema, payload) as SelectScriptTaskInput;
      return queue.create('sheet_select', input as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:generate-prep', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(scriptTaskSchema, payload) as ScriptTaskInput;
      return queue.create('prep_generate', input as unknown as Record<string, unknown>);
    });
  });

  ipcMain.handle('mdesk:tasks:cancel', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(taskIdInputSchema, payload);
      return queue.cancel(input.taskId);
    });
  });

  ipcMain.handle('mdesk:tasks:retry', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(taskIdInputSchema, payload);
      return queue.retry(input.taskId);
    });
  });

  ipcMain.handle('mdesk:tasks:export', async (_event, payload: unknown) => {
    return invoke(async () => {
      const input = parseInput(
        z.object({
          format: z.enum(['csv', 'json']),
          taskId: taskIdSchema.optional(),
        }).strict(),
        payload,
      );
      return {
        format: input.format,
        content: await queue.exportLogs(input.format, input.taskId),
      };
    });
  });

  ipcMain.handle('mdesk:agent:info', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      return readAgentInfo(context.root, await queue.list(), { appDir });
    });
  });
}