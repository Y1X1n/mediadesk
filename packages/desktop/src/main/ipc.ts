import { homedir } from 'node:os';
import { basename } from 'node:path';
import { ipcMain } from 'electron';
import { z } from 'zod';
import {
  MdeskError,
  accountIdSchema,
  redactText,
  sheetIdSchema,
  toMdeskError,
} from '@mediadesk/core';
import type { UiResult } from '../shared/ipc.js';
import { readAccountList, readSheetDetail, readSheetList } from './data.js';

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
}

export function registerIpc(context: IpcContext): void {
  ipcMain.handle('mdesk:app:info', async (_event, payload: unknown) => {
    return invoke(async () => {
      parseInput(emptyInput, payload);
      const fixture = process.env['MEDESK_E2E_FIXTURE'] === '1';
      return {
        version: context.version,
        root: fixture ? basename(context.root) : redactText(context.root, homedir()),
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
}