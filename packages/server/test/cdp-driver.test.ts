import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  ChromiumCdpDriver,
  NeedsHumanActionError,
  SerialTaskQueue,
  detectHumanGateSignals,
  validateDebuggerWebSocketUrl,
  type CdpTab,
} from '../src/browser/cdp-driver.js';

let profileDir: string;

beforeAll(async () => {
  profileDir = await mkdtemp(join(tmpdir(), 'mediadesk-cdp-'));
});

afterAll(async () => {
  await rm(profileDir, { recursive: true, force: true });
});

function tabOf(input: { url: string; body?: string; title?: string }): CdpTab {
  return {
    id: 'target-test',
    sessionId: 'session-test',
    evaluate: async <T>(): Promise<T> => {
      const value = input.title ?? '';
      return value as T;
    },
    waitFor: async () => true,
    scrollContainer: async () => undefined,
    captureScreenshot: async () => Buffer.alloc(0),
    currentUrl: async () => input.url,
    bodyText: async () => input.body ?? '',
  };
}

describe('CDP 回环地址校验', () => {
  test('仅接受 ws://127.0.0.1:port/devtools/browser/...', () => {
    expect(
      validateDebuggerWebSocketUrl('ws://127.0.0.1:9333/devtools/browser/abc-123', 9333).ok,
    ).toBe(true);
    expect(validateDebuggerWebSocketUrl('ws://localhost:9333/devtools/browser/abc', 9333).ok).toBe(
      true,
    );
    expect(validateDebuggerWebSocketUrl('ws://[::1]:9333/devtools/browser/abc', 9333).ok).toBe(
      true,
    );
  });

  test('拒绝非 ws、非回环、端口不符、路径不符与带查询串的地址', () => {
    for (const raw of [
      'http://127.0.0.1:9333/devtools/browser/abc',
      'ws://evil.example.com:9333/devtools/browser/abc',
      'ws://192.168.1.2:9333/devtools/browser/abc',
      'ws://127.0.0.1:9334/devtools/browser/abc',
      'ws://127.0.0.1:9333/json/version',
      'ws://127.0.0.1:9333/devtools/browser/abc?token=x',
      'ws://user:pass@127.0.0.1:9333/devtools/browser/abc',
    ]) {
      const result = validateDebuggerWebSocketUrl(raw, 9333);
      expect(result.ok, raw).toBe(false);
    }
  });
});

describe('人工接管检测（绝不绕过验证码）', () => {
  test('登录页 / 扫码 / 验证码正文均命中', () => {
    expect(detectHumanGateSignals({ url: 'https://www.douyin.com/login' }).blocked).toBe(true);
    expect(detectHumanGateSignals({ url: 'https://passport.bilibili.com/login' }).blocked).toBe(
      true,
    );
    expect(
      detectHumanGateSignals({
        url: 'https://www.xiaohongshu.com/user/profile/1',
        bodyText: '扫码登录',
      }).blocked,
    ).toBe(true);
    expect(detectHumanGateSignals({ url: 'https://x.com/', bodyText: '请完成验证' }).blocked).toBe(
      true,
    );
    expect(
      detectHumanGateSignals({ url: 'https://x.com/', bodyText: 'verify you are human' }).blocked,
    ).toBe(true);
  });

  test('正常工作页不误报', () => {
    expect(
      detectHumanGateSignals({
        url: 'https://space.bilibili.com/123/video',
        title: '某 UP 主的个人空间',
        bodyText: '最新发布 · 播放 1.2 万 · 弹幕 32',
      }).blocked,
    ).toBe(false);
  });

  test('driver 命中后抛出结构化 NeedsHumanActionError', async () => {
    const driver = new ChromiumCdpDriver({
      profileDir,
      port: 9333,
      allowLaunch: false,
      fetchImpl: async () => {
        throw new Error('not used');
      },
    });
    const error = await driver
      .detectHumanGate(tabOf({ url: 'https://www.douyin.com/login', body: '扫码登录' }), 'douyin')
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(NeedsHumanActionError);
    if (error instanceof NeedsHumanActionError) {
      expect(error.platform).toBe('douyin');
      expect(error.code).toBe('ERR_NEEDS_HUMAN_ACTION');
      expect(error.url).toContain('/login');
      expect(error.reason.length).toBeGreaterThan(0);
    }
  });
});

describe('全局串行任务队列', () => {
  test('同一时间最多 1 个任务，且严格按入队顺序完成', async () => {
    const queue = new SerialTaskQueue();
    const finished: string[] = [];
    const task = (name: string, ms: number): Promise<string> =>
      queue.enqueue(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        finished.push(name);
        return name;
      });
    const results = await Promise.all([task('a', 40), task('b', 5), task('c', 15)]);
    expect(results).toEqual(['a', 'b', 'c']);
    expect(finished).toEqual(['a', 'b', 'c']);
    expect(queue.stats().maxActive).toBe(1);
    expect(queue.stats().active).toBe(0);
  });

  test('前一个任务失败不阻断后续任务', async () => {
    const queue = new SerialTaskQueue();
    await expect(
      queue.enqueue(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(queue.enqueue(async () => 'next')).resolves.toBe('next');
  });
});
