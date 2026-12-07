import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { atomicWriteJson, resolveAppStateDir } from '@mediadesk/core';
import { z } from 'zod';
import { publishError, PUBLISH_TASK_INVALID } from './errors.js';

/**
 * 人工完成状态回填（V22-PUB3）：与 PublishQueue 的 status 状态机分开存储，
 * 不改变 queued/running/succeeded/failed 语义；重复标记幂等（同值不重写 updated_at）。
 */
export const MANUAL_COMPLETION_FILE = 'publish/manual-completion.json';

const manualEntrySchema = z
  .object({
    task_id: z.string().regex(/^pt_[a-f0-9]{8}$/),
    completed: z.literal(true),
    completed_at: z.string().min(1),
    note: z.string().max(500).nullable(),
  })
  .strict();

const manualFileSchema = z
  .object({
    schema_version: z.literal(1),
    entries: z.record(z.string(), manualEntrySchema),
  })
  .strict();

export type ManualCompletionEntry = z.infer<typeof manualEntrySchema>;

function manualPath(appDir?: string): string {
  return join(appDir ?? resolveAppStateDir(), MANUAL_COMPLETION_FILE);
}

async function readManualFile(appDir?: string): Promise<z.infer<typeof manualFileSchema>> {
  try {
    const raw = JSON.parse(await readFile(manualPath(appDir), 'utf8')) as unknown;
    const parsed = manualFileSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data;
    }
  } catch {
    // 缺失/损坏视为空。
  }
  return { schema_version: 1, entries: {} };
}

export interface MarkManualCompletedInput {
  appDir?: string;
  taskId: string;
  note?: string;
  now?: () => Date;
}

/** 标记人工完成；重复标记返回既有记录（幂等，不刷新时间）。 */
export async function markManualCompleted(
  input: MarkManualCompletedInput,
): Promise<{ entry: ManualCompletionEntry; duplicate: boolean }> {
  if (!/^pt_[a-f0-9]{8}$/.test(input.taskId)) {
    throw publishError(PUBLISH_TASK_INVALID, 'task_id 非法', { details: { task_id: input.taskId } });
  }
  const file = await readManualFile(input.appDir);
  const existing = file.entries[input.taskId];
  if (existing !== undefined) {
    return { entry: existing, duplicate: true };
  }
  const entry: ManualCompletionEntry = {
    task_id: input.taskId,
    completed: true,
    completed_at: (input.now?.() ?? new Date()).toISOString(),
    note: input.note === undefined || input.note.trim() === '' ? null : input.note.trim(),
  };
  file.entries[input.taskId] = entry;
  const path = manualPath(input.appDir);
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteJson(path, file);
  return { entry, duplicate: false };
}

/** 读取全部人工完成记录（task_id → entry）。 */
export async function readManualCompletions(appDir?: string): Promise<Record<string, ManualCompletionEntry>> {
  const file = await readManualFile(appDir);
  return file.entries;
}
