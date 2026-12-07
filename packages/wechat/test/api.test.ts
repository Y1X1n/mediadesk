import { describe, expect, it } from 'vitest';
import { MdeskError } from '@mediadesk/core';
import {
  PUBLISH_STATUS_LABELS,
  WECHAT_ERROR_HINTS,
  WECHAT_LIMITS,
  WECHAT_TOKEN_REFRESH_AHEAD_MS,
  WechatApiClient,
  type FetchLike,
} from '../src/index.js';

const CRED = { appId: 'wx_app_id', appSecret: 'super-secret-value' };

interface Recorded {
  url: string;
  init: RequestInit | undefined;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function clientWith(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  options: { credentials?: typeof CRED | null; nowMs?: () => number } = {},
) {
  const recorded: Recorded[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    recorded.push({ url, init });
    return handler(url, init);
  };
  const client = new WechatApiClient({
    credentials: options.credentials === undefined ? CRED : options.credentials,
    fetchImpl,
    now: options.nowMs === undefined ? () => new Date('2026-12-07T00:00:00.000Z') : () => new Date(options.nowMs!()),
  });
  return { client, recorded };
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

describe('公众号凭据与 token', () => {
  it('无凭据 → 全链禁用（MD_WECHAT_CREDENTIAL_MISSING），不发任何请求', async () => {
    const { client, recorded } = clientWith(async () => jsonResponse({}), { credentials: null });
    expect(client.isConfigured()).toBe(false);
    const error = await catchMdesk(client.getAccessToken());
    expect(error.code).toBe('MD_WECHAT_CREDENTIAL_MISSING');
    // CLI/调用方按配置类错误退出 3，不伪造成功。
    expect(error.exitCode).toBe(3);
    expect(recorded).toHaveLength(0);
  });

  it('token 缓存：有效期内复用；提前 5 分钟过期/force 刷新', async () => {
    let current = 0;
    const tokens = ['token-1', 'token-2', 'token-3'];
    let calls = 0;
    const { client, recorded } = clientWith(
      async () => {
        const token = tokens[calls] ?? 'token-x';
        calls += 1;
        return jsonResponse({ access_token: token, expires_in: 7200 });
      },
      { nowMs: () => current },
    );
    expect(await client.getAccessToken()).toBe('token-1');
    expect(await client.getAccessToken()).toBe('token-1'); // 缓存
    expect(calls).toBe(1);

    // 提前 5 分钟（300s）刷新：临界前一毫秒仍复用，到期即刷新。
    expect(WECHAT_TOKEN_REFRESH_AHEAD_MS).toBe(300_000);
    current = 7200 * 1000 - WECHAT_TOKEN_REFRESH_AHEAD_MS - 1;
    expect(await client.getAccessToken()).toBe('token-1');
    expect(calls).toBe(1);
    current = 7200 * 1000 - WECHAT_TOKEN_REFRESH_AHEAD_MS;
    expect(await client.getAccessToken()).toBe('token-2');
    expect(calls).toBe(2);

    // force 刷新。
    expect(await client.getAccessToken({ force: true })).toBe('token-3');
    expect(calls).toBe(3);
    // token 不出现在请求路径以外；请求 1 为 /cgi-bin/token。
    expect(recorded[0]?.url).toContain('/cgi-bin/token');
  });

  it('expires_in 小于提前量时不后延（立即过期并刷新）', async () => {
    let calls = 0;
    const { client } = clientWith(async () => {
      calls += 1;
      return jsonResponse({ access_token: `short-${String(calls)}`, expires_in: 60 });
    });
    expect(await client.getAccessToken()).toBe('short-1');
    expect(await client.getAccessToken()).toBe('short-2');
    expect(calls).toBe(2);
  });

  it('token 请求返回 errcode → 鉴权错误（40125）', async () => {
    const { client } = clientWith(async () => jsonResponse({ errcode: 40125, errmsg: 'invalid appsecret' }));
    const error = await catchMdesk(client.getAccessToken());
    expect(error.code).toBe('MD_WECHAT_AUTH_FAILED');
    expect(error.message).toContain('40125');
  });

  it('token 缺失 access_token 字段 → 鉴权错误', async () => {
    const { client } = clientWith(async () => jsonResponse({ expires_in: 7200 }));
    const error = await catchMdesk(client.getAccessToken());
    expect(error.code).toBe('MD_WECHAT_AUTH_FAILED');
  });
});

describe('图片上传', () => {
  it('正文图片 ≤1MB 上传返回 URL；超 1MB 或非 jpg/png 拒绝', async () => {
    const { client, recorded } = clientWith(async (url) => {
      if (url.includes('/cgi-bin/token')) {
        return jsonResponse({ access_token: 'tok', expires_in: 7200 });
      }
      return jsonResponse({ url: 'https://mmbiz.qpic.cn/abc.png' });
    });
    const result = await client.uploadContentImage({
      filename: 'cover.png',
      bytes: new Uint8Array(100),
    });
    expect(result.url).toBe('https://mmbiz.qpic.cn/abc.png');
    expect(recorded.some((entry) => entry.url.includes('/cgi-bin/media/uploadimg'))).toBe(true);

    const tooBig = await catchMdesk(
      client.uploadContentImage({ filename: 'big.png', bytes: new Uint8Array(WECHAT_LIMITS.imageMaxBytes + 1) }),
    );
    expect(tooBig.code).toBe('MD_WECHAT_IMAGE');

    const badType = await catchMdesk(client.uploadContentImage({ filename: 'a.gif', bytes: new Uint8Array(10) }));
    expect(badType.code).toBe('MD_WECHAT_IMAGE');
  });

  it('封面上传返回 thumb_media_id', async () => {
    const { client } = clientWith(async (url) => {
      if (url.includes('/cgi-bin/token')) {
        return jsonResponse({ access_token: 'tok', expires_in: 7200 });
      }
      return jsonResponse({ media_id: 'thumb-123', url: 'https://mmbiz/cover.png' });
    });
    const result = await client.uploadCoverMaterial({ filename: 'cover.jpg', bytes: new Uint8Array(10) });
    expect(result.mediaId).toBe('thumb-123');
  });
});

describe('草稿/发布/回读', () => {
  it('draft_add → media_id；字段超限拒绝；发布 → publish_id；回读状态 0–6', async () => {
    const { client, recorded } = clientWith(async (url) => {
      if (url.includes('/cgi-bin/token')) {
        return jsonResponse({ access_token: 'tok', expires_in: 7200 });
      }
      if (url.includes('/cgi-bin/draft/add')) {
        return jsonResponse({ media_id: 'draft-1' });
      }
      if (url.includes('/cgi-bin/freepublish/submit')) {
        return jsonResponse({ publish_id: 'pub-1' });
      }
      if (url.includes('/cgi-bin/freepublish/get')) {
        return jsonResponse({
          publish_id: 'pub-1',
          publish_status: 0,
          article_detail: { item: [{ article_url: 'https://mp.weixin.qq.com/s/abc' }] },
        });
      }
      return jsonResponse({ errcode: 1, errmsg: 'unexpected' });
    });

    const draft = await client.addDraft({
      title: '标题',
      author: '作者',
      digest: '摘要',
      content: '<p>正文</p>',
      thumbMediaId: 'thumb-1',
      cropPercent: { left: 0, right: 0, top: 0.1, bottom: 0.1 },
    });
    expect(draft.mediaId).toBe('draft-1');
    const draftCall = recorded.find((entry) => entry.url.includes('/cgi-bin/draft/add'));
    expect(draftCall?.url).toContain('access_token=tok');
    expect(String(draftCall?.init?.body)).toContain('"ratio":"2.35_1"');

    // 超限。
    const longTitle = await catchMdesk(
      client.addDraft({ title: 'x'.repeat(33), author: 'a', digest: 'd', content: 'c', thumbMediaId: 't' }),
    );
    expect(longTitle.code).toBe('MD_WECHAT_LIMIT');
    const longAuthor = await catchMdesk(
      client.addDraft({ title: 't', author: 'a'.repeat(17), digest: 'd', content: 'c', thumbMediaId: 't' }),
    );
    expect(longAuthor.code).toBe('MD_WECHAT_LIMIT');
    const longDigest = await catchMdesk(
      client.addDraft({ title: 't', author: 'a', digest: 'd'.repeat(121), content: 'c', thumbMediaId: 't' }),
    );
    expect(longDigest.code).toBe('MD_WECHAT_LIMIT');

    const publish = await client.submitPublish('draft-1');
    expect(publish.publishId).toBe('pub-1');
    expect(publish.status).toBe('submitted');

    const readback = await client.getPublishStatus('pub-1');
    expect(readback.status).toBe(0);
    expect(readback.statusLabel).toBe(PUBLISH_STATUS_LABELS[0]);
    expect(readback.articleUrl).toBe('https://mp.weixin.qq.com/s/abc');
  });

  it('40164 IP 白名单错误映射；认证错误 40125/40013 不重试（单次请求）', async () => {
    expect(WECHAT_ERROR_HINTS[40164]?.hint).toContain('IP 白名单');
    expect(WECHAT_ERROR_HINTS[53503]?.hint).toContain('未认证');

    let calls = 0;
    const { client } = clientWith(async () => {
      calls += 1;
      return jsonResponse({ errcode: 40164, errmsg: 'invalid ip 1.2.3.4, not in whitelist' });
    });
    const error = await catchMdesk(client.getAccessToken());
    expect(error.code).toBe('MD_WECHAT_IP_NOT_ALLOWED');
    expect(error.message).toContain('40164');
    // 认证类错误不重试：仅 1 次请求。
    expect(calls).toBe(1);
  });

  it('发布失败（53503 未认证）映射为鉴权错误，保留可操作提示', async () => {
    const { client } = clientWith(async (url) => {
      if (url.includes('/cgi-bin/token')) {
        return jsonResponse({ access_token: 'tok', expires_in: 7200 });
      }
      return jsonResponse({ errcode: 53503, errmsg: 'not authorized' });
    });
    const error = await catchMdesk(client.submitPublish('draft-1'));
    expect(error.code).toBe('MD_WECHAT_AUTH_FAILED');
    expect(error.message).toContain('53503');
  });
});

describe('凭据脱敏', () => {
  it('错误 details/日志不含 AppSecret 明文；token 仅哈希入日志', async () => {
    const events: Array<Record<string, unknown>> = [];
    const client = new WechatApiClient({
      credentials: { appId: 'wx_app', appSecret: 'SECRET_DO_NOT_LEAK' },
      fetchImpl: async (url) => {
        if (url.includes('/cgi-bin/token')) {
          return jsonResponse({ access_token: 'tok-visible', expires_in: 7200 });
        }
        return jsonResponse({ errcode: 40164, errmsg: 'invalid ip' });
      },
      logger: { debug: (_event, fields) => events.push(fields ?? {}) },
    });
    await client.getAccessToken();
    // token 日志只记 hash，不含明文。
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('tok-visible');
    expect(serialized).not.toContain('SECRET_DO_NOT_LEAK');

    // 错误 details 不含 secret。
    const error = await catchMdesk(client.uploadContentImage({ filename: 'a.png', bytes: new Uint8Array(1) }));
    expect(error.code).toBe('MD_WECHAT_IP_NOT_ALLOWED');
    expect(JSON.stringify(error.details)).not.toContain('SECRET_DO_NOT_LEAK');
  });
});
