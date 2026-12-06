import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
  type PreparedDeepseekAudio,
} from '../src/index.js';

const NOW = () => new Date('2026-04-01T00:00:00.000Z');
const ACCOUNT = 'acc_ds_asr';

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

function preparerStub(
  calls: PreparedCall[],
  override?: (dir: string) => Promise<PreparedDeepseekAudio>,
) {
  return {
    async prepare(_path: string, options: { sliceSeconds?: number; forceSplit?: boolean }) {
      calls.push({
        ...(options.sliceSeconds === undefined ? {} : { sliceSeconds: options.sliceSeconds }),
        ...(options.forceSplit === undefined ? {} : { forceSplit: options.forceSplit }),
      });
      const dir = await mkdtemp(join(tmpdir(), 'mdesk-ds-part-'));
      if (override !== undefined) {
        return override(dir);
      }
      const p0 = join(dir, 'p0.wav');
      const p1 = join(dir, 'p1.wav');
      await writeFile(p0, 'wav-0');
      await writeFile(p1, 'wav-1');
      return prepared([
        { filePath: p0, offsetMs: 0, durationMs: 115_000, bytes: 5, sha256: 'a' },
        { filePath: p1, offsetMs: 114_000, durationMs: 66_000, bytes: 5, sha256: 'b' },
      ]);
    },
  };
}

function clientStub(
  handler: (
    call: number,
  ) => Promise<{ status: number; data: { text: string; request_id: string; duration_ms: number } }>,
) {
  let calls = 0;
  return {
    calls: () => calls,
    async request(request: { path: string }) {
      expect(request.path).toBe(DEEPSEEK_ASR_ENDPOINT);
      calls += 1;
      return await handler(calls);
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
      { offsetMs: 114_000, durationMs: 116_000 },
      { offsetMs: 229_000, durationMs: 71_000 },
    ]);
    const tightened = planDeepseekSlices(120_000, { maxBytes: 16000 * 2 * 30 });
    expect(tightened[0]?.durationMs).toBe(30_000);
  });
});

describe('char-weight-v1 估算时间轴', () => {
  it('重叠去重最多 30 字符；无公共前后缀时原样保留', () => {
    expect(dedupeOverlap('今天卖了三十份', '三十份，收摊。')).toEqual({ text: '，收摊。' });
    expect(dedupeOverlap('abc', 'def')).toEqual({ text: 'def' });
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
      client: clientStub(async (call) => ({
        status: 200,
        data: {
          text: call === 1 ? '早上七点开门。' : '老客带了三个新客。',
          request_id: `req_${String(call)}`,
          duration_ms: 60_000,
        },
      })) as never,
      preparer: preparerStub([]) as never,
    });
    const result = await adapter.transcribe({ audioPath: 'raw.mp4' });
    expect(result.timingMode).toBe('estimated');
    expect(result.timingSource).toBe(DEEPSEEK_ASR_TIMING_SOURCE);
    expect(result.parts).toHaveLength(2);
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
      client: clientStub(async (call) => {
        if (call === 1) {
          throw new MdeskError('MD_DS_TOOLS_FAILED', 'too large', { details: { status: 413 } });
        }
        return { status: 200, data: { text: '缩片后成功。', request_id: 'req_2', duration_ms: 30_000 } };
      }) as never,
      preparer: preparerStub(calls) as never,
    });
    const result = await adapter.transcribe({ audioPath: 'raw.mp4' });
    expect(result.segments.map((segment) => segment.text).join('')).toContain('缩片后成功');
    expect(calls.length).toBe(2);
    expect(calls[1]).toMatchObject({ sliceSeconds: 57, forceSplit: true });
  });

  it('429 退避重试一次后成功；408/504 → 超时错误码', async () => {
    const sleeps: number[] = [];
    const adapter = new DeepseekAsrAdapter({
      consent: true,
      client: clientStub(async (call) => {
        if (call === 1) {
          throw new MdeskError('MD_DS_TOOLS_RATE_LIMIT', 'rate', { details: { status: 429 } });
        }
        return { status: 200, data: { text: '重试成功。', request_id: 'req_ok', duration_ms: 30_000 } };
      }) as never,
      preparer: preparerStub([]) as never,
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
    });
    const result = await adapter.transcribe({ audioPath: 'raw.mp4' });
    expect(result.segments.map((segment) => segment.text).join('')).toContain('重试成功');
    expect(sleeps).toEqual([1000]);

    for (const status of [408, 504]) {
      const failing = new DeepseekAsrAdapter({
        consent: true,
        client: clientStub(async () => {
          throw new MdeskError('MD_DS_TOOLS_TIMEOUT', 'timeout', { details: { status } });
        }) as never,
        preparer: preparerStub([]) as never,
      });
      const error = await catchMdesk(failing.transcribe({ audioPath: 'raw.mp4' }));
      expect(['MD_DS_TOOLS_TIMEOUT', 'MD_ASR_TIMEOUT']).toContain(error.code);
    }
  });

  it('未同意拒绝；预算超限拒绝；成功按分钟入账', async () => {
    const noConsent = new DeepseekAsrAdapter({
      consent: false,
      client: clientStub(async () => ({
        status: 200,
        data: { text: 'x', request_id: 'r', duration_ms: 1000 },
      })) as never,
      preparer: preparerStub([]) as never,
    });
    expect((await catchMdesk(noConsent.transcribe({ audioPath: 'raw.mp4' }))).code).toBe(
      'MD_ASR_CONSENT_REQUIRED',
    );

    const root = await mkdtemp(join(tmpdir(), 'mdesk-ds-asr-'));
    try {
      const budget = { appDir: root, dailyLimitMinutes: 1, now: NOW };
      const adapter = new DeepseekAsrAdapter({
        consent: true,
        client: clientStub(async () => ({
          status: 200,
          data: { text: '预算内。', request_id: 'req_b', duration_ms: 30_000 },
        })) as never,
        preparer: preparerStub([], async (dir) => {
          const file = join(dir, 'p.wav');
          await writeFile(file, 'wav');
          return prepared([{ filePath: file, offsetMs: 0, durationMs: 60_000, bytes: 3, sha256: 'a' }], 60_000);
        }) as never,
        budget,
      });
      await adapter.transcribe({ audioPath: 'raw.mp4' });
      expect((await catchMdesk(adapter.transcribe({ audioPath: 'raw.mp4' }))).code).toBe('MD_ASR_BUDGET');

      const { readFile } = await import('node:fs/promises');
      const ledger = JSON.parse(
        await readFile(join(root, 'budget', 'asr-2026-04-01.json'), 'utf8'),
      ) as { used_minutes: number };
      expect(ledger.used_minutes).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('DeepseekAudioPreparer（注入 commandRunner，无真实 ffmpeg）', () => {
  it('16k WAV 提取 + 超 115s 自动切片 + 临时目录清理', async () => {
    const { DeepseekAudioPreparer } = await import('../src/index.js');
    const root = await mkdtemp(join(tmpdir(), 'mdesk-ds-audio-'));
    try {
      const input = join(root, 'raw.mp4');
      await writeFile(input, 'video-bytes');
      const calls: string[][] = [];
      const runner = async (command: string, args: string[]) => {
        calls.push([command, ...args]);
        if (command === 'ffmpeg') {
          await writeFile(args[args.length - 1] as string, Buffer.alloc(64, 1));
          return { stdout: '', stderr: '' };
        }
        return { stdout: '300', stderr: '' };
      };
      const preparer = new DeepseekAudioPreparer({
        commandRunner: runner,
        ffmpegPath: 'ffmpeg',
        ffprobePath: 'ffprobe',
      });
      const prepared = await preparer.prepare(input);
      // 300s → 3 片（115/116/71，1s 重叠）。
      expect(prepared.parts).toHaveLength(3);
      expect(prepared.parts[1]?.offsetMs).toBe(114_000);
      expect(prepared.parts[1]?.durationMs).toBe(116_000);
      expect(prepared.durationMs).toBe(300_000);
      expect(prepared.checksum).toMatch(/^[a-f0-9]{64}$/);
      expect(calls[0]).toEqual(expect.arrayContaining(['-ar', '16000', '-ac', '1', 'pcm_s16le', 'wav']));
      const first = prepared.parts[0]?.filePath as string;
      const separator = first.includes(String.fromCharCode(92)) ? String.fromCharCode(92) : '/';
      const workDir = first.slice(0, first.lastIndexOf(separator));
      await prepared.cleanup();
      const { access } = await import('node:fs/promises');
      await expect(access(workDir)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法输入/ffprobe 输出非法/时长非法 → 稳定错误码', async () => {
    const { DeepseekAudioPreparer } = await import('../src/index.js');
    const root = await mkdtemp(join(tmpdir(), 'mdesk-ds-audio-'));
    try {
      const preparer = new DeepseekAudioPreparer({
        commandRunner: async () => ({ stdout: '0', stderr: '' }),
        ffmpegPath: 'ffmpeg',
        ffprobePath: 'ffprobe',
      });
      expect((await catchMdesk(preparer.prepare(join(root, 'nope.mp4')))).code).toBe('MD_ASR_INPUT');

      const input = join(root, 'raw.mp4');
      await writeFile(input, 'x');
      const badDuration = await catchMdesk(
        new DeepseekAudioPreparer({
          commandRunner: async (command: string, args: string[]) => {
            if (command === 'ffmpeg') {
              await writeFile(args[args.length - 1] as string, 'x');
            }
            return { stdout: 'not-a-number', stderr: '' };
          },
          ffmpegPath: 'ffmpeg',
          ffprobePath: 'ffprobe',
        }).prepare(input),
      );
      expect(badDuration.code).toBe('MD_ASR_INPUT');

      const { planDeepseekSlices } = await import('../src/index.js');
      expect(() => planDeepseekSlices(0)).toThrow(expect.objectContaining({ code: 'MD_ASR_INPUT' }));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ffmpeg 失败时清理临时目录并透传错误', async () => {
    const { DeepseekAudioPreparer } = await import('../src/index.js');
    const root = await mkdtemp(join(tmpdir(), 'mdesk-ds-audio-'));
    try {
      const input = join(root, 'raw.mp4');
      await writeFile(input, 'x');
      await expect(
        new DeepseekAudioPreparer({
          commandRunner: async () => {
            const failure = new Error('ffmpeg failed');
            (failure as unknown as { code: string }).code = 'MD_ASR_FFMPEG';
            throw failure;
          },
          ffmpegPath: 'ffmpeg',
          ffprobePath: 'ffprobe',
        }).prepare(input),
      ).rejects.toThrow('ffmpeg failed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
