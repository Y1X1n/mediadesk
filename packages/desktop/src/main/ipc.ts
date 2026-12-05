import { basename } from 'node:path';
import { BrowserWindow, ipcMain } from 'electron';
import { z } from 'zod';
import { resolveAppStateDir, toMdeskError } from '@mediadesk/core';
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
import {
  accountInput,
  artifactPreviewInputSchema,
  createSheetTaskSchema,
  emptyInput,
  parseInput,
  scriptTaskSchema,
  selectTaskSchema,
  sheetInput,
  taskFilterSchema,
  taskIdInputSchema,
  taskIdSchema,
} from './ipc-schemas.js';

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
      const input = parseInput(artifactPreviewInputSchema, payload);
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