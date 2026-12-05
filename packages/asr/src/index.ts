export {
  ASR_AUTH_FAILED,
  ASR_BUDGET,
  ASR_CONFIG,
  ASR_CONSENT_REQUIRED,
  ASR_FALLBACK_LOCAL,
  ASR_FFMPEG,
  ASR_INPUT,
  ASR_OUTPUT_INVALID,
  ASR_PROVIDER_UNAVAILABLE,
  ASR_RATE_LIMITED,
  ASR_REQUEST_FAILED,
  ASR_SHEET_NOT_FOUND,
  ASR_TIMEOUT,
  asrError,
  type AsrErrorCode,
} from './errors.js';
export {
  asrBudgetLedgerPath,
  assertAsrBudgetAvailable,
  commitAsrReservation,
  estimatedAsrMinutes,
  recordAsrUsage,
  reserveAsrBudget,
  rollbackAsrReservation,
  type AsrBudgetLedger,
  type AsrBudgetOptions,
  type AsrBudgetReservation,
  type AsrBudgetUsageEntry,
  type AsrBudgetUsageInput,
} from './budget.js';
export {
  DEFAULT_OVERLAP_MS,
  DEFAULT_SEGMENT_MS,
  FfmpegAudioPreparer,
  buildExtractArgs,
  buildProbeArgs,
  buildSegmentArgs,
  defaultCommandRunner,
  ffmpegPathFromEnv,
  ffprobePathFromEnv,
  planAudioSegments,
  probeDurationMs,
  type AudioSegmentPlan,
  type CommandResult,
  type CommandRunOptions,
  type CommandRunner,
  type FfmpegAudioPreparerOptions,
} from './audio.js';
export { mergeSegments, type SegmentChunk } from './merge.js';
export { parseVerboseJson, type VerboseJson, type VerboseSegment } from './verbose.js';
export { CloudWhisperAdapter, cloudWhisperEndpoint } from './cloud-whisper.js';
export { findSheetForAsr, type SheetReference } from './sheet.js';
export {
  loadWorkspaceProviders,
  runSheetAsr,
  type AsrCloudOverride,
  type RunSheetAsrOptions,
  type RunSheetAsrResult,
} from './sheet-asr.js';
export type {
  AsrAdapter,
  AsrInput,
  AsrProvider,
  AsrSegment,
  AsrTranscription,
  AudioPart,
  AudioPreparer,
  CloudWhisperOptions,
  FetchLike,
  PrepareAudioOptions,
  PreparedAudio,
} from './types.js';
