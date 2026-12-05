import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  ASR_BUDGET,
  ASR_CONFIG,
  ASR_CONSENT_REQUIRED,
  ASR_FALLBACK_LOCAL,
  ASR_INPUT,
  ASR_OUTPUT_INVALID,
  ASR_TIMEOUT,
  CloudWhisperAdapter,
  asrBudgetLedgerPath,
  type AudioPreparer,
  type FetchLike,
} from '../src/index.js';

const CHECKSUM = 'a'.repeat(64);

function verboseBody(overrides: Record<string, unknown> = {}): unknown {
  return {
    task: 'transcribe',
    language: 'zh',
    duration: 60,
    text: '你好世界',
    segments: [
      { id: 0, start: 0, end: 2.5, text: '你好' },
      { id: 1, start: 2.5, end: 5, text: '世界' },
    ],
    ...overrides,
  };
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function makePreparer(
  options: { durationMs?: number; forceParts?: number } = {},
): Promise<AudioPreparer & { calls: Array<{ forceSplit?: boolean }>; cleanupCount: () => number }>
{
  let cleanupCount = 0;
  const calls: Array<{ forceSplit?: boolean }> = [];
  return {
    calls,
    cleanupCount: () => cleanupCount,
    async prepare(_inputPath, prepareOptions) {
      calls.push({ ...(prepareOptions.forceSplit === undefined ? {} : { forceSplit: prepareOptions.forceSplit }) });
      const count = prepareOptions.forceSplit === true && options.forceParts !== undefined ? options.forceParts : 1;
      const dir = await mkdtemp(join(tmpdir(), 'mdesk-asr-cloud-'));
      const parts = [];
      for (let index = 0; index < count; index += 1) {
        const filePath = join(dir, `part-${index}.flac`);
        await writeFile(filePath, Buffer.from([index, 1, 2, 3]));
        parts.push({
          filePath,
          offsetMs: index * 599_800,
          durationMs: options.durationMs ?? 60_000,
          bytes: 4,
          sha256: CHECKSUM,
        });
      }
      const durationMs = options.durationMs ?? 60_000;
      return {
        parts,
        durationMs,
        totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0),
        checksum: CHECKSUM,
        cleanup: async () => {
          cleanupCount += 1;
          await rm(dir, { recursive: true, force: true });
        },
      };
    },
  };
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

function makeAdapter(
  fetchImpl: FetchLike,
  preparer: AudioPreparer,
  overrides: Partial<ConstructorParameters<typeof CloudWhisperAdapter>[0]> = {},
): CloudWhisperAdapter {
  return new CloudWhisperAdapter({
    consent: true,
    baseUrl: 'https://api.example.com/v1/',
    apiKey: 'sk-test-secret',
    audioPreparer: preparer,
    fetchImpl,
    ...overrides,
  });
}

describe('CloudWhisperAdapter：构造校验与响应边界', () => {
  it('空 base_url/api_key、超长 prompt 在构造时拒绝', () => {
    expect(() => new CloudWhisperAdapter({ consent: true, baseUrl: '', apiKey: 'k' })).toThrow(
      expect.objectContaining({ code: ASR_CONFIG }),
    );
    expect(() => new CloudWhisperAdapter({ consent: true, baseUrl: 'https://x', apiKey: ' ' })).toThrow(
      expect.objectContaining({ code: ASR_CONFIG }),
    );
    expect(
      () =>
        new CloudWhisperAdapter({
          consent: true,
          baseUrl: 'https://x',
          apiKey: 'k',
          prompt: 'x'.repeat(201),
        }),
    ).toThrow(expect.objectContaining({ code: ASR_INPUT }));
  });

  it('网络失败/非法 JSON/空 segments 都稳定失败', async () => {
    const preparer = await makePreparer();
    const network = makeAdapter(async () => {
      throw new Error('network down');
    }, preparer);
    const networkError = await catchMdesk(network.transcribe({ audioPath: 'ignored.mp4' }));
    expect(networkError.code).toBe('MD_ASR_REQUEST_FAILED');

    const malformed = makeAdapter(async () => new Response('not-json', { status: 200 }), preparer);
    const malformedError = await catchMdesk(malformed.transcribe({ audioPath: 'ignored.mp4' }));
    expect(malformedError.code).toBe(ASR_OUTPUT_INVALID);

    const empty = makeAdapter(async () => response({ segments: [] }), preparer);
    const emptyError = await catchMdesk(empty.transcribe({ audioPath: 'ignored.mp4' }));
    expect(emptyError.code).toBe(ASR_OUTPUT_INVALID);
    await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
  });
});

describe('CloudWhisperAdapter：请求、重试与 413 分段', () => {
  it('200 verbose_json → 合法分段、模型/语言与 multipart 字段', async () => {
    const preparer = await makePreparer();
    let captured: RequestInit | undefined;
    const fetchImpl: FetchLike = async (_input, init) => {
      captured = init;
      return response(verboseBody());
    };
    const adapter = makeAdapter(fetchImpl, preparer, { model: 'whisper-1', costPerMinuteCny: 0.1 });
    try {
      const result = await adapter.transcribe({ audioPath: 'ignored.mp4' });
      expect(result.provider).toBe('cloud-whisper');
      expect(result.model).toBe('whisper-1');
      expect(result.language).toBe('zh');
      expect(result.durationMs).toBe(60_000);
      expect(result.segments).toEqual([
        { startMs: 0, endMs: 2500, text: '你好' },
        { startMs: 2500, endMs: 5000, text: '世界' },
      ]);
      expect(result.costEstimateCny).toBe(0.1);
      expect(result.checksum).toBe(CHECKSUM);
      const form = captured?.body as FormData;
      expect(form.get('model')).toBe('whisper-1');
      expect(form.get('language')).toBe('zh');
      expect(form.get('response_format')).toBe('verbose_json');
      expect(form.get('timestamp_granularities[]')).toBe('segment');
      expect(captured?.headers).toMatchObject({ Authorization: 'Bearer sk-test-secret' });
      expect(preparer.cleanupCount()).toBe(1);
    } finally {
      await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
    }
  });

  it('未同意时在抽取/请求前拒绝', async () => {
    const preparer = await makePreparer();
    let fetched = 0;
    const adapter = new CloudWhisperAdapter({
      consent: false,
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test-secret',
      audioPreparer: preparer,
      fetchImpl: async () => {
        fetched += 1;
        return response(verboseBody());
      },
    });
    const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
    expect(error.code).toBe(ASR_CONSENT_REQUIRED);
    expect(error.exitCode).toBe(1);
    expect(fetched).toBe(0);
    expect(preparer.calls).toHaveLength(0);
  });

  it('429 退避 2s、5xx 退避 8s，各重试 1 次', async () => {
    const preparer = await makePreparer();
    const sleeps: number[] = [];
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return calls === 1 ? response({}, 429) : response(verboseBody());
    };
    const adapter = makeAdapter(fetchImpl, preparer, {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    try {
      const result = await adapter.transcribe({ audioPath: 'ignored.mp4' });
      expect(result.segments).toHaveLength(2);
      expect(sleeps).toEqual([2000]);
      expect(calls).toBe(2);
    } finally {
      await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
    }

    const preparer2 = await makePreparer();
    let calls2 = 0;
    const fetch2: FetchLike = async () => {
      calls2 += 1;
      return calls2 === 1 ? response({}, 503) : response(verboseBody());
    };
    const adapter2 = makeAdapter(fetch2, preparer2, {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    try {
      await adapter2.transcribe({ audioPath: 'ignored.mp4' });
      expect(sleeps).toEqual([2000, 8000]);
      expect(calls2).toBe(2);
    } finally {
      await preparer2.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
    }
  });

  it('401/400 不重试', async () => {
    for (const status of [401, 400]) {
      const preparer = await makePreparer();
      let calls = 0;
      const adapter = makeAdapter(
        async () => {
          calls += 1;
          return response({}, status);
        },
        preparer,
      );
      const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
      expect(error.code).toBe(status === 401 ? 'MD_ASR_AUTH_FAILED' : 'MD_ASR_REQUEST_FAILED');
      expect(error.exitCode).toBe(status === 401 ? 3 : 6);
      expect(calls).toBe(1);
      await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
    }
  });

  it('120s 超时 → MD_ASR_TIMEOUT', async () => {
    const preparer = await makePreparer();
    const adapter = makeAdapter(() => new Promise<Response>(() => undefined), preparer, {
      timeoutMs: 5,
    });
    const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
    expect(error.code).toBe(ASR_TIMEOUT);
    expect(error.exitCode).toBe(6);
    await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
  });

  it('413 触发强制分段并重试', async () => {
    const preparer = await makePreparer({ forceParts: 2 });
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return calls === 1 ? response({}, 413) : response(verboseBody());
    };
    const adapter = makeAdapter(fetchImpl, preparer);
    try {
      const result = await adapter.transcribe({ audioPath: 'ignored.mp4' });
      expect(preparer.calls).toEqual([{}, { forceSplit: true }]);
      expect(calls).toBe(3);
      expect(result.segments).toHaveLength(4);
    } finally {
      await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
    }
  });

  it('强制分段后仍 413 → REQUEST_FAILED', async () => {
    const preparer = await makePreparer();
    const adapter = makeAdapter(async () => response({}, 413), preparer);
    const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
    expect(error.code).toBe('MD_ASR_REQUEST_FAILED');
    expect(error.details).toMatchObject({ status: 413 });
    await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
  });
});

describe('CloudWhisperAdapter：失败信号与隐私', () => {
  it('连续 3 次失败 → fallback_local', async () => {
    const preparer = await makePreparer();
    const adapter = makeAdapter(async () => response({}, 500), preparer, {
      sleep: async () => undefined,
    });
    try {
      await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
      const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
      expect(error.code).toBe(ASR_FALLBACK_LOCAL);
      expect(error.exitCode).toBe(4);
      expect(error.details).toMatchObject({ fallback_local: true, failures: 3 });
    } finally {
      await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
    }
  });

  it('日志不含正文/密钥，只含字节/时长/哈希', async () => {
    const preparer = await makePreparer();
    const lines: string[] = [];
    const adapter = makeAdapter(async () => response(verboseBody()), preparer, {
      logger: {
        debug: (event, fields) => lines.push(`${event} ${JSON.stringify(fields ?? {})}`),
        info: (event, fields) => lines.push(`${event} ${JSON.stringify(fields ?? {})}`),
        warn: () => undefined,
        error: () => undefined,
        child: () => {
          throw new Error('not used');
        },
      },
    });
    try {
      await adapter.transcribe({ audioPath: 'ignored.mp4' });
      const joined = lines.join('\n');
      expect(joined).not.toContain('你好');
      expect(joined).not.toContain('世界');
      expect(joined).not.toContain('sk-test-secret');
      expect(joined).toContain('bytes');
      expect(joined).toContain('duration_ms');
      expect(joined).toContain('sha256');
    } finally {
      await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
    }
  });

  it('非法 verbose_json → MD_ASR_OUTPUT_INVALID', async () => {
    const preparer = await makePreparer();
    const adapter = makeAdapter(async () => response({ language: 'zh', segments: [] }), preparer);
    const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
    expect(error.code).toBe(ASR_OUTPUT_INVALID);
    expect(error.exitCode).toBe(1);
    await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
  });

  it('预算超限在上传前拒绝并写 MD_ASR_BUDGET', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-budget-'));
    const preparer = await makePreparer({ durationMs: 120_000 });
    let fetched = 0;
    const adapter = makeAdapter(
      async () => {
        fetched += 1;
        return response(verboseBody());
      },
      preparer,
      {
        budget: { appDir, dailyLimitMinutes: 1, now: () => new Date('2026-01-02T03:04:05Z') },
      },
    );
    try {
      const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
      expect(error.code).toBe(ASR_BUDGET);
      expect(error.exitCode).toBe(3);
      expect(fetched).toBe(0);
    } finally {
      await preparer.prepare('ignored.mp4', { maxBytes: 1 }).then((value) => value.cleanup());
      await rm(appDir, { recursive: true, force: true });
    }
  });
});


describe('CloudWhisperAdapter：预算预留并发与 body 超时', () => {
  const NOW = () => new Date('2026-01-02T12:00:00Z');

  it('并发两个请求只有一个上传，另一个在 fetch 前返回 MD_ASR_BUDGET', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-budget-'));
    const preparer = await makePreparer();
    const ledgerPath = asrBudgetLedgerPath({ appDir, now: NOW, dailyLimitMinutes: 1 });
    let fetchCalls = 0;
    let ledgerDuringFetch: { used_minutes: number; reserved_minutes: number; reservations: unknown[] } | undefined;
    const fetchImpl: FetchLike = async () => {
      fetchCalls += 1;
      ledgerDuringFetch = JSON.parse(await readFile(ledgerPath, 'utf8')) as typeof ledgerDuringFetch;
      return response(verboseBody());
    };
    const options = {
      budget: { appDir, dailyLimitMinutes: 1, now: NOW },
    };
    const first = makeAdapter(fetchImpl, preparer, options);
    const second = makeAdapter(fetchImpl, preparer, options);
    try {
      const settled = await Promise.allSettled([
        first.transcribe({ audioPath: 'ignored.mp4' }),
        second.transcribe({ audioPath: 'ignored.mp4' }),
      ]);
      const rejected = settled.filter(
        (entry): entry is PromiseRejectedResult => entry.status === 'rejected',
      );
      expect(rejected).toHaveLength(1);
      expect(rejected[0]?.reason).toBeInstanceOf(MdeskError);
      expect((rejected[0]?.reason as MdeskError).code).toBe(ASR_BUDGET);
      expect(fetchCalls).toBe(1);
      expect(ledgerDuringFetch).toMatchObject({
        used_minutes: 0,
        reserved_minutes: 1,
      });
      expect(ledgerDuringFetch?.reservations).toHaveLength(1);
      const ledger = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
        used_minutes: number;
        reserved_minutes: number;
        reservations: unknown[];
      };
      expect(ledger).toMatchObject({ used_minutes: 1, reserved_minutes: 0 });
      expect(ledger.reservations).toEqual([]);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('上传失败回滚预留，随后可再次使用预算', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-asr-budget-'));
    const preparer = await makePreparer();
    const ledgerPath = asrBudgetLedgerPath({ appDir, now: NOW, dailyLimitMinutes: 1 });
    let fetchCalls = 0;
    const failing = makeAdapter(
      async () => {
        fetchCalls += 1;
        throw new Error('network down');
      },
      preparer,
      { budget: { appDir, dailyLimitMinutes: 1, now: NOW } },
    );
    try {
      const error = await catchMdesk(failing.transcribe({ audioPath: 'ignored.mp4' }));
      expect(error.code).toBe('MD_ASR_REQUEST_FAILED');
      const rolledBack = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
        used_minutes: number;
        reserved_minutes: number;
        reservations: unknown[];
      };
      expect(rolledBack).toMatchObject({ used_minutes: 0, reserved_minutes: 0 });
      expect(rolledBack.reservations).toEqual([]);

      const succeeding = makeAdapter(
        async () => {
          fetchCalls += 1;
          return response(verboseBody());
        },
        preparer,
        { budget: { appDir, dailyLimitMinutes: 1, now: NOW } },
      );
      await succeeding.transcribe({ audioPath: 'ignored.mp4' });
      expect(fetchCalls).toBe(2);
      const used = JSON.parse(await readFile(ledgerPath, 'utf8')) as { used_minutes: number };
      expect(used.used_minutes).toBe(1);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('headers 返回后 body 挂起也会超时（不永久挂起）', async () => {
    const preparer = await makePreparer();
    const hanging = new Response(new ReadableStream<Uint8Array>({ start() {} }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    const adapter = makeAdapter(async () => hanging, preparer, { timeoutMs: 20 });
    const startedAt = Date.now();
    const error = await catchMdesk(adapter.transcribe({ audioPath: 'ignored.mp4' }));
    expect(error.code).toBe(ASR_TIMEOUT);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
