import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PublishQueue,
  publishError,
  type PublishAdapter,
  type PublishTaskInput,
} from '../src/index.js';

const CONTENT = 'd'.repeat(64);
const START = Date.parse('2026-01-08T00:00:00.000Z');

/** 可推进的时钟：模拟定时器/重启跨越退避窗口。 */
function clock(startMs = START): { now: () => Date; advance: (ms: number) => void } {
  let current = startMs;
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

function input(overrides: Partial<PublishTaskInput> = {}): PublishTaskInput {
  return {
    platform: 'youtube',
    accountId: 'acc_retry',
    title: '自动重试标题',
    body: '正文',
    tags: ['标签'],
    video: 'media/video.mp4',
    cover16x9: 'media/16x9.png',
    cover3x4: 'media/3x4.png',
    original: true,
    scheduleAt: '2026-01-08T00:00:00.000Z',
    timezone: 'Asia/Shanghai',
    contentHash: CONTENT,
    ...overrides,
  };
}

/** 前 N 次 publish 抛 5xx（可重试），之后成功；统计调用次数。 */
function flakyAdapter(failures: number): PublishAdapter & { calls: number } {
  const adapter = {
    kind: 'official_api' as const,
    platform: 'youtube' as const,
    calls: 0,
    capabilities: () => ({
      platform: 'youtube' as const,
      adapter: 'official_api' as const,
      official: true,
      exportable: false,
      titleLimit: 100,
      supports: {
        video: true,
        covers: ['16x9', '3x4'] as ('16x9' | '3x4')[],
        original: true,
        collection: true,
        section: false,
      },
      requirements: [],
    }),
    async prepare() {
      return { normalized: {}, warnings: [] };
    },
    async publish() {
      adapter.calls += 1;
      if (adapter.calls <= failures) {
        throw publishError('MD_PUBLISH_EXPORT_FAILED', '平台 5xx', { details: { retryable: true } });
      }
      return { externalId: 'fx_retry_ok', status: 'succeeded' as const };
    },
    async status(externalId: string) {
      return { externalId, status: 'published' as const };
    },
  };
  return adapter;
}

function makeQueue(options: {
  appDir: string;
  now: () => Date;
  adapter: PublishAdapter;
}): PublishQueue {
  return new PublishQueue({
    appDir: options.appDir,
    now: options.now,
    autoStart: false,
    fileExists: async () => true,
    adapterFactory: () => options.adapter,
  });
}

describe('发布队列自动重试（B6）', () => {
  it('5xx 失败 → 推进时钟到期 → runDue 自动重跑并成功；不超过 max_attempts', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-retry-'));
    try {
      const time = clock();
      const adapter = flakyAdapter(1); // 首次失败，第二次成功
      const queue = makeQueue({ appDir, now: time.now, adapter });
      const created = await queue.enqueue(input({ maxAttempts: 3 }));

      const first = await queue.runTask(created.task.task_id);
      expect(first.task.status).toBe('failed');
      expect(first.task.attempts).toBe(1);
      expect(first.task.error?.retryable).toBe(true);
      expect(first.task.next_retry_at).not.toBeNull();

      // 未到期：不重跑。
      expect(await queue.runDue()).toHaveLength(0);
      expect((await queue.get(created.task.task_id)).status).toBe('failed');

      // 到期：自动重新入队并执行 → 成功。
      time.advance(61_000);
      const ran = await queue.runDue();
      expect(ran).toHaveLength(1);
      expect(ran[0]?.status).toBe('succeeded');
      expect(ran[0]?.attempts).toBe(2);
      expect(adapter.calls).toBe(2);
      expect(ran[0]?.next_retry_at ?? null).toBeNull();
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('超过 max_attempts 不再自动重跑（始终 5xx）', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-retry-'));
    try {
      const time = clock();
      const adapter = flakyAdapter(Number.POSITIVE_INFINITY);
      const queue = makeQueue({ appDir, now: time.now, adapter });
      const created = await queue.enqueue(input({ maxAttempts: 1 }));

      const first = await queue.runTask(created.task.task_id);
      expect(first.task.status).toBe('failed');
      expect(first.task.attempts).toBe(1);
      // 已达上限：不写 next_retry_at。
      expect(first.task.next_retry_at ?? null).toBeNull();

      time.advance(10 * 60_000);
      expect(await queue.runDue()).toHaveLength(0);
      const after = await queue.get(created.task.task_id);
      expect(after.status).toBe('failed');
      expect(after.attempts).toBe(1);
      expect(adapter.calls).toBe(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('重启后从磁盘恢复待重试任务并自动重跑成功', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-retry-'));
    try {
      const time = clock();
      const firstQueue = makeQueue({ appDir, now: time.now, adapter: flakyAdapter(Number.POSITIVE_INFINITY) });
      const created = await firstQueue.enqueue(input({ maxAttempts: 3 }));
      const failed = await firstQueue.runTask(created.task.task_id);
      expect(failed.task.status).toBe('failed');
      expect(failed.task.next_retry_at).not.toBeNull();
      firstQueue.dispose();

      // 模拟进程重启：同一 appDir 新队列实例，时钟推进到退避之后。
      time.advance(61_000);
      const recoveredAdapter = flakyAdapter(0);
      const secondQueue = makeQueue({ appDir, now: time.now, adapter: recoveredAdapter });
      await secondQueue.init();

      const loaded = await secondQueue.get(created.task.task_id);
      expect(loaded.status).toBe('failed');
      expect(loaded.next_retry_at).not.toBeNull();

      const ran = await secondQueue.runDue();
      expect(ran).toHaveLength(1);
      expect(ran[0]?.status).toBe('succeeded');
      expect(recoveredAdapter.calls).toBe(1);

      // 持久化文件也反映成功与新 revision。
      const persisted = JSON.parse(
        await readFile(join(appDir, 'publish', 'tasks', `${created.task.task_id}.json`), 'utf8'),
      ) as { status: string; attempts: number };
      expect(persisted.status).toBe('succeeded');
      expect(persisted.attempts).toBe(2);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('认证失败（不可重试）不写 next_retry_at，也不会被自动重跑', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-retry-'));
    try {
      const time = clock();
      const authAdapter: PublishAdapter = {
        ...flakyAdapter(0),
        async publish() {
          throw publishError('MD_PUBLISH_INVALID', '认证失败', { details: { reason: 'auth' } });
        },
      };
      const queue = makeQueue({ appDir, now: time.now, adapter: authAdapter });
      const created = await queue.enqueue(input({ platform: 'bilibili', maxAttempts: 3 }));
      const failed = await queue.runTask(created.task.task_id);
      expect(failed.task.status).toBe('failed');
      expect(failed.task.error?.retryable).toBe(false);
      expect(failed.task.next_retry_at ?? null).toBeNull();

      time.advance(10 * 60_000);
      expect(await queue.runDue()).toHaveLength(0);
      expect((await queue.get(created.task.task_id)).status).toBe('failed');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
