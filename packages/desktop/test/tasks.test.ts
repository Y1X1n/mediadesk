import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TaskQueue, taskLogPath, tasksDir, type TaskExecutorMap } from '../src/main/tasks.js';

const NOW = () => new Date('2026-01-02T00:00:00.000Z');

async function makeQueue(
  executors: TaskExecutorMap = {},
  options: { autoStart?: boolean } = {},
): Promise<{ root: string; appDir: string; queue: TaskQueue }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-task-root-'));
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-task-app-'));
  const queue = new TaskQueue({
    root,
    appDir,
    executors,
    now: NOW,
    autoStart: options.autoStart ?? false,
    heartbeatMs: 1_000_000,
  });
  await queue.init();
  return { root, appDir, queue };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('等待超时');
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
  }
}

describe('桌面任务队列：并发/持久化/重试取消', () => {
  it('脚本并发 3、其他并发 1，排队任务按容量启动', async () => {
    let running = 0;
    let started = 0;
    const releases: Array<() => void> = [];
    const executors: TaskExecutorMap = {
      script_generate: async () => {
        started += 1;
        running += 1;
        await new Promise<void>((resolve) => releases.push(resolve));
        running -= 1;
      },
    };
    const { root, appDir, queue } = await makeQueue(executors, { autoStart: true });
    try {
      for (let index = 0; index < 5; index += 1) {
        await queue.create('script_generate', {
          accountId: 'acc_a',
          sheetId: `20260101_120000_${String(index).padStart(4, '0')}`,
        });
      }
      await waitFor(() => running === 3);
      expect(started).toBe(3);
      releases.splice(0, 3).forEach((release) => release());
      await waitFor(() => started === 5);
      expect(running).toBe(2);
      while (releases.length > 0) {
        releases.shift()!();
      }
      await waitFor(() => running === 0);
      for (;;) {
        const tasks = await queue.list();
        if (tasks.every((task) => task.status === 'succeeded')) {
          break;
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('queued 跨重启保留；running 无心跳标记 failed 可重试', async () => {
    const { root, appDir } = await makeQueue({});
    try {
      await writeFile(
        join(tasksDir(appDir), 't_12345678.json'),
        `${JSON.stringify({
          schema_version: 1,
          task_id: 't_12345678',
          type: 'sheet_new',
          status: 'running',
          progress: 20,
          attempts: 0,
          max_retries: 1,
          account_id: 'acc_a',
          sheet_id: null,
          input: { accountId: 'acc_a', idea: 'x' },
          result: null,
          last_error: null,
          logs: [],
          created_at: '2026-01-02T00:00:00.000Z',
          started_at: '2026-01-02T00:00:00.000Z',
          finished_at: null,
          heartbeat_at: null,
        })}\n`,
        'utf8',
      );
      await writeFile(
        join(tasksDir(appDir), 't_87654321.json'),
        `${JSON.stringify({
          schema_version: 1,
          task_id: 't_87654321',
          type: 'prep_generate',
          status: 'queued',
          progress: 0,
          attempts: 0,
          max_retries: 1,
          account_id: 'acc_a',
          sheet_id: null,
          input: {},
          result: null,
          last_error: null,
          logs: [],
          created_at: '2026-01-02T00:00:01.000Z',
          started_at: null,
          finished_at: null,
          heartbeat_at: null,
        })}\n`,
        'utf8',
      );
      const queue = new TaskQueue({ root, appDir, executors: {}, autoStart: false, now: NOW });
      await queue.init();
      const tasks = await queue.list();
      expect(tasks.find((task) => task.taskId === 't_12345678')?.status).toBe('failed');
      expect(tasks.find((task) => task.taskId === 't_12345678')?.lastError?.code).toBe('MD_TASK_INTERRUPTED');
      expect(tasks.find((task) => task.taskId === 't_87654321')?.status).toBe('queued');
      // 恢复统计：running→failed 1 条，queued 保留 1 条。
      expect(queue.recoverySummary()).toMatchObject({ failedFromRunning: 1, queuedKept: 1 });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('取消与重试；重试次数上限可断言', async () => {
    const { root, appDir, queue } = await makeQueue({});
    try {
      const queued = await queue.create('prep_generate', { accountId: 'acc_a', sheetId: null });
      const cancelled = await queue.cancel(queued.taskId);
      expect(cancelled.status).toBe('cancelled');
      const retried = await queue.retry(queued.taskId);
      expect(retried.status).toBe('queued');
      expect(retried.attempts).toBe(1);
      await queue.cancel(queued.taskId);
      const secondRetry = await queue.retry(queued.taskId).catch((error: unknown) => error);
      expect(secondRetry).toMatchObject({ code: 'MD_TASK_INVALID' });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('CSV/JSON 日志导出脱敏且按任务可筛选', async () => {
    const { root, appDir, queue } = await makeQueue({});
    try {
      const task = await queue.create('sheet_new', { accountId: 'acc_a', idea: 'private story' });
      await queue.cancel(task.taskId);
      const json = await queue.exportLogs('json', task.taskId);
      const rows = JSON.parse(json) as Array<{ task_id: string; message: string }>;
      expect(rows[0]?.task_id).toBe(task.taskId);
      expect(json).not.toContain('private story');
      const csv = await queue.exportLogs('csv', task.taskId);
      expect(csv.split('\n')[0]).toContain('task_id');
      expect(csv).toContain(task.taskId);
      const stored = await readFile(join(tasksDir(appDir), `${task.taskId}.json`), 'utf8');
      expect(stored).toContain('private story');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});


describe('任务队列：runToken、路径与写序列化', () => {
  it('cancel→retry 后旧 run 不得覆盖新 run 终态', async () => {
    let runs = 0;
    let releaseFirst: (() => void) | undefined;
    const executors: TaskExecutorMap = {
      prep_generate: async (task, context) => {
        runs += 1;
        const current = runs;
        if (current === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
          await context.report(90, 'old-report', '旧 run 的迟到进度');
        }
        return { run: current, attempt: task.attempts };
      },
    };
    const { root, appDir, queue } = await makeQueue(executors, { autoStart: true });
    try {
      const task = await queue.create('prep_generate', { accountId: 'acc_a', sheetId: null });
      await waitFor(() => runs === 1);
      const cancelled = await queue.cancel(task.taskId);
      expect(cancelled.status).toBe('cancelled');
      const retried = await queue.retry(task.taskId);
      expect(retried.attempts).toBe(1);
      await waitFor(() => runs === 2);
      releaseFirst?.();
      for (;;) {
        const current = await queue.get(task.taskId);
        if (current.status === 'succeeded') {
          expect(current.attempts).toBe(1);
          expect(current.result).toMatchObject({ run: 2, attempt: 1 });
          break;
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
      }
      const persisted = JSON.parse(
        await readFile(join(tasksDir(appDir), `${task.taskId}.json`), 'utf8'),
      ) as { status: string; attempts: number; result: { run: number } | null };
      expect(persisted.status).toBe('succeeded');
      expect(persisted.attempts).toBe(1);
      expect(persisted.result?.run).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('task_id 与文件名不一致或含穿越时拒绝加载，不写出 appDir', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-task-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-task-app-'));
    const dir = tasksDir(appDir);
    try {
      await mkdir(dir, { recursive: true });
      const base = {
        schema_version: 1,
        type: 'sheet_new',
        status: 'running',
        progress: 0,
        attempts: 0,
        max_retries: 1,
        account_id: 'acc_a',
        sheet_id: null,
        input: { accountId: 'acc_a', idea: 'x' },
        result: null,
        last_error: null,
        logs: [],
        created_at: '2026-01-02T00:00:00.000Z',
        started_at: '2026-01-02T00:00:00.000Z',
        finished_at: null,
        heartbeat_at: null,
      };
      await writeFile(
        join(dir, 't_12345678.json'),
        `${JSON.stringify({ ...base, task_id: `../../outside-task-${appDir.split('\\').pop()?.split('/').pop()}` })}\n`,
        'utf8',
      );
      await writeFile(
        join(dir, 't_87654321.json'),
        `${JSON.stringify({ ...base, task_id: 't_deadbeef' })}\n`,
        'utf8',
      );
      const queue = new TaskQueue({ root, appDir, executors: {}, autoStart: false, now: NOW });
      await queue.init();
      expect(await queue.list()).toEqual([]);
      const escaped = await readFile(join(appDir, '..', `outside-task-${appDir.split('\\').pop()?.split('/').pop()}.json`), 'utf8').catch(
        () => undefined,
      );
      expect(escaped).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('100 次 report + 心跳后，内存、任务 JSON 与 JSONL 日志一致', async () => {
    const executors: TaskExecutorMap = {
      script_generate: async (_task, context) => {
        for (let index = 1; index <= 100; index += 1) {
          await context.report(index, 'progress', `步骤 ${index}`);
        }
        return { finished: true };
      },
    };
    const { root, appDir, queue } = await makeQueue(executors, { autoStart: true });
    try {
      const task = await queue.create('script_generate', {
        accountId: 'acc_a',
        sheetId: '20260101_120000_abcd',
      });
      for (;;) {
        const current = await queue.get(task.taskId);
        if (current.status === 'succeeded') {
          const disk = JSON.parse(
            await readFile(join(tasksDir(appDir), `${task.taskId}.json`), 'utf8'),
          ) as { status: string; progress: number; attempts: number; logs: unknown[] };
          expect(disk.status).toBe(current.status);
          expect(disk.progress).toBe(current.progress);
          expect(disk.attempts).toBe(current.attempts);
          expect(disk.logs).toHaveLength(current.logs.length);
          const logLines = (await readFile(taskLogPath(appDir, task.taskId), 'utf8'))
            .trim()
            .split('\n')
            .filter((line) => line.length > 0);
          expect(logLines).toHaveLength(current.logs.length);
          expect(current.result).toMatchObject({ finished: true });
          break;
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 5));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  }, 60_000);
});
