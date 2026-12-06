import { describe, expect, it, vi } from 'vitest';
import {
  LlmClient,
  LLM_ENGINE_AUTH,
  LLM_ENGINE_DISABLED,
  LLM_ENGINE_FAILED,
  LLM_ENGINE_TIMEOUT,
  extractJsonObject,
  resolveChannelCredentials,
} from '../src/services/ai/llm-client.js';
import { parseProviders } from '../src/schema/providers.js';
import { resolveTaskRoute } from '../src/services/ai/model-route.js';

function providers(overrides: Record<string, unknown> = {}): ReturnType<typeof parseProviders> {
  return parseProviders({
    schema_version: 2,
    auth_channels: {
      deepseek_api: { type: 'api_key', base_url: 'https://api.deepseek.com', api_key_env: 'DS_KEY' },
    },
    task_routing: {
      deconstruct_and_writer: { primary: 'deepseek_api:deepseek-flash' },
      deai_qa_agent: { primary: 'deepseek_api:deepseek-flash' },
      image_generation: { primary: 'deepseek_api:deepseek-flash' },
      edit_director: { primary: 'deepseek_api:deepseek-flash' },
    },
    budget_guard: { daily_api_limit_cny: 50, max_images_per_sheet: 4 },
    ...overrides,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('LLM 客户端：鉴权与凭据解析', () => {
  it('缺少 API key 环境变量时报 DISABLED 并指明变量名', () => {
    const p = providers();
    const route = resolveTaskRoute(p, 'deconstruct_and_writer', 'primary');
    expect(() => resolveChannelCredentials(p, route, {})).toThrowError(
      expect.objectContaining({ code: LLM_ENGINE_DISABLED }),
    );
  });

  it('${ENV} 占位展开后为空同样拒绝', () => {
    const p = providers({
      auth_channels: {
        deepseek_api: { type: 'api_key', base_url: '${DS_BASE}', api_key_env: 'DS_KEY' },
      },
    });
    const route = resolveTaskRoute(p, 'deconstruct_and_writer', 'primary');
    expect(() => resolveChannelCredentials(p, route, { DS_KEY: 'k' })).toThrowError(
      expect.objectContaining({ code: LLM_ENGINE_DISABLED }),
    );
  });

  it('凭据齐全时返回去尾斜杠的 base_url', () => {
    const p = providers();
    const route = resolveTaskRoute(p, 'deconstruct_and_writer', 'primary');
    const cred = resolveChannelCredentials(p, route, { DS_KEY: 'sk-x' });
    expect(cred.baseUrl).toBe('https://api.deepseek.com');
    expect(cred.apiKey).toBe('sk-x');
  });

  it('未配置 base_url 时回退 OpenAI 默认端点', () => {
    const p = providers({
      auth_channels: { deepseek_api: { type: 'api_key', api_key_env: 'DS_KEY' } },
    });
    const route = resolveTaskRoute(p, 'deconstruct_and_writer', 'primary');
    expect(resolveChannelCredentials(p, route, { DS_KEY: 'k' }).baseUrl).toBe(
      'https://api.openai.com/v1',
    );
  });
});

describe('LLM 客户端：请求与错误处理', () => {
  const make = (fetchImpl: typeof fetch, maxRetries = 1): LlmClient =>
    new LlmClient({
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-secret-value',
      fetchImpl,
      timeoutMs: 1000,
      maxRetries,
    });

  it('成功返回 content 与 usage', async () => {
    const client = make(
      vi.fn(async () =>
        jsonResponse({
          choices: [{ message: { content: 'hello' } }],
          usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
          model: 'm1',
        }),
      ) as unknown as typeof fetch,
    );
    const result = await client.complete({ model: 'm1', messages: [{ role: 'user', content: 'x' }] });
    expect(result.content).toBe('hello');
    expect(result.usage.total_tokens).toBe(3);
    expect(result.model).toBe('m1');
  });

  it('401 立即抛 AUTH，不重试', async () => {
    const spy = vi.fn(async () => new Response('unauthorized', { status: 401 }));
    const client = make(spy as unknown as typeof fetch);
    await expect(
      client.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toMatchObject({ code: LLM_ENGINE_AUTH });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('500 重试一次后仍失败抛 FAILED，错误体脱敏', async () => {
    const spy = vi.fn(async () => new Response('boom sk-abcdefghijklmnopqrstuvwxyz012345', { status: 500 }));
    const client = make(spy as unknown as typeof fetch, 1);
    const error = await client
      .complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] })
      .catch((e: unknown) => e as { code: string; details?: { body?: string } });
    expect((error as { code: string }).code).toBe(LLM_ENGINE_FAILED);
    expect(JSON.stringify(error)).not.toContain('abcdefghijklmnopqrstuvwxyz');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('429 重试后成功', async () => {
    let calls = 0;
    const spy = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('rate', { status: 429 });
      }
      return jsonResponse({ choices: [{ message: { content: 'ok' } }] });
    });
    const client = make(spy as unknown as typeof fetch, 1);
    const result = await client.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    expect(result.content).toBe('ok');
    expect(calls).toBe(2);
  });

  it('400 不重试直接失败', async () => {
    const spy = vi.fn(async () => new Response('bad', { status: 400 }));
    const client = make(spy as unknown as typeof fetch, 2);
    await expect(
      client.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toMatchObject({ code: LLM_ENGINE_FAILED });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('空 content 视为失败', async () => {
    const client = make(
      vi.fn(async () => jsonResponse({ choices: [{ message: { content: '' } }] })) as unknown as typeof fetch,
    );
    await expect(
      client.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toMatchObject({ code: LLM_ENGINE_FAILED });
  });

  it('超时抛 TIMEOUT', async () => {
    const client = new LlmClient({
      baseUrl: 'https://api.example.com',
      apiKey: 'k',
      timeoutMs: 20,
      maxRetries: 0,
      fetchImpl: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        })) as unknown as typeof fetch,
    });
    await expect(
      client.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toMatchObject({ code: LLM_ENGINE_TIMEOUT });
  });

  it('已中止的 signal 立即失败', async () => {
    const controller = new AbortController();
    controller.abort();
    const client = make(vi.fn() as unknown as typeof fetch);
    await expect(
      client.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] }, controller.signal),
    ).rejects.toMatchObject({ code: LLM_ENGINE_FAILED });
  });
});

describe('JSON 提取', () => {
  it('纯 JSON 直接解析', () => {
    expect(extractJsonObject<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it('容忍 ```json 围栏', () => {
    expect(extractJsonObject<{ a: number }>('```json\n{"a":2}\n```')).toEqual({ a: 2 });
  });

  it('容忍前后杂字', () => {
    expect(extractJsonObject<{ a: number }>('好的，结果如下：{"a":3} 以上')).toEqual({ a: 3 });
  });

  it('无 JSON 时抛 FAILED', () => {
    expect(() => extractJsonObject('没有 JSON')).toThrowError(
      expect.objectContaining({ code: LLM_ENGINE_FAILED }),
    );
  });

  it('JSON 语法错误时抛 FAILED', () => {
    expect(() => extractJsonObject('{bad json}')).toThrowError(
      expect.objectContaining({ code: LLM_ENGINE_FAILED }),
    );
  });
});

describe('LLM 脚本引擎：真实分支', () => {
  it('generate 缺少 title/hook/body 时抛 FAILED', async () => {
    const { LlmScriptEngine } = await import('../src/services/ai/llm-script-engine.js');
    const p = providers();
    const engine = new LlmScriptEngine({
      providers: p,
      env: { DS_KEY: 'sk-test' },
      fetchImpl: (async () =>
        jsonResponse({ choices: [{ message: { content: '{"title":"t"}' } }] })) as unknown as typeof fetch,
    });
    const handbook = {
      schema_version: 1,
      account_id: 'acc_t',
      mode: 1,
      persona: { role: '店主', target_audience: '顾客' },
      editing_rules: { master_template: 'templates/x' },
    } as never;
    const sheet = {
      step1_brief: { goal_type: 'persona' },
    } as never;
    await expect(
      engine.generate({
        accountId: 'acc_t',
        sheetId: '20260101_120000_aaaa',
        variantId: 'v1',
        angle: 'conflict',
        attempt: 0,
        systemPrompt: 'sys',
        untrustedContext: 'ctx',
        sheet,
        handbook,
      }),
    ).rejects.toMatchObject({ code: LLM_ENGINE_FAILED });
  });

  it('generate 成功时补默认时长', async () => {
    const { LlmScriptEngine } = await import('../src/services/ai/llm-script-engine.js');
    const engine = new LlmScriptEngine({
      providers: providers(),
      env: { DS_KEY: 'sk-test' },
      fetchImpl: (async () =>
        jsonResponse({
          choices: [
            { message: { content: '{"title":"t","hook":"h","body_markdown":"一二三四五六七八九十","cta":"c"}' } },
          ],
        })) as unknown as typeof fetch,
    });
    const result = await engine.generate({
      accountId: 'acc_t',
      sheetId: '20260101_120000_aaaa',
      variantId: 'v1',
      angle: 'conflict',
      attempt: 0,
      systemPrompt: 'sys',
      untrustedContext: 'ctx',
      sheet: { step1_brief: { goal_type: null } } as never,
      handbook: {
        schema_version: 1,
        account_id: 'acc_t',
        mode: 2,
        persona: { role: '博主', target_audience: '粉丝', catchphrases: ['说实话'], taboo_words: ['第一'], conversion_cta: '关注' },
        editing_rules: { master_template: 'templates/x' },
      } as never,
    });
    expect(result.title).toBe('t');
    expect(result.estimated_duration_sec).toBeGreaterThan(0);
  });

  it('deaiQa 与 dedupRewrite 返回空时抛 FAILED', async () => {
    const { LlmScriptEngine } = await import('../src/services/ai/llm-script-engine.js');
    const engine = new LlmScriptEngine({
      providers: providers(),
      env: { DS_KEY: 'sk-test' },
      fetchImpl: (async () =>
        jsonResponse({ choices: [{ message: { content: '   ' } }] })) as unknown as typeof fetch,
    });
    await expect(
      engine.deaiQa({
        accountId: 'a',
        sheetId: 's',
        text: 'x',
        blacklistHits: ['赋能'],
        catchphrases: [],
        systemPrompt: 'sys',
      }),
    ).rejects.toMatchObject({ code: LLM_ENGINE_FAILED });
    await expect(
      engine.dedupRewrite({
        accountId: 'a',
        sheetId: 's',
        text: 'x',
        maxSimilarity: 0.4,
        matchedSheetIds: ['s1'],
        systemPrompt: 'sys',
      }),
    ).rejects.toMatchObject({ code: LLM_ENGINE_FAILED });
  });
});
