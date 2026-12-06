import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parseAsr } from '@mediadesk/core';
import {
  DEEPSEEK_ASR_ENDPOINT,
  DEEPSEEK_ASR_TIMING_SOURCE,
  DeepseekAsrAdapter,
  DS_ASR_MAX_BYTES,
  DS_ASR_MAX_SECONDS,
  buildDeepseekExtractArgs,
  buildDeepseekSliceArgs,
  charWeight,
  cleanText,
  dedupeOverlap,
  estimateTimeline,
  planDeepseekSlices,
  type DeepseekAsrSettings,
  type PreparedDeepseekAudio,
} from '../src/index.js';
import type { DeepseekToolResponse } from '@mediadesk/deepseek-tools';

const NOW = () => new Date('2026-04-01T00:00:00.000Z');
const ACCOUNT = 'acc_ds_asr';

function settings(overrides: Partial<DeepseekAsrSettings> = {}): DeepseekAsrSettings {
  return {
    enabled: true,
    baseUrl: 'https://api.deepseek.com',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    timeoutMs: 120_000,
    maxUploadMb: 8,
    maxSeconds: 120,
    sliceSeconds: 115,
    overlapMs: 1000,
    retry: 2,
    ...overrides,
  };
}

function prepared(parts: PreparedDeepseekAudio['parts'], durationMs = 180_000): PreparedDeepseekAudio {
  return {
    parts,
    durationMs,
    totalBytes: parts.reduce((sum, part) => sum + part.bytes, 0),
    checksum: 'd'.repeat(64),
    cleanup: async () => undefined,
  };
}

interface PreparedCall {
  sliceSeconds?: number;
  forceSplit?: boolean;
}

function preparerStub(calls: PreparedCall[], override?: () => PreparedDeepseekAudio) {
  let index = 0;
  return {
    async prepare(_path: string, options: { sliceSeconds?: number; forceSplit?: boolean }) {
      calls.push({
        ...(options.sliceSeconds === undefined ? {} : { sliceSeconds: options.sliceSeconds }),
        ...(options.forceSplit === undefined ? {} : { forceSplit: options.forceSplit }),
      });
      if (override !== undefined) {
        return override();
      }
      const parts = [
        { filePath: 'p0.wav', offsetMs: 0, durationMs: 115_000, bytes: 100, sha256: 'a' },
        { filePath: 'p1.wav', offsetMs: 114_000, durationMs: 66_000, bytes: 100, sha256: 'b' },
      ];
      const slice = parts[Math.min(index, parts.length - 1)];
      index += 1;
      return prepared([slice as PreparedDeepseekAudio['parts'][number]], 180_000);
    },
  };
}

function clientStub(handler: (call: number) => Promise<DeepseekToolResponse<{ text: string; request_id: string; duration_ms: number }>>) {
  let calls = 0;
  return {
    calls: () => calls,
    async request<T>(request: { path: string }) {
      expect(request.path).toBe(DEEPSEEK_ASR_ENDPOINT);
      calls += 1;
      return (await handler(calls)) as DeepseekToolResponse<T>;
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
  throw new Error('预期抛出 MdeskError');
}

describe('DeepSeek ASR 音频规整与切片', () => {
  it('转 WAV 参数为 16k mono 16-bit PCM；切片按 115s/1s 重叠', () => {
    expect(buildDeepseekExtractArgs('in.mp4', 'out.wav')).toEqual([
      '-y', '-i', 'in.mp4', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', 'out.wav',
    ]);
    expect(buildDeepseekSliceArgs('in.wav', 'part.wav', 114_000, 66_000)).toContain('-ss');
    expect(DS_ASR_MAX_BYTES).toBe(8 * 1024 * 1024);
    expect(DS_ASR_MAX_SECONDS).toBe(120);

    const plans = planDeepseekSlices(300_000);
    expect(plans).toEqual([
      { offsetMs: 0, durationMs: 115_000 },
      { offsetMs: 114_000, durationMs: 115_000 },
      { offsetMs: 229_000, durationMs: 71_000 },
    ]);
    // 更小体积上限收紧切片秒数。
    const tightened = planDeepseekSlices(120_000, { maxBytes: 16000 * 2 * 30 });
    expect(tightened[0]?.durationMs).toBe(30_000);
  });
});

describe('char-weight-v1 估算时间轴', () => {
  it('重叠去重（2–30 字符）；>30 字符保留原文并告警', () => {
    expect(dedupeOverlap('今天卖了三十份', '三十份，收摊。')).toEqual({ text: '，收摊。' });
    expect(dedupeOverlap('abc', 'def')).toEqual({ text: 'def' });
    const long = '一'.repeat(40);
    expect(dedupeOverlap(long, `${long}尾`)).toMatchObject({ text: `${long}尾` });
    expect(dedupeOverlap(long, `${long}尾`).warning).toContain('30');
    expect(charWeight('中')).toBe(1);
    expect(charWeight('a')).toBe(0.5);
    expect(charWeight(' ')).toBe(0.25);
    expect(cleanText('  你好，世界。。 ')).toBe('你好，世界。。');
  });

  it('单调不重叠不越界；单句 300ms–8s；输出 estimated 标记与 parts', () => {
    const timeline = estimateTimeline([
      { index: 0, offsetMs: 0, durationMs: 115_000, text: '早上七点开门，老客带了三个新客。', requestId: 'req_0' },
      { index: 1, offsetMs: 114_000, durationMs: 66_000, text: '三小时卖完三十份，收摊。', requestId: 'req_1' },
    ]);
    expect(timeline.segments.length).toBeGreaterThan(0);
    expect(timeline.segments.every((segment) => segment.timing === 'estimated')).toBe(true);
    for (let index = 0; index < timeline.segments.length; index += 1) {
      const segment = timeline.segments[index] as (typeof timeline.segments)[number];
      expect(segment.endMs).toBeGreaterThan(segment.startMs);
      expect(segment.endMs - segment.startMs).toBeGreaterThanOrEqual(300);
      expect(segment.endMs - segment.startMs).toBeLessThanOrEqual(8_000);
      if (index > 0) {
        expect(segment.startMs).toBeGreaterThanOrEqual(timeline.segments[index - 1]!.endMs);
      }
      expect(segment.endMs).toBeLessThanOrEqual(timeline.durationMs + 1);
    }
    expect(timeline.parts.map((part) => part.request_id)).toEqual(['req_0', 'req_1']);
    expect(timeline.parts.every((part) => part.chars > 0)).toBe(true);
  });
});

describe('DeepseekAsrAdapter（离线 mock）', () => {
  it('200：合法 asr.json（timing_mode=estimated、parts、单调时间轴）', async () => {
    const adapter = new DeepseekAsrAdapter({
      consent: true,
      settings: settings(),
      env: { DEEPSEEK_API_KEY: 'sk-test' } as NodeJS.ProcessEnv,
      client: clientStub(async (call) => ({
        status: 200,
        data: {
          text: call === 1 ? '早上七点开门。' : '老客带了三个新客。',
          request_id: `req_${String(call)}`,
          duration_ms: 60_000,
        },
      })) as never,
      audioPreparer: preparerStub([]) as never,
      readAudio: async () => new Uint8Array([1, 2, 3]),
    });
    const result = await adapter.transcribe({ audioPath: 'raw.mp4' });
    expect(result.timingMode).toBe('estimated');
    expect(result.timingSource).toBe(DEEPSEEK_ASR_TIMING_SOURCE);
    expect(result.parts).toHaveLength(1);
    const asr = parseAsr({
      schema_version: 3,
      sheet_id: '20260401_000000_abcd',
      account_id: ACCOUNT,
      duration_ms: result.durationMs,
      segments: result.segments.map((segment) => ({
        start_ms: segment.startMs,
        end_ms: segment.endMs,
        text: segment.text,
        timing: 'estimated',
      })),
      timing_mode: 'estimated',
      timing_source: result.timingSource,
      timing_confidence: 'low',
      parts: result.parts.map((part) => ({
        index: part.index,
        offset_ms: part.offsetMs,
        duration_ms: part.durationMs,
        chars: part.chars,
        ...(part.requestId === undefined ? {} : { request_id: part.requestId }),
      })),
    });
    expect(asr.timing_mode).toBe('estimated');
    expect(asr.segments.length).toBeGreaterThan(0);
  });

  it('413：缩小切片并强制重切后成功', async () => {
    const calls: PreparedCall[] = [];
    const adapter = new DeepseekAsrAdapter({
      consent: true,
      settings: settings(),
      client: clientStub(async (call) => {
        if (call === 1) {
          const error = new MdeskError('MD_DS_TOOLS_FAILED', 'too large', {
            details: { status: 413 },
          });
          throw error;
        }
        return { status: 200, data: { text: '缩片后成功。', request_id: 'req_2', duration_ms: 30_000 } };
      }) as never,
      audioPreparer: preparerStub(calls) as never,
      readAudio: async () => new Uint8Array([1]),
    });
    const result = await adapter.transcribe({ audioPath: 'raw.mp4' });
    expect(result.segments[0]?.text).toContain('缩片后成功');
    expect(calls.length).toBe(2);
    expect(calls[1]).toMatchObject({ sliceSeconds: 57, forceSplit: true });
  });

  it('429 退避重试一次后成功；408/504 → MD_ASR_TIMEOUT', async () => {
    const sleeps: number[] = [];
    const adapter = new DeepseekAsrAdapter({
      consent: true,
      settings: settings(),
      client: clientStub(async (call) => {
        if (call === 1) {
          throw new MdeskError('MD_DS_TOOLS_RATE_LIMIT', 'rate', { details: { status: 429 } });
        }
        return { status: 200, data: { text: '重试成功。', request_id: 'req_ok', duration_ms: 30_000 } };
      }) as never,
      audioPreparer: preparerStub([]) as never,
      readAudio: async () => new Uint8Array([1]),
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
    });
    const result = await adapter.transcribe({ audioPath: 'raw.mp4' });
    expect(result.segments[0]?.text).toContain('重试成功');
    expect(sleeps).toEqual([1000]);

    for (const status of [408, 504]) {
      const failing = new DeepseekAsrAdapter({
        consent: true,
        settings: settings(),
        client: clientStub(async () => {
          throw new MdeskError('MD_DS_TOOLS_TIMEOUT', 'timeout', { details: { status } });
        }) as never,
        audioPreparer: preparerStub([]) as never,
        readAudio: async () => new Uint8Array([1]),
      });
      expect((await catchMdesk(failing.transcribe({ audioPath: 'raw.mp4' }))).code).toBe('MD_ASR_TIMEOUT');
    }
  });

  it('未同意拒绝；预算超限拒绝；成功按分钟入账', async () => {
    const noConsent = new DeepseekAsrAdapter({
      consent: false,
      settings: settings(),
      client: clientStub(async () => ({ status: 200, data: { text: 'x', request_id: 'r', duration_ms: 1000 } })) as never,
      audioPreparer: preparerStub([]) as never,
      readAudio: async () => new Uint8Array([1]),
    });
    expect((await catchMdesk(noConsent.transcribe({ audioPath: 'raw.mp4' }))).code).toBe(
      'MD_ASR_CONSENT_REQUIRED',
    );

    const root = await mkdtemp(join(tmpdir(), 'mdesk-ds-asr-'));
    try {
      const budget = { appDir: root, dailyLimitMinutes: 1, now: NOW };
      const adapter = new DeepseekAsrAdapter({
        consent: true,
        settings: settings(),
        client: clientStub(async () => ({
          status: 200,
          data: { text: '预算内。', request_id: 'req_b', duration_ms: 30_000 },
        })) as never,
        audioPreparer: preparerStub([], () =>
          prepared([{ filePath: 'p.wav', offsetMs: 0, durationMs: 60_000, bytes: 10, sha256: 'a' }], 60_000),
        ) as never,
        readAudio: async () => new Uint8Array([1]),
        budget,
      });
      await adapter.transcribe({ audioPath: 'raw.mp4' });
      const second = await catchMdesk(adapter.transcribe({ audioPath: 'raw.mp4' }));
      expect(second.code).toBe('MD_ASR_BUDGET');

      const { readFile } = await import('node:fs/promises');
      const { toolsBudgetLedgerPath } = await import('@mediadesk/deepseek-tools');
      void toolsBudgetLedgerPath;
      const asrLedger = JSON.parse(
        await readFile(join(root, 'budget', 'asr-2026-04-01.json'), 'utf8'),
      ) as { used_minutes: number };
      expect(asrLedger.used_minutes).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
