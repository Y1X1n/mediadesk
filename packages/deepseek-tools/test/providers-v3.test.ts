import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MdeskError, ERROR_CODES, parseProviders, resolveDeepseekTools } from '@mediadesk/core';

function example(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(new URL('../../../config/providers.example.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;
}

function v2(): Record<string, unknown> {
  return {
    schema_version: 2,
    auth_channels: {
      openai_main: { type: 'oauth_local', provider: 'openai' },
      compat_api: { type: 'api_key', api_key_env: 'OPENAI_COMPAT_API_KEY' },
    },
    task_routing: { deconstruct_and_writer: { primary: 'openai_main:gpt-5.2' } },
    budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 2 },
  };
}

function v3(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...v2(),
    schema_version: 3,
    deepseek_tools: {
      enabled: true,
      base_url: 'https://api.deepseek.com',
      api_key_env: 'DEEPSEEK_API_KEY',
      timeout_ms: 120_000,
      asr: { enabled: true },
      tts: { enabled: true },
      ocr: { enabled: true },
      search: { enabled: true },
      fetch: { enabled: true },
    },
    ...overrides,
  };
}

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('providers v3 schema', () => {
  it('v3 示例通过；缺省工具分项取默认值', () => {
    const parsed = parseProviders(example());
    expect(parsed.schema_version).toBe(3);
    expect(parsed.deepseek_tools?.base_url).toBe('https://api.deepseek.com');
    expect(parsed.deepseek_tools?.api_key_env).toBe('DEEPSEEK_API_KEY');
    expect(parsed.deepseek_tools?.enabled).toBe(false);
    expect(parsed.deepseek_tools?.asr.slice_seconds).toBe(115);
    expect(parsed.deepseek_tools?.asr.max_upload_mb).toBe(8);
    expect(parsed.budget_guard.daily_tts_chars).toBe(20_000);
    expect(parsed.budget_guard.daily_ocr_pages).toBe(200);
  });

  it('v1/v2 读取兼容；无 deepseek_tools 时工具全部 disabled', () => {
    const parsedV2 = parseProviders(v2());
    expect(parsedV2.schema_version).toBe(2);
    const status = resolveDeepseekTools(parsedV2);
    expect(status.configured).toBe(false);
    expect(status.enabled).toBe(false);
    expect(status.apiKeyEnv).toBe('DEEPSEEK_API_KEY');
    expect(status.tools).toEqual({ asr: false, tts: false, ocr: false, search: false, fetch: false });

    const v1 = { ...v2(), schema_version: 1 };
    expect(parseProviders(v1).schema_version).toBe(1);
  });

  it('总开关开启但分项关闭 → 对应工具 disabled', () => {
    const parsed = parseProviders(v3({ deepseek_tools: { enabled: true, asr: { enabled: true } } }));
    const status = resolveDeepseekTools(parsed);
    expect(status.configured).toBe(true);
    expect(status.enabled).toBe(true);
    expect(status.tools.asr).toBe(true);
    expect(status.tools.tts).toBe(false);
  });

  it('非法：未知字段、非 https base_url、切片参数越界、字面 key → 稳定错误', () => {
    const unknownField = catchMdesk(() => parseProviders(v3({ deepseek_tools: { enabled: true, unknown: 1 } })));
    expect(unknownField.code).toBe('MD_SCHEMA_INVALID');

    const http = catchMdesk(() =>
      parseProviders(v3({ deepseek_tools: { enabled: true, base_url: 'http://api.deepseek.com' } })),
    );
    expect(http.code).toBe('MD_SCHEMA_INVALID');

    const slice = catchMdesk(() =>
      parseProviders(v3({ deepseek_tools: { enabled: true, asr: { slice_seconds: 120, max_seconds: 115 } } })),
    );
    expect(slice.code).toBe('MD_SCHEMA_INVALID');

    const upload = catchMdesk(() =>
      parseProviders(v3({ deepseek_tools: { enabled: true, asr: { max_upload_mb: 9 } } })),
    );
    expect(upload.code).toBe('MD_SCHEMA_INVALID');

    const literalKey = catchMdesk(() =>
      parseProviders(v3({ deepseek_tools: { enabled: true, api_key: 'sk-abcdef1234567890' } })),
    );
    expect(literalKey.code).toBe('MD_CFG_SECRET_LITERAL');
    expect(JSON.stringify(literalKey.details)).not.toContain('sk-abcdef1234567890');

    const badEnv = catchMdesk(() =>
      parseProviders(v3({ deepseek_tools: { enabled: true, api_key_env: 'bad-env' } })),
    );
    expect(badEnv.code).toBe('MD_SCHEMA_INVALID');
  });

  it('budget_guard 分项非法值被拒绝', () => {
    const negative = catchMdesk(() =>
      parseProviders(v3({ budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 2, daily_tts_chars: -1 } })),
    );
    expect(negative.code).toBe('MD_SCHEMA_INVALID');
  });
});

describe('DeepSeek 工具错误码', () => {
  it('全部登记且按语义退出码（不得默认 6）', () => {
    expect(ERROR_CODES.MD_DS_TOOLS_DISABLED).toBe(1);
    expect(ERROR_CODES.MD_DS_TOOLS_AUTH).toBe(3);
    expect(ERROR_CODES.MD_DS_TOOLS_RATE_LIMIT).toBe(4);
    expect(ERROR_CODES.MD_DS_TOOLS_TIMEOUT).toBe(6);
    expect(ERROR_CODES.MD_DS_TOOLS_FAILED).toBe(6);
    expect(ERROR_CODES.MD_DS_TOOLS_BUDGET).toBe(3);
  });
});
