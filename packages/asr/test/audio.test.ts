import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { MdeskError } from '@mediadesk/core';
import {
  ASR_FFMPEG,
  ASR_INPUT,
  FfmpegAudioPreparer,
  buildExtractArgs,
  defaultCommandRunner,
  buildProbeArgs,
  buildSegmentArgs,
  planAudioSegments,
  probeDurationMs,
  type CommandRunner,
} from '../src/index.js';

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError，但未抛出');
}

async function tempFile(name = 'input.mp4', content = 'video'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mdesk-asr-audio-'));
  const path = join(dir, name);
  await writeFile(path, content);
  return path;
}

describe('FFmpeg 抽音参数与分段计划', () => {
  it('抽取参数固定为 16kHz 单声道 FLAC', () => {
    expect(buildExtractArgs('input.mp4', 'out.flac')).toEqual([
      '-y',
      '-i',
      'input.mp4',
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'flac',
      'out.flac',
    ]);
    expect(buildSegmentArgs('in.flac', 'part.flac', 599_800, 600_200)).toEqual([
      '-y',
      '-ss',
      '599.800',
      '-t',
      '600.200',
      '-i',
      'in.flac',
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'flac',
      'part.flac',
    ]);
    expect(buildProbeArgs('in.flac')).toContain('format=duration');
  });

  it('10 分钟分段 + 200ms 重叠，末段截断', () => {
    expect(planAudioSegments(1_500_000)).toEqual([
      { offsetMs: 0, durationMs: 600_000 },
      { offsetMs: 599_800, durationMs: 600_200 },
      { offsetMs: 1_199_800, durationMs: 300_200 },
    ]);
    expect(planAudioSegments(600_000)).toEqual([{ offsetMs: 0, durationMs: 600_000 }]);
    expect(() => planAudioSegments(0)).toThrow(MdeskError);
    expect(() => planAudioSegments(1000, 1000, 1000)).toThrow(MdeskError);
  });
});

describe('FfmpegAudioPreparer', () => {
  it('超过 maxBytes 自动切分段，并保留偏移/字节/哈希', async () => {
    const input = await tempFile();
    const calls: string[][] = [];
    const runner: CommandRunner = async (command, args) => {
      calls.push([command, ...args]);
      if (command === 'fake-ffprobe') {
        return { stdout: '1500\n', stderr: '' };
      }
      const output = args.at(-1) as string;
      await writeFile(output, Buffer.alloc(output.endsWith('audio.flac') ? 20 : 5));
      return { stdout: '', stderr: '' };
    };
    const preparer = new FfmpegAudioPreparer({
      commandRunner: runner,
      ffmpegPath: 'fake-ffmpeg',
      ffprobePath: 'fake-ffprobe',
    });
    try {
      const prepared = await preparer.prepare(input, { maxBytes: 10 });
      expect(prepared.durationMs).toBe(1_500_000);
      expect(prepared.parts).toHaveLength(3);
      expect(prepared.parts.map((part) => part.offsetMs)).toEqual([0, 599_800, 1_199_800]);
      expect(prepared.parts[0]?.bytes).toBe(5);
      expect(prepared.parts[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(prepared.checksum).toMatch(/^[a-f0-9]{64}$/);
      expect(calls.filter((call) => call[0] === 'fake-ffmpeg')).toHaveLength(4);
      const workDir = dirname(prepared.parts[0]!.filePath);
      expect(existsSync(workDir)).toBe(true);
      await prepared.cleanup();
      expect(existsSync(workDir)).toBe(false);
    } finally {
      await rm(input, { force: true });
      await rm(dirname(input), { recursive: true, force: true });
    }
  });

  it('未超过 maxBytes 只产出一个全量 FLAC', async () => {
    const input = await tempFile();
    const runner: CommandRunner = async (command, args) => {
      if (command === 'fake-ffprobe') {
        return { stdout: '60\n', stderr: '' };
      }
      await writeFile(args.at(-1) as string, Buffer.alloc(5));
      return { stdout: '', stderr: '' };
    };
    const preparer = new FfmpegAudioPreparer({
      commandRunner: runner,
      ffmpegPath: 'fake-ffmpeg',
      ffprobePath: 'fake-ffprobe',
    });
    try {
      const prepared = await preparer.prepare(input, { maxBytes: 100 });
      expect(prepared.parts).toHaveLength(1);
      expect(prepared.parts[0]?.offsetMs).toBe(0);
      expect(prepared.parts[0]?.durationMs).toBe(60_000);
      await prepared.cleanup();
    } finally {
      await rm(dirname(input), { recursive: true, force: true });
    }
  });

  it('原始文件不存在 → MD_ASR_INPUT', async () => {
    const preparer = new FfmpegAudioPreparer({ commandRunner: async () => ({ stdout: '', stderr: '' }) });
    const error = await catchMdesk(preparer.prepare(join(tmpdir(), 'mdesk-no-such-file.mp4'), { maxBytes: 10 }));
    expect(error.code).toBe(ASR_INPUT);
    expect(error.exitCode).toBe(1);
  });

  it('ffprobe 输出非法 → MD_ASR_FFMPEG', async () => {
    const runner: CommandRunner = async () => ({ stdout: 'not-a-number\n', stderr: '' });
    const error = await catchMdesk(probeDurationMs('in.flac', runner, 'fake-ffprobe'));
    expect(error.code).toBe(ASR_FFMPEG);
    expect(error.exitCode).toBe(6);
  });

  it('目录输入 → MD_ASR_INPUT', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-asr-dir-'));
    try {
      const preparer = new FfmpegAudioPreparer({ commandRunner: async () => ({ stdout: '', stderr: '' }) });
      const error = await catchMdesk(preparer.prepare(dir, { maxBytes: 10 }));
      expect(error.code).toBe(ASR_INPUT);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('defaultCommandRunner', () => {
  it('捕获 stdout；非零/超时/已取消都收敛为 MD_ASR_FFMPEG', async () => {
    const ok = await defaultCommandRunner(process.execPath, ['-e', 'process.stdout.write("ok")']);
    expect(ok.stdout).toBe('ok');

    const failed = await catchMdesk(
      defaultCommandRunner(process.execPath, ['-e', 'process.exit(2)']),
    );
    expect(failed.code).toBe(ASR_FFMPEG);

    const timedOut = await catchMdesk(
      defaultCommandRunner(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], {
        timeoutMs: 10,
      }),
    );
    expect(timedOut.code).toBe(ASR_FFMPEG);

    const controller = new AbortController();
    controller.abort();
    const aborted = await catchMdesk(
      defaultCommandRunner(process.execPath, ['-e', ''], { signal: controller.signal }),
    );
    expect(aborted.code).toBe(ASR_FFMPEG);

    const missing = await catchMdesk(defaultCommandRunner('mdesk-no-such-command-xyz', []));
    expect(missing.code).toBe(ASR_FFMPEG);
  });
});
