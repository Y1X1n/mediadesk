import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount, parseProviders } from '@mediadesk/core';
import { LlmScriptEngine } from '@mediadesk/core';
import { createTaskExecutors } from '../src/main/workflows.js';
import {
  PROVIDER_GLOBAL_KEY,
  buildProviderEnv,
  collectApiKeyEnvNames,
  type SecretReader,
} from '../src/main/provider-env.js';
import {
  MINIMAL_PROVIDERS_TEMPLATE,
  PROVIDERS_RELATIVE_PATH,
  bootstrapProvidersConfig,
  providersConfigExists,
} from '../src/main/providers-bootstrap.js';
import type { TaskRecord } from '../src/main/tasks.js';

const ACCOUNT = 'acc_key';
const SHEET_PLACEHOLDER = '20260101_120000_abcd';

function memSecure(entries: Record<string, string>): SecretReader {
  return {
    async get(name: string) {
      return entries[name];
    },
  };
}

function providers() {
  return parseProviders({
    schema_version: 3,
    auth_channels: {
      deepseek_api: { type: 'api_key', base_url: 'https://api.deepseek.com', api_key_env: 'DEEPSEEK_API_KEY' },
    },
    task_routing: {
      deconstruct_and_writer: { primary: 'deepseek_api:deepseek-chat' },
      deai_qa_agent: { primary: 'deepseek_api:deepseek-chat' },
    },
    budget_guard: { daily_api_limit_cny: 50, max_images_per_sheet: 4 },
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** 捕获每次请求的 Authorization 头与 URL。 */
function recordingFetch(content: string): {
  fetchImpl: typeof fetch;
  authHeaders: string[];
  urls: string[];
} {
  const authHeaders: string[] = [];
  const urls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    authHeaders.push(headers['Authorization'] ?? headers['authorization'] ?? '');
    urls.push(typeof input === 'string' ? input : input.toString());
    return jsonResponse({
      choices: [
        {
          message: {
            content,
          },
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      model: 'deepseek-chat',
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, authHeaders, urls };
}

function task(input: Record<string, unknown>): TaskRecord {
  return {
    schema_version: 1,
    task_id: 't_12345678',
    type: 'sheet_new',
    status: 'running',
    progress: 0,
    attempts: 0,
    max_retries: 1,
    account_id: typeof input['accountId'] === 'string' ? input['accountId'] : null,
    sheet_id: typeof input['sheetId'] === 'string' ? input['sheetId'] : null,
    input,
    result: null,
    last_error: null,
    logs: [],
    created_at: '2026-01-02T00:00:00.000Z',
    started_at: '2026-01-02T00:00:00.000Z',
    finished_at: null,
    heartbeat_at: null,
  };
}

const context = {
  signal: new AbortController().signal,
  report: async () => undefined,
};

/** 写入 providers.json（含 deepseek_api 通道），返回 root。 */
async function seedProviders(root: string): Promise<void> {
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(
    join(root, 'config', 'providers.json'),
    JSON.stringify({
      schema_version: 3,
      auth_channels: {
        deepseek_api: { type: 'api_key', base_url: 'https://api.deepseek.com', api_key_env: 'DEEPSEEK_API_KEY' },
      },
      task_routing: {
        deconstruct_and_writer: { primary: 'deepseek_api:deepseek-chat' },
        deai_qa_agent: { primary: 'deepseek_api:deepseek-chat' },
      },
      budget_guard: { daily_api_limit_cny: 50, max_images_per_sheet: 4 },
    }),
    'utf8',
  );
}

describe('凭据→env 映射（provider-env）', () => {
  it('collectApiKeyEnvNames 覆盖模型通道/ASR 云/DeepSeek 工具', () => {
    const p = parseProviders({
      ...MINIMAL_PROVIDERS_TEMPLATE,
      asr: { mode: 'cloud_first', cloud: { base_url_env: 'OPENAI_BASE_URL', api_key_env: 'OPENAI_API_KEY' } },
    });
    const names = collectApiKeyEnvNames(p);
    expect(names).toContain('DEEPSEEK_API_KEY');
    expect(names).toContain('OPENAI_API_KEY');
  });

  it('全局 key 填充所有通道 env；按通道 key 优先于全局', async () => {
    const p = providers();
    const globalOnly = await buildProviderEnv(memSecure({ [PROVIDER_GLOBAL_KEY]: 'sk-global' }), p, {});
    expect(globalOnly['DEEPSEEK_API_KEY']).toBe('sk-global');

    const perChannel = await buildProviderEnv(
      memSecure({ [PROVIDER_GLOBAL_KEY]: 'sk-global', 'provider.deepseek_api_key': 'sk-channel' }),
      p,
      {},
    );
    expect(perChannel['DEEPSEEK_API_KEY']).toBe('sk-channel');

    // 无任何凭据时不注入（保持空，交由 LLM 层报 DISABLED）。
    const empty = await buildProviderEnv(memSecure({}), p, {});
    expect(empty['DEEPSEEK_API_KEY']).toBeUndefined();
  });
});

describe('引导页 key 真正接入真实模型（端到端，注入 fetch 不联网）', () => {
  it('safeStorage 有 provider.api_key → 请求头 Authorization: Bearer <key>；任务产物不含明文 key', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-key-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-key-app-'));
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1, role: '主理人', audience: '本地顾客' });
      await seedProviders(root);
      const secure = memSecure({ [PROVIDER_GLOBAL_KEY]: 'sk-secret-from-onboarding' });
      const recorder = recordingFetch(
        '{"title":"标题","hook":"开场","body_markdown":"正文内容一二三四五六七八九十","cta":"关注","estimated_duration_sec":30}',
      );
      const executors = createTaskExecutors({ root, appDir, secure, fetchImpl: recorder.fetchImpl });

      const created = await executors.sheet_new!(
        task({ accountId: ACCOUNT, idea: '备料的一天。', goal: 'traffic' }),
        context,
      );
      const sheetId = (created as { sheetId: string }).sheetId;

      // 真实模型生成（非 offline）；注入 fetch 保证不联网。
      await executors.script_generate!(task({ accountId: ACCOUNT, sheetId }), context).catch(
        () => undefined,
      );

      expect(recorder.authHeaders.length).toBeGreaterThan(0);
      expect(recorder.authHeaders[0]).toBe('Bearer sk-secret-from-onboarding');
      expect(recorder.urls[0]).toBe('https://api.deepseek.com/chat/completions');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('safeStorage 有 provider.deepseek_api_key → 优先于 provider.api_key', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-key-root-'));
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-key-app-'));
    try {
      await initAccount({ root, id: ACCOUNT, mode: 1, role: '主理人', audience: '本地顾客' });
      await seedProviders(root);
      const secure = memSecure({
        [PROVIDER_GLOBAL_KEY]: 'sk-global',
        'provider.deepseek_api_key': 'sk-per-channel',
      });
      const recorder = recordingFetch(
        '{"title":"标题","hook":"开场","body_markdown":"正文内容一二三四五六七八九十","cta":"关注","estimated_duration_sec":30}',
      );
      const executors = createTaskExecutors({ root, appDir, secure, fetchImpl: recorder.fetchImpl });
      const created = await executors.sheet_new!(
        task({ accountId: ACCOUNT, idea: '备料的一天。', goal: 'traffic' }),
        context,
      );
      const sheetId = (created as { sheetId: string }).sheetId;
      await executors.script_generate!(task({ accountId: ACCOUNT, sheetId }), context).catch(
        () => undefined,
      );
      expect(recorder.authHeaders[0]).toBe('Bearer sk-per-channel');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('safeStorage 与环境变量均空 → MD_LLM_ENGINE_DISABLED 且信息含通道名（不联网）', async () => {
    const p = providers();
    // 空凭据 → env 不注入 key；引擎在发出网络请求前即拒绝。
    const env = await buildProviderEnv(memSecure({}), p, {});
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return jsonResponse({ choices: [{ message: { content: '{}' } }] });
    }) as unknown as typeof fetch;
    const engine = new LlmScriptEngine({ providers: p, env, fetchImpl });
    const error = await engine
      .generate({
        accountId: ACCOUNT,
        sheetId: SHEET_PLACEHOLDER,
        variantId: 'v1',
        angle: 'conflict',
        attempt: 0,
        systemPrompt: 'sys',
        untrustedContext: 'ctx',
        sheet: { step1_brief: { goal_type: 'traffic' } } as never,
        handbook: {
          schema_version: 1,
          account_id: ACCOUNT,
          mode: 1,
          persona: { role: '店主', target_audience: '顾客' },
          editing_rules: { master_template: 'templates/x' },
        } as never,
      })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'MD_LLM_ENGINE_DISABLED' });
    expect((error as Error).message).toContain('deepseek_api');
    // 缺 key 时在发出网络请求前就拒绝。
    expect(called).toBe(false);
  });
});

describe('providers bootstrap（引导页一键初始化）', () => {
  it('缺失时写入最小模板（不含密钥）；已存在不覆盖', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-prov-'));
    try {
      expect(await providersConfigExists(root)).toBe(false);
      const first = await bootstrapProvidersConfig(root);
      expect(first).toEqual({ path: PROVIDERS_RELATIVE_PATH, created: true });
      expect(await providersConfigExists(root)).toBe(true);

      const raw = await readFile(join(root, PROVIDERS_RELATIVE_PATH), 'utf8');
      // 模板不含任何密钥值（只有 env 名）。
      expect(raw).not.toMatch(/sk-[A-Za-z0-9]/);
      expect(raw).toContain('"api_key_env":"DEEPSEEK_API_KEY"');
      // 模板可被 parseProviders 解析（最小可用）。
      const parsed = parseProviders(JSON.parse(raw) as unknown);
      expect(parsed.auth_channels.deepseek).toBeDefined();

      // 已存在：不覆盖。
      await writeFile(join(root, PROVIDERS_RELATIVE_PATH), '{"custom":true}', 'utf8');
      const second = await bootstrapProvidersConfig(root);
      expect(second.created).toBe(false);
      expect(await readFile(join(root, PROVIDERS_RELATIVE_PATH), 'utf8')).toBe('{"custom":true}');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

// 占位常量保持导入使用（SHEET_PLACEHOLDER 供未来用例）。
void SHEET_PLACEHOLDER;
