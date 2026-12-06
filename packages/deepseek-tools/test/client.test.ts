import { describe, expect, it } from 'vitest';
import { MdeskError } from '@mediadesk/core';
import {
  DeepseekToolsClient,
  toolsConfigFromProviders,
  type DeepseekToolsConfig,
  type FetchLike,
} from '../src/index.js';

const ENV = { DEEPSEEK_API_KEY: 'sk-test-secret-value' } as NodeJS.ProcessEnv;

function config(overrides: Partial<DeepseekToolsConfig> = {}): DeepseekToolsConfig {
  return {
    enabled: true,
    baseUrl: 'https://api.deepseek.com',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    timeoutMs: 1000,
    ...overrides,
  };
}

function client(fetchImpl: FetchLike, overrides: Partial<DeepseekToolsConfig> = {}): DeepseekToolsClient {
  return new DeepseekToolsClient({
    config: config(overrides),
    env: ENV,
    fetchImpl,
    sleep: async () => undefined,
    retryDelayMs: 1,
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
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

/** 永不 resolve 的 fetch：模拟 body/连接挂起。 */
function hangingFetch(): FetchLike {
  return (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
}

/** fetch 立即返回 200，但 body 挂起：验证 body 读取同超时。 */
function hangingBodyFetch(): FetchLike {
  return (_input, init) => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener(
            'abort',
            () => controller.error(new Error('body aborted')),
            { once: true },
          );
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
    return Promise.resolve(response);
  };
}

describe('DeepSeek 工具客户端', () => {
  it('缺 key 或总开关关闭 → MD_DS_TOOLS_DISABLED，且不发起请求', async () => {
    let called = 0;
    const counting: FetchLike = () => {
      called += 1;
      return Promise.resolve(jsonResponse(200, {}));
    };
    const noKey = new DeepseekToolsClient({ config: config(), env: {} as NodeJS.ProcessEnv, fetchImpl: counting });
    const disabled = await catchMdesk(noKey.request({ path: '/v1/tools/asr' }));
    expect(disabled.code).toBe('MD_DS_TOOLS_DISABLED');
    expect(disabled.exitCode).toBe(1);

    const off = new DeepseekToolsClient({ config: config({ enabled: false }), env: ENV, fetchImpl: counting });
    expect((await catchMdesk(off.request({ path: '/v1/tools/asr' }))).code).toBe('MD_DS_TOOLS_DISABLED');
    expect(called).toBe(0);
    expect(noKey.hasApiKey()).toBe(false);
    expect(off.isAvailable()).toBe(false);
  });

  it('成功请求携带 Bearer key、解析 JSON 与 request_id', async () => {
    let seenAuth = '';
    let seenUrl = '';
    const ok: FetchLike = (input, init) => {
      seenUrl = input;
      seenAuth = String(new Headers(init?.headers).get('authorization'));
      return Promise.resolve(jsonResponse(200, { request_id: 'req_123', text: '你好', duration_ms: 1200 }));
    };
    const result = await client(ok).request<{ text: string }>({ path: '/v1/tools/asr', body: '{}' });
    expect(result.status).toBe(200);
    expect(result.requestId).toBe('req_123');
    expect(result.data.text).toBe('你好');
    expect(seenAuth).toBe('Bearer sk-test-secret-value');
    expect(seenUrl).toBe('https://api.deepseek.com/v1/tools/asr');
  });

  it('连接挂起超时 → MD_DS_TOOLS_TIMEOUT；body 挂起同样超时', async () => {
    const timeout = await catchMdesk(
      client(hangingFetch(), { timeoutMs: 50 }).request({ path: '/v1/tools/asr' }),
    );
    expect(timeout.code).toBe('MD_DS_TOOLS_TIMEOUT');
    expect(timeout.exitCode).toBe(6);

    const bodyTimeout = await catchMdesk(
      client(hangingBodyFetch(), { timeoutMs: 50 }).request({ path: '/v1/tools/asr' }),
    );
    expect(bodyTimeout.code).toBe('MD_DS_TOOLS_TIMEOUT');
  });

  it('429/503 重试一次；400/401 不重试', async () => {
    for (const status of [429, 503]) {
      let calls = 0;
      const flaky: FetchLike = () => {
        calls += 1;
        return Promise.resolve(
          calls === 1 ? jsonResponse(status, { error: 'busy' }) : jsonResponse(200, { ok: true }),
        );
      };
      const result = await client(flaky).request({ path: '/v1/tools/search' });
      expect(result.status).toBe(200);
      expect(calls).toBe(2);
    }

    const rateLimited: FetchLike = () => Promise.resolve(jsonResponse(429, { error: 'rate' }));
    let rateCalls = 0;
    const rateClient = client(() => {
      rateCalls += 1;
      return rateLimited('/v1/tools/search');
    });
    expect((await catchMdesk(rateClient.request({ path: '/v1/tools/search' }))).code).toBe(
      'MD_DS_TOOLS_RATE_LIMIT',
    );
    expect(rateCalls).toBe(2);

    for (const [status, code] of [
      [400, 'MD_DS_TOOLS_FAILED'],
      [401, 'MD_DS_TOOLS_AUTH'],
      [403, 'MD_DS_TOOLS_AUTH'],
    ] as const) {
      let calls = 0;
      const fail: FetchLike = () => {
        calls += 1;
        return Promise.resolve(jsonResponse(status, { error: 'nope', request_id: 'req_err' }));
      };
      const error = await catchMdesk(client(fail).request({ path: '/v1/tools/asr' }));
      expect(error.code).toBe(code);
      expect(calls).toBe(1);
    }
  });

  it('错误不泄露 key 与响应正文', async () => {
    const error = await catchMdesk(
      client(() => Promise.resolve(jsonResponse(400, { text: '用户正文内容', key: 'sk-leak' }))).request({
        path: '/v1/tools/asr',
      }),
    );
    const serialized = `${error.message}${JSON.stringify(error.details ?? {})}`;
    expect(serialized).not.toContain('sk-test-secret-value');
    expect(serialized).not.toContain('用户正文内容');
    expect(serialized).not.toContain('sk-leak');
  });

  it('toolsConfigFromProviders 展开 ${ENV} 基址且只保留变量名', () => {
    const resolved = toolsConfigFromProviders(
      {
        enabled: true,
        base_url: '${DEEPSEEK_BASE_URL}',
        api_key_env: 'DEEPSEEK_API_KEY',
        timeout_ms: 5000,
      },
      { DEEPSEEK_BASE_URL: 'https://proxy.example.com' } as NodeJS.ProcessEnv,
    );
    expect(resolved.baseUrl).toBe('https://proxy.example.com');
    expect(resolved.apiKeyEnv).toBe('DEEPSEEK_API_KEY');
    expect(JSON.stringify(resolved)).not.toContain('sk-');
  });
});
