import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import {
  DS_TTS_MAX_BODY_BYTES,
  DS_TTS_MAX_CHARS,
  billedChars,
  splitForTts,
  synthesizeSpeech,
  ttsOutputDir,
  type DsTtsOptions,
} from '../src/index.js';
import { grantConsent } from '../src/consent.js';

const NOW = () => new Date('2026-12-07T00:00:00.000Z');
const ACCOUNT = 'acc_tts';
const SHEET = '20261207_000000_abcd';

function clientStub(
  handler: (call: number, body: { text: string; voice_id: string; format: string; filter_markdown: boolean }) => Promise<{
    status: number;
    bytes: Uint8Array;
    contentType: string;
  }>,
) {
  const calls: Array<{ text: string; voice_id: string; format: string }> = [];
  let count = 0;
  return {
    calls,
    async requestBinary(request: { body?: string | Uint8Array }) {
      count += 1;
      const body = JSON.parse(String(request.body)) as {
        text: string;
        voice_id: string;
        format: string;
        filter_markdown: boolean;
      };
      calls.push({ text: body.text, voice_id: body.voice_id, format: body.format });
      return await handler(count, body);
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

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-tts-'));
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-tts-app-'));
  await grantConsent({ appDir, now: NOW }, 'tts_text');
  return { root, appDir };
}

function baseOptions(root: string, appDir: string, client: DsTtsOptions['client']): DsTtsOptions {
  return {
    client,
    consent: true,
    consentOptions: { appDir, now: NOW },
    root,
    outputDir: ttsOutputDir(root, ACCOUNT, SHEET, 'run1'),
  } as DsTtsOptions;
}

describe('TTS 计费字符与切分', () => {
  it('中文按 2、其他按 1；超长按标点切分且不丢字', () => {
    expect(billedChars('你好')).toBe(4);
    expect(billedChars('ab1')).toBe(3);
    expect(DS_TTS_MAX_CHARS).toBe(10_000);
    expect(DS_TTS_MAX_BODY_BYTES).toBe(64 * 1024);

    const text = '第一句。第二句！第三句？';
    const parts = splitForTts(text, 6); // 每句「X句。」= 1+2+2=... 中文按 2
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join('')).toBe(text);

    // 单段超长硬切，拼回原文。
    const long = '一'.repeat(20);
    const hard = splitForTts(long, 5);
    expect(hard.join('')).toBe(long);
    expect(hard.every((part) => billedChars(part) <= 5)).toBe(true);

    expect(() => splitForTts('   ', 100)).toThrow(MdeskError);
  });
});

describe('TTS 合成', () => {
  it('未同意拒绝；未知 voice/format 拒绝（不静默替换）', async () => {
    const { root, appDir } = await setup();
    try {
      const client = clientStub(async () => ({ status: 200, bytes: new Uint8Array([1]), contentType: 'audio/wav' }));
      const noConsent = await catchMdesk(
        synthesizeSpeech({
          ...baseOptions(root, appDir, client),
          consent: false,
          text: '你好',
        }),
      );
      expect(noConsent.code).toBe('MD_DS_TOOLS_DISABLED');

      const badVoice = await catchMdesk(
        synthesizeSpeech({ ...baseOptions(root, appDir, client), text: '你好', voice: 'robot' }),
      );
      expect(badVoice.message).toContain('voice');

      const badFormat = await catchMdesk(
        synthesizeSpeech({ ...baseOptions(root, appDir, client), text: '你好', format: 'mp3' }),
      );
      expect(badFormat.message).toContain('format');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('超长分段逐段合成并拼接；输出相对路径、字符数、哈希', async () => {
    const { root, appDir } = await setup();
    try {
      const client = clientStub(async (call) => ({
        status: 200,
        bytes: new Uint8Array([call, call]),
        contentType: 'audio/wav',
      }));
      const text = '第一段。第二段。第三段。';
      const result = await synthesizeSpeech({
        ...baseOptions(root, appDir, client),
        text,
        maxCharsPerRequest: 8, // 每句「第一段。」= 4 中文×2? -> 6 计费，能装下
        basename: 'voiceover',
      });
      expect(client.calls.length).toBeGreaterThanOrEqual(2);
      expect(client.calls.every((call) => call.voice_id === 'stella')).toBe(true);
      expect(client.calls.every((call) => call.format === 'wav')).toBe(true);
      expect(result.segments).toBe(client.calls.length);
      expect(result.chars).toBe(billedChars(text));
      expect(result.relativePath).toBe(
        `workspaces/${ACCOUNT}/sheets/${SHEET}/prep/tts/run1/voiceover.wav`,
      );
      expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
      // 拼接后写入：2 字节/段。
      const stored = await readFile(result.audioPath);
      expect(stored.byteLength).toBe(client.calls.length * 2);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('字符预算超限拒绝；成功计费、失败退回；输出目录越界拒绝', async () => {
    const { root, appDir } = await setup();
    try {
      const budget = {
        appDir,
        now: NOW,
        limits: { asr_minutes: 120, tts_chars: 10, ocr_pages: 200, search_calls: 200, fetch_calls: 200 },
      };
      const okClient = clientStub(async () => ({ status: 200, bytes: new Uint8Array([1]), contentType: 'audio/wav' }));
      // 10 中文 = 20 计费字符 > 10 上限 → 拒绝。
      const over = await catchMdesk(
        synthesizeSpeech({ ...baseOptions(root, appDir, okClient), text: '一二三四五六七八九十', budget }),
      );
      expect(over.code).toBe('MD_DS_TOOLS_BUDGET');

      // 预算内成功 → 计费。
      const ok = await synthesizeSpeech({ ...baseOptions(root, appDir, okClient), text: '你好', budget });
      expect(ok.chars).toBe(4);

      // 失败（客户端抛错）→ 退回，不产生用量。
      const failClient = clientStub(async () => {
        throw new MdeskError('MD_DS_TOOLS_FAILED', 'boom');
      });
      const failed = await catchMdesk(
        synthesizeSpeech({ ...baseOptions(root, appDir, failClient), text: '失败', budget }),
      );
      expect(failed.code).toBe('MD_DS_TOOLS_FAILED');

      // 输出目录在工作区外 → 拒绝。
      const outside = await catchMdesk(
        synthesizeSpeech({
          ...baseOptions(root, appDir, okClient),
          outputDir: join(appDir, 'escape'),
          text: '你好',
        }),
      );
      expect(outside.message).toContain('工作区根内');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('pcm 格式输出 .pcm 扩展；无 key 禁用（客户端不可用）', async () => {
    const { root, appDir } = await setup();
    try {
      const client = clientStub(async () => ({ status: 200, bytes: new Uint8Array([7]), contentType: 'audio/pcm' }));
      const result = await synthesizeSpeech({
        ...baseOptions(root, appDir, client),
        text: '你好',
        format: 'pcm',
        basename: 'vo',
      });
      expect(result.audioPath.endsWith('vo.pcm')).toBe(true);
      expect(result.format).toBe('pcm');

      // 无 key：真实客户端 requestBinary 抛 MD_DS_TOOLS_DISABLED。
      const { DeepseekToolsClient } = await import('../src/client.js');
      const disabledClient = new DeepseekToolsClient({
        config: { enabled: true, baseUrl: 'https://api.deepseek.com', apiKeyEnv: 'MISSING_KEY_ENV', timeoutMs: 1000 },
        env: {},
      });
      const disabled = await catchMdesk(
        synthesizeSpeech({ ...baseOptions(root, appDir, disabledClient), text: '你好' }),
      );
      expect(disabled.code).toBe('MD_DS_TOOLS_DISABLED');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(appDir, { recursive: true, force: true });
    }
  });
});

describe('client.requestBinary（TTS 音频）', () => {
  it('2xx 返回字节与 content-type；401/429/超时映射稳定错误码；二进制失败不解析 JSON', async () => {
    const { DeepseekToolsClient } = await import('../src/client.js');
    const makeClient = (fetchImpl: typeof fetch) =>
      new DeepseekToolsClient({
        config: { enabled: true, baseUrl: 'https://api.deepseek.com', apiKeyEnv: 'DEEPSEEK_API_KEY', timeoutMs: 1000 },
        env: { DEEPSEEK_API_KEY: 'sk-test' } as NodeJS.ProcessEnv,
        fetchImpl,
        sleep: async () => undefined,
        retryDelayMs: 1,
      });

    const ok = await makeClient(async () =>
      new Response(new Uint8Array([9, 8, 7]), { status: 200, headers: { 'content-type': 'audio/wav' } }),
    ).requestBinary({ path: '/v1/tools/tts', body: '{}' });
    expect(ok.status).toBe(200);
    expect(Array.from(ok.bytes)).toEqual([9, 8, 7]);
    expect(ok.contentType).toBe('audio/wav');

    const auth = await makeClient(async () => new Response('', { status: 401 }))
      .requestBinary({ path: '/v1/tools/tts', body: '{}' })
      .catch((caught: unknown) => caught);
    expect(auth).toMatchObject({ code: 'MD_DS_TOOLS_AUTH' });

    let calls = 0;
    const rate = await makeClient(async () => {
      calls += 1;
      return new Response('', { status: 429 });
    })
      .requestBinary({ path: '/v1/tools/tts', body: '{}' })
      .catch((caught: unknown) => caught);
    expect(rate).toMatchObject({ code: 'MD_DS_TOOLS_RATE_LIMIT' });
    expect(calls).toBe(2);

    const timeout = await makeClient(async () => new Response('', { status: 504 }))
      .requestBinary({ path: '/v1/tools/tts', body: '{}' })
      .catch((caught: unknown) => caught);
    expect(timeout).toMatchObject({ code: 'MD_DS_TOOLS_TIMEOUT' });

    const failed = await makeClient(async () => new Response('', { status: 400 }))
      .requestBinary({ path: '/v1/tools/tts', body: '{}' })
      .catch((caught: unknown) => caught);
    expect(failed).toMatchObject({ code: 'MD_DS_TOOLS_FAILED' });
  });
});
