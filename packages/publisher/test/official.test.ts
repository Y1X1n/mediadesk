import { describe, expect, it } from 'vitest';
import { MdeskError } from '@mediadesk/core';
import {
  EnterpriseSkeletonAdapter,
  XAdapter,
  YouTubeAdapter,
  type FetchLike,
} from '../src/index.js';
import type { AdapterPrepareInput } from '../src/types.js';

const INPUT: AdapterPrepareInput = {
  platform: 'youtube',
  title: '修灯的一天',
  body: '正文',
  tags: ['维修'],
  video: '/videos/a.mp4',
  cover16x9: '/covers/a.png',
  cover3x4: '/covers/b.png',
  original: true,
  collection: null,
  section: null,
  scheduleAt: '',
  timezone: 'Asia/Shanghai',
  idempotencyKey: 'task-abc',
};

const CRED = { accessToken: 'token-secret-value' };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function recorder(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push(url);
    return handler(url, init);
  };
  return { calls, fetchImpl };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

const video = async (): Promise<Uint8Array> => new Uint8Array([1, 2, 3]);

function resumableFetch(
  uploadHandler: (url: string, init?: RequestInit) => Response | Promise<Response> = () => jsonResponse({ id: 'yt-123' }),
  initHandler: (url: string, init?: RequestInit) => Response | Promise<Response> = () =>
    new Response('', { status: 200, headers: { location: 'https://upload.googleapis.com/session/yt-1' } }),
): { calls: Array<{ url: string; init?: RequestInit }>; fetchImpl: FetchLike } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    return init?.method === 'POST' ? initHandler(url, init) : uploadHandler(url, init);
  };
  return { calls, fetchImpl };
}

describe('YouTube 适配器', () => {
  it('resumable 两段式上传：init 带元数据/Length，PUT 带 Content-Range；标题 >100 拒绝；配额 403', async () => {
    const { fetchImpl, calls } = resumableFetch();
    const adapter = new YouTubeAdapter({ credentials: CRED, fetchImpl, readVideo: video });
    const result = await adapter.publish(INPUT);
    expect(result.externalId).toBe('yt-123');
    expect(result.status).toBe('succeeded');
    expect(result.detail).toMatchObject({ uploadType: 'resumable' });

    expect(calls[0]?.url).toContain('uploadType=resumable');
    expect(String(calls[0]?.init?.body)).toContain('"title":"修灯的一天"');
    expect((calls[0]?.init?.headers as Record<string, string>)['x-upload-content-length']).toBe('3');
    expect(calls[1]?.url).toBe('https://upload.googleapis.com/session/yt-1');
    expect(calls[1]?.init?.method).toBe('PUT');
    expect((calls[1]?.init?.headers as Record<string, string>)['content-range']).toBe('bytes 0-2/3');

    const tooLong = await catchMdesk(
      adapter.prepare({ ...INPUT, title: 'x'.repeat(101) }),
    );
    expect(tooLong.code).toBe('MD_PUBLISH_TITLE_TOO_LONG');

    const quota = resumableFetch(undefined, () =>
      jsonResponse({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403),
    );
    const quotaAdapter = new YouTubeAdapter({ credentials: CRED, fetchImpl: quota.fetchImpl, readVideo: video });
    const quotaError = await catchMdesk(quotaAdapter.publish(INPUT));
    expect(quotaError.code).toBe('MD_PUBLISH_QUOTA_EXCEEDED');
  });

  it('308 分块继续；缺少 Location 拒绝；同一 idempotencyKey 不重复上传', async () => {
    const data = new Uint8Array([1, 2, 3]);
    let uploads = 0;
    const chunked = resumableFetch(() => {
      uploads += 1;
      return uploads === 1 ? new Response('', { status: 308 }) : jsonResponse({ id: 'yt-chunked' });
    });
    const adapter = new YouTubeAdapter({
      credentials: CRED,
      fetchImpl: chunked.fetchImpl,
      readVideo: async () => data,
      chunkSizeBytes: 2,
    });
    const result = await adapter.publish(INPUT);
    expect(result.externalId).toBe('yt-chunked');
    const ranges = chunked.calls
      .filter((call) => call.init?.method === 'PUT')
      .map((call) => (call.init?.headers as Record<string, string>)['content-range']);
    expect(ranges).toEqual(['bytes 0-1/3', 'bytes 2-2/3']);

    const noLocation = resumableFetch(undefined, () => new Response('', { status: 200 }));
    const missing = new YouTubeAdapter({ credentials: CRED, fetchImpl: noLocation.fetchImpl, readVideo: video });
    expect((await catchMdesk(missing.publish(INPUT))).code).toBe('MD_PUBLISH_UPLOAD_FAILED');

    const before = chunked.calls.length;
    const again = await adapter.publish(INPUT);
    expect(again).toEqual(result);
    expect(chunked.calls.length).toBe(before);
  });

  it('认证 401 不重试（单次）；429 退避重试 ≤2 后成功/耗尽映射；无凭据拒绝', async () => {
    let calls = 0;
    const authFetch: FetchLike = () => {
      calls += 1;
      return jsonResponse({ error: { code: 401 } }, 401);
    };
    const authAdapter = new YouTubeAdapter({ credentials: CRED, fetchImpl: authFetch, readVideo: video });
    const authError = await catchMdesk(authAdapter.publish(INPUT));
    expect(authError.code).toBe('MD_PUBLISH_AUTH_FAILED');
    expect(calls).toBe(1);

    let attempts = 0;
    const rate = resumableFetch(undefined, () => {
      attempts += 1;
      return attempts < 3 ? new Response('', { status: 429 }) : new Response('', { status: 200, headers: { location: 'https://session/retry' } });
    });
    const retryAdapter = new YouTubeAdapter({
      credentials: CRED,
      fetchImpl: rate.fetchImpl,
      readVideo: video,
      sleep: async () => undefined,
    });
    const ok = await retryAdapter.publish(INPUT);
    expect(ok.externalId).toBe('yt-123');
    expect(attempts).toBe(3);

    let exhausted = 0;
    const limited = new YouTubeAdapter({
      credentials: CRED,
      fetchImpl: async () => {
        exhausted += 1;
        return new Response('', { status: 429 });
      },
      readVideo: video,
      sleep: async () => undefined,
    });
    expect((await catchMdesk(limited.publish(INPUT))).code).toBe('MD_PUBLISH_RATE_LIMITED');
    expect(exhausted).toBe(3);

    const noCred = new YouTubeAdapter({ credentials: null, fetchImpl: authFetch, readVideo: video });
    expect((await catchMdesk(noCred.publish(INPUT))).code).toBe('MD_PUBLISH_CREDENTIAL_MISSING');
  });

  it('状态回读：processed → published；无条目 → uncertain', async () => {
    const processed = new YouTubeAdapter({
      credentials: CRED,
      fetchImpl: () => jsonResponse({ items: [{ status: { uploadStatus: 'processed' } }] }),
      readVideo: video,
    });
    expect((await processed.status('yt-123')).status).toBe('published');
    const missing = new YouTubeAdapter({
      credentials: CRED,
      fetchImpl: () => jsonResponse({ items: [] }),
      readVideo: video,
    });
    expect((await missing.status('yt-123')).status).toBe('uncertain');
  });
});

describe('X 适配器', () => {
  it('媒体上传 + 发帖成功；正文 >280 拒绝；认证 403 不重试；按次计费标注', async () => {
    const { fetchImpl, calls } = recorder((url) => {
      if (url.includes('/2/media/upload')) {
        return jsonResponse({ data: { id: 'media-1' } });
      }
      return jsonResponse({ data: { id: 'tweet-1' } });
    });
    const adapter = new XAdapter({ credentials: CRED, fetchImpl, readVideo: video });
    const result = await adapter.publish({ ...INPUT, platform: 'x' });
    expect(result.externalId).toBe('tweet-1');
    expect(result.detail).toMatchObject({ billing: 'per_call' });
    expect(calls.some((url) => url.includes('/2/media/upload'))).toBe(true);
    expect(calls.some((url) => url.includes('/2/tweets'))).toBe(true);

    const callsAfterFirst = calls.length;
    const again = await adapter.publish({ ...INPUT, platform: 'x' });
    expect(again).toEqual(result);
    expect(calls.length).toBe(callsAfterFirst);

    const tooLong = await catchMdesk(adapter.prepare({ ...INPUT, platform: 'x', title: 'x', body: 'y'.repeat(280) }));
    expect(tooLong.code).toBe('MD_PUBLISH_TITLE_TOO_LONG');

    let authCalls = 0;
    const authFetch: FetchLike = () => {
      authCalls += 1;
      return jsonResponse({}, 403);
    };
    const authAdapter = new XAdapter({ credentials: CRED, fetchImpl: authFetch, readVideo: video });
    const authError = await catchMdesk(authAdapter.publish({ ...INPUT, platform: 'x' }));
    expect(authError.code).toBe('MD_PUBLISH_AUTH_FAILED');
    expect(authCalls).toBe(1);
  });

  it('无凭据拒绝；媒体上传未返回 id → 上传失败', async () => {
    const noCred = new XAdapter({ credentials: null, fetchImpl: async () => jsonResponse({}), readVideo: video });
    expect((await catchMdesk(noCred.publish({ ...INPUT, platform: 'x' }))).code).toBe('MD_PUBLISH_CREDENTIAL_MISSING');

    const noMedia = new XAdapter({
      credentials: CRED,
      fetchImpl: async () => jsonResponse({ data: {} }),
      readVideo: video,
    });
    expect((await catchMdesk(noMedia.publish({ ...INPUT, platform: 'x' }))).code).toBe('MD_PUBLISH_UPLOAD_FAILED');
  });
});

describe('抖音/B站 骨架（未授权拒绝，不发请求）', () => {
  it('调用返回 MD_PUBLISH_PLATFORM_UNAVAILABLE；零网络请求；提示导出包', async () => {
    for (const platform of ['douyin', 'bilibili'] as const) {
      const { fetchImpl, calls } = recorder(() => jsonResponse({}));
      const adapter = new EnterpriseSkeletonAdapter({ platform });
      const error = await catchMdesk(adapter.publish({ ...INPUT, platform }));
      expect(error.code).toBe('MD_PUBLISH_PLATFORM_UNAVAILABLE');
      expect(error.remediation).toContain('导出包');
      await expect(adapter.prepare({ ...INPUT, platform })).rejects.toMatchObject({
        code: 'MD_PUBLISH_PLATFORM_UNAVAILABLE',
      });
      expect(calls).toHaveLength(0);
      void fetchImpl;
    }
  });
});
