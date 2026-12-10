import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { MediaDeskError } from '../infra/errors.js';
import { parseSrt } from '../media/subtitle.js';
import type { AsrService } from '../media/asr.js';

const execFileAsync = promisify(execFile);

export interface ExtractedTranscript {
  text: string;
  source: 'official_subtitle' | 'asr';
  detail: string;
}

/**
 * 逐字稿链路：优先 yt-dlp 官方/自动字幕；无字幕再抽音频送 ASR。
 * 全程 execFile 直接调用本机二进制，不经过 shell；所有失败诚实返回。
 */
export class TranscriptService {
  constructor(
    private readonly asr: AsrService,
    private readonly getYtdlpPath: () => string | null,
  ) {}

  available(): boolean {
    return this.getYtdlpPath() !== null;
  }

  async extract(url: string): Promise<ExtractedTranscript> {
    const ytdlp = this.getYtdlpPath();
    if (ytdlp === null) {
      throw new MediaDeskError(
        'ERR_UNSUPPORTED',
        '未检测到 yt-dlp，无法提取逐字稿；可到「剪辑与素材」导入本地音视频做 ASR。',
      );
    }
    const tempDir = await mkdtemp(join(tmpdir(), 'mediadesk-transcript-'));
    try {
      const subtitles = await this.trySubtitles(ytdlp, url, tempDir);
      if (subtitles !== null) {
        return subtitles;
      }
      return await this.downloadAndTranscribe(ytdlp, url, tempDir);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  private async trySubtitles(
    ytdlp: string,
    url: string,
    tempDir: string,
  ): Promise<ExtractedTranscript | null> {
    try {
      await execFileAsync(
        ytdlp,
        [
          '--skip-download',
          '--write-subs',
          '--write-auto-subs',
          '--sub-langs',
          'zh-Hans,zh-CN,zh,en',
          '--sub-format',
          'srt',
          '--convert-subs',
          'srt',
          '--no-warnings',
          '--no-playlist',
          '-o',
          join(tempDir, '%(id)s.%(ext)s'),
          url,
        ],
        { timeout: 60_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      );
    } catch {
      return null;
    }
    const files = await readdir(tempDir);
    const srt = files.find((file) => file.endsWith('.srt'));
    if (srt === undefined) {
      return null;
    }
    const cues = parseSrt(await readFile(join(tempDir, srt), 'utf8'));
    const text = cues
      .map((cue) => cue.text.trim())
      .filter((line) => line.length > 0)
      .join('\n');
    if (text.trim().length < 40) {
      return null;
    }
    return { text, source: 'official_subtitle', detail: `yt-dlp 字幕：${basename(srt)}` };
  }

  private async downloadAndTranscribe(
    ytdlp: string,
    url: string,
    tempDir: string,
  ): Promise<ExtractedTranscript> {
    await execFileAsync(
      ytdlp,
      [
        '--no-playlist',
        '--no-warnings',
        '-f',
        'bestaudio/best',
        '-o',
        join(tempDir, 'audio.%(ext)s'),
        url,
      ],
      { timeout: 180_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    );
    const files = await readdir(tempDir);
    const audio = files.find(
      (file) =>
        !file.endsWith('.srt') &&
        !file.endsWith('.vtt') &&
        !file.endsWith('.json') &&
        !file.endsWith('.part'),
    );
    if (audio === undefined) {
      throw new MediaDeskError('ERR_IO', 'yt-dlp 未下载到可转写的音频文件。');
    }
    const result = await this.asr.transcribeFile(join(tempDir, audio), audio, null);
    const text = result.cues
      .map((cue) => cue.text.trim())
      .filter((line) => line.length > 0)
      .join('\n');
    if (text.trim().length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', 'ASR 返回空逐字稿。');
    }
    return {
      text,
      source: 'asr',
      detail: `ASR（${result.provider}/${result.timingMode}）`,
    };
  }
}
