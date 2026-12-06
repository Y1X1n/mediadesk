import type { Logger } from '@mediadesk/core';
import type { AsrBudgetOptions } from './budget.js';

export type AsrProvider =
  | 'cloud-whisper'
  | 'deepseek-asr'
  /** 已取消：本地 faster-whisper（Issue #23 改派 DeepSeek 云端）；保留类型仅为兼容旧数据。 */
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
  /** 时间轴来源：exact（剪映识别字幕等真实时间戳）或 estimated（按字符权重估算）。 */
  timingMode?: 'exact' | 'estimated';
  /** 估算方法标识，便于审计与回归。 */
  timingSource?: string;
  /** 估算置信度；DeepSeek ASR 无时间戳时为 low。 */
  timingConfidence?: 'low' | 'medium' | 'high';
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
