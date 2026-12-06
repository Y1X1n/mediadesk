import type { Logger } from '@mediadesk/core';
import type { AsrBudgetOptions } from './budget.js';

/**
 * ASR 通道：
 * - cloud-whisper：OpenAI 兼容 Whisper（精确时间戳）
 * - deepseek-asr：DeepSeek 云端 ASR（无时间戳，估算时间轴）
 * - local-faster-whisper：已取消（Issue #23 改派 DeepSeek 云端；PR #79 关闭），
 *   仅保留类型用于读取旧 asr.json；不得再注册适配器。
 * - local-whisper-cpp：预留接口位，未实现。
 */
export type AsrProvider =
  | 'cloud-whisper'
  | 'deepseek-asr'
  | 'local-faster-whisper'
  | 'local-whisper-cpp';

export interface AsrSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface AsrTranscription {
  provider: string;
  model: string;
  language: string;
  durationMs: number;
  segments: AsrSegment[];
  costEstimateCny?: number;
  /** 抽取后音频的 SHA-256；只用于审计/取证，不包含音频内容。 */
  checksum?: string;
}

export interface AsrInput {
  audioPath: string;
  language?: string;
  model?: string;
  signal?: AbortSignal;
}

export interface AsrAdapter {
  id: AsrProvider;
  transcribe(input: AsrInput): Promise<AsrTranscription>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AudioPart {
  filePath: string;
  offsetMs: number;
  durationMs: number;
  bytes: number;
  sha256: string;
}

export interface PrepareAudioOptions {
  maxBytes: number;
  forceSplit?: boolean;
  signal?: AbortSignal;
}

export interface PreparedAudio {
  parts: AudioPart[];
  durationMs: number;
  totalBytes: number;
  /** 完整抽取音频的 SHA-256。 */
  checksum: string;
  cleanup: () => Promise<void>;
}

export interface AudioPreparer {
  prepare(inputPath: string, options: PrepareAudioOptions): Promise<PreparedAudio>;
}

export interface CloudWhisperOptions {
  /** 云上传前必须显式为 true；缺失时在抽取/请求前拒绝。 */
  consent: boolean;
  baseUrl: string;
  apiKey: string;
  model?: string;
  language?: string;
  /** handbook 专名提示，最多 200 字。 */
  prompt?: string;
  timeoutMs?: number;
  maxUploadMb?: number;
  fetchImpl?: FetchLike;
  audioPreparer?: AudioPreparer;
  logger?: Logger;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  budget?: AsrBudgetOptions;
  /** 每音频分钟估算成本（人民币）；不配置则不写入 cost_estimate_cny。 */
  costPerMinuteCny?: number;
  ffmpegPath?: string;
  ffprobePath?: string;
}
