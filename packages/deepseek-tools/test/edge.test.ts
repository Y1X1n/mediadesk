import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  DeepseekToolsClient,
  assertConsent,
  consentFilePath,
  estimateToolCost,
  hasConsent,
  readToolBudget,
  reserveToolBudget,
  rollbackToolBudget,
  toolBudgetAmount,
  toolsBudgetLedgerPath,
  type DeepseekToolsConfig,
  type FetchLike,
  type ToolBudgetLimits,
  type ToolBudgetOptions,
} from '../src/index.js';

const LIMITS: ToolBudgetLimits = {
  asr_minutes: 10,
  tts_chars: 1000,
  ocr_pages: 5,
  search_calls: 3,
  fetch_calls: 3,
};
const NOW = () => new Date('2026-12-06T10:00:00.000Z');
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
    retryDelayMs: 1,
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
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

describe('客户端边界', () => {
  it('网络错误 → MD_DS_TOOLS_FAILED；外部 AbortSignal → MD_DS_TOOLS_TIMEOUT', async () => {
    const network: FetchLike = () => Promise.reject(new Error('ECONNRESET'));
    const failed = await catchMdesk(client(network).request({ path: '/v1/tools/asr' }));
    expect(failed.code).toBe('MD_DS_TOOLS_FAILED');
    expect(JSON.stringify(failed.details)).not.toContain('ECONNRESET');

    const controller = new AbortController();
    controller.abort();
    const aborting: FetchLike = (_input, init) => {
      if (init?.signal?.aborted === true) {
        const error = new Error('aborted');
        error.name = 'AbortError';
        return Promise.reject(error);
      }
      return Promise.resolve(jsonResponse(200, {}));
    };
    const aborted = await catchMdesk(
      client(aborting).request({ path: '/v1/tools/asr', signal: controller.signal }),
    );
    expect(aborted.code).toBe('MD_DS_TOOLS_TIMEOUT');
  });

  it('408/504 → MD_DS_TOOLS_TIMEOUT（504 先重试一次）；空响应体视为成功 data=undefined', async () => {
    let calls = 0;
    const timeoutStatus: FetchLike = () => {
      calls += 1;
      return Promise.resolve(jsonResponse(504, { error: 'timeout' }));
    };
    const timedOut = await catchMdesk(client(timeoutStatus).request({ path: '/v1/tools/asr' }));
    expect(timedOut.code).toBe('MD_DS_TOOLS_TIMEOUT');
    expect(calls).toBe(2);

    const status408: FetchLike = () => Promise.resolve(jsonResponse(408, {}));
    expect((await catchMdesk(client(status408).request({ path: '/v1/tools/asr' }))).code).toBe(
      'MD_DS_TOOLS_TIMEOUT',
    );

    const empty = await client(() => Promise.resolve(new Response('', { status: 200 }))).request({
      path: '/v1/tools/ocr',
    });
    expect(empty.status).toBe(200);
    expect(empty.data).toBeUndefined();
    expect(empty.requestId).toBeUndefined();

    const nonObject = await client(() => Promise.resolve(jsonResponse(200, [1, 2]))).request({
      path: '/v1/tools/search',
    });
    expect(nonObject.requestId).toBeUndefined();
  });

  it('request timeoutMs 覆盖配置；默认 fetch 来自 globalThis', async () => {
    const original = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (() => {
      called += 1;
      return Promise.resolve(jsonResponse(200, { request_id: 'req_global' }));
    }) as typeof fetch;
    try {
      const instance = new DeepseekToolsClient({ config: config(), env: ENV, sleep: async () => undefined });
      const result = await instance.request({ path: '/v1/tools/fetch', timeoutMs: 2000 });
      expect(result.requestId).toBe('req_global');
      expect(called).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('预算账本边界', () => {
  it('ledgerPath 覆盖；账本非对象/字段类型异常 → 容错或稳定错误', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-tools-budget2-'));
    const options: ToolBudgetOptions = { appDir, now: NOW, limits: LIMITS };
    try {
      expect(toolsBudgetLedgerPath({ ...options, ledgerPath: 'C:/tmp/custom.json' })).toBe('C:/tmp/custom.json');

      const custom = join(appDir, 'custom.json');
      await writeFile(custom, JSON.stringify({ schema_version: 1, used: { asr_minutes: 'x' }, cny_by_tool: null, reservations: 'no', usage: 3 }), 'utf8');
      const parsed = await readToolBudget({ ...options, ledgerPath: custom });
      expect(parsed.used.asr_minutes).toBe(0);
      expect(parsed.reservations).toEqual([]);
      expect(parsed.usage).toEqual([]);

      await writeFile(custom, JSON.stringify([1, 2]), 'utf8');
      expect((await catchMdesk(readToolBudget({ ...options, ledgerPath: custom }))).code).toBe(
        'MD_DS_TOOLS_BUDGET',
      );
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('预留数量非法 → MD_DS_TOOLS_BUDGET；工具量换算与单价缺省分支', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-tools-budget3-'));
    const options: ToolBudgetOptions = { appDir, now: NOW, limits: LIMITS };
    try {
      expect((await catchMdesk(reserveToolBudget(options, 'asr_minutes', -1, 'asr'))).code).toBe(
        'MD_DS_TOOLS_BUDGET',
      );
      expect(toolBudgetAmount('asr_minutes', { minutes: 2 })).toBe(2);
      expect(toolBudgetAmount('tts_chars', { chars: 10 })).toBe(10);
      expect(toolBudgetAmount('ocr_pages', { pages: 1 })).toBe(1);
      expect(toolBudgetAmount('search_calls', { calls: 3 })).toBe(3);
      expect(toolBudgetAmount('fetch_calls', {})).toBe(0);
      expect(estimateToolCost('search_calls', 2)).toBeCloseTo(0.01, 6);
      expect(estimateToolCost('asr_minutes', 0)).toBe(0);

      const reservation = await reserveToolBudget(options, 'fetch_calls', 1, 'fetch');
      expect(reservation.label).toBe('fetch');
      await rollbackToolBudget(options, reservation);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('同意文件边界', () => {
  it('consentPath 覆盖；损坏文件视为未同意；默认路径在 appDir/consent 下', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-tools-consent2-'));
    try {
      expect(consentFilePath({ appDir })).toContain(join('consent', 'deepseek-tools.json'));
      const consentPath = join(appDir, 'custom-consent.json');
      await writeFile(consentPath, '{broken', 'utf8');
      expect(await hasConsent({ consentPath }, 'asr_upload')).toBe(false);
      expect((await catchMdesk(assertConsent({ consentPath }, 'asr_upload'))).code).toBe('MD_DS_TOOLS_AUTH');

      await mkdir(appDir, { recursive: true });
      await writeFile(consentPath, JSON.stringify({ schema_version: 1, scope: 'asr_upload', vendor: 'deepseek' }), 'utf8');
      expect(await hasConsent({ consentPath }, 'asr_upload')).toBe(false);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });
});
