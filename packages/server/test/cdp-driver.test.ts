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
  type HumanGateSnapshot,
} from '../src/browser/cdp-driver.js';

let profileDir: string;

beforeAll(async () => {
  profileDir = await mkdtemp(join(tmpdir(), 'mediadesk-cdp-'));
});

afterAll(async () => {
  await rm(profileDir, { recursive: true, force: true });
});

function snapshotOf(input: Partial<HumanGateSnapshot> & { url: string }): HumanGateSnapshot {
  return {
    title: '',
    bodyTextLength: 0,
    visibleModalText: '',
    hasCaptchaIframe: false,
    hasPositiveContent: false,
    ...input,
  };
}

function tabOf(input: {
  url: string;
  body?: string;
  title?: string;
  snapshot?: Partial<HumanGateSnapshot>;
}): CdpTab {
  const snapshot = snapshotOf({
    url: input.url,
    title: input.title ?? '',
    bodyTextLength: (input.body ?? '').length,
    ...input.snapshot,
  });
  return {
    id: 'target-test',
    sessionId: 'session-test',
    evaluate: async <T>(): Promise<T> => (input.title ?? '') as T,
    evaluateSafe: async <T>(): Promise<T | null> => snapshot as unknown as T,
    waitFor: async () => true,
    waitForValue: async <T>(): Promise<T | null> => null,
    navigate: async () => undefined,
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

describe('人工接管检测（三段式精准判定，绝不放过真验证、绝不误杀正常页）', () => {
  test('正常知乎/B站/抖音/Bing 页面页脚含「扫码登录/请先登录/captcha」但正文 >= 200 字：必须返回 null', () => {
    const footer =
      '页脚：扫码登录 | 请先登录后查看更多内容 | 本页使用 captcha 技术防止机器人，登录即代表同意用户协议。';
    for (const url of [
      'https://www.zhihu.com/hot',
      'https://space.bilibili.com/123/video',
      'https://www.douyin.com/user/MS4wLjABAAAA',
      'https://cn.bing.com/search?q=AI',
    ]) {
      const signal = detectHumanGateSignals(
        snapshotOf({
          url,
          title: '正常内容页',
          bodyTextLength: 2000,
          visibleModalText: footer,
        }),
      );
      expect(signal.blocked, url).toBe(false);
    }
  });

  test('隐藏的登录框文本不在 visibleModalText 中：正常页永不误报', () => {
    const signal = detectHumanGateSignals(
      snapshotOf({
        url: 'https://www.xiaohongshu.com/user/profile/1',
        title: '小红书用户主页',
        bodyTextLength: 800,
        visibleModalText: '',
      }),
    );
    expect(signal.blocked).toBe(false);
  });

  test('明确登录页 URL / 验证码 iframe / 安全验证标题必须命中', () => {
    expect(
      detectHumanGateSignals(snapshotOf({ url: 'https://passport.bilibili.com/login' })).blocked,
    ).toBe(true);
    expect(
      detectHumanGateSignals(snapshotOf({ url: 'https://www.douyin.com/login' })).blocked,
    ).toBe(true);
    expect(
      detectHumanGateSignals(
        snapshotOf({ url: 'https://x.com/home', hasCaptchaIframe: true }),
      ).blocked,
    ).toBe(true);
    expect(
      detectHumanGateSignals(
        snapshotOf({ url: 'https://example.com/', title: 'Just a moment...' }),
      ).blocked,
    ).toBe(true);
    expect(
      detectHumanGateSignals(
        snapshotOf({ url: 'https://example.com/', title: '安全验证' }),
      ).blocked,
    ).toBe(true);
  });

  test('可见阻断弹窗：滑块/拼图/安全验证命中；登录弹窗仅在无正文时命中', () => {
    expect(
      detectHumanGateSignals(
        snapshotOf({
          url: 'https://example.com/',
          bodyTextLength: 5000,
          visibleModalText: '请拖动下方拼图完成滑块验证',
        }),
      ).blocked,
    ).toBe(true);
    expect(
      detectHumanGateSignals(
        snapshotOf({
          url: 'https://example.com/',
          bodyTextLength: 20,
          visibleModalText: '扫码登录',
        }),
      ).blocked,
    ).toBe(true);
    expect(
      detectHumanGateSignals(
        snapshotOf({
          url: 'https://example.com/',
          bodyTextLength: 20,
          visibleModalText: '扫码登录',
          hasPositiveContent: true,
        }),
      ).blocked,
    ).toBe(false);
    expect(
      detectHumanGateSignals(
        snapshotOf({
          url: 'https://example.com/',
          bodyTextLength: 400,
          visibleModalText: '扫码登录',
        }),
      ).blocked,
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

  test('skipHumanGate 标签页不做通用 human-gate 拦截', async () => {
    const driver = new ChromiumCdpDriver({
      profileDir,
      port: 9333,
      allowLaunch: false,
      fetchImpl: async () => {
        throw new Error('not used');
      },
    });
    const tab = { ...tabOf({ url: 'https://www.douyin.com/login' }), skipHumanGate: true };
    await expect(driver.detectHumanGate(tab, 'douyin')).resolves.toBeUndefined();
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
