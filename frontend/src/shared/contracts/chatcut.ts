// ---------- ChatCut transcript-driven editing (Phase 1) ----------

export interface EditRangeDto {
  startMs: number;
  endMs: number;
}

export interface TimelineClipDto {
  id: string;
  assetId: string;
  inMs: number;
  outMs: number;
  order: number;
}

export interface TimelineTrackDto {
  id: string;
  kind: string;
  name: string;
  muted?: boolean;
  clips: TimelineClipDto[];
}

export interface SubtitleStyleDto {
  preset: string;
  fontFamily: string;
  fontSize: number;
  primaryColor: string;
  outlineColor: string;
  backColor: string;
  outlineWidth: number;
  shadow: number;
  bold: boolean;
  position: string;
  marginV: number;
}

export interface TranscriptCueDto {
  id: string;
  assetId: string;
  startMs: number;
  endMs: number;
  text: string;
  enabled: boolean;
  origin?: string;
  originalText?: string;
  style?: SubtitleStyleDto | null;
}

export interface EditRemovalDto extends EditRangeDto {
  reason: string;
}

export interface CleanOptionsDto {
  removeFillers: boolean;
  fillerWords: string[];
  fillerPaddingMs: number;
  removeSilence: boolean;
  silenceThresholdDb: number;
  silenceMinDurationMs: number;
  silencePaddingMs: number;
  cutPaddingMs: number;
  joinGapMs: number;
  minClipMs: number;
}

export interface RenderSettingsDto {
  width: number;
  height: number;
  fps: number;
  crf: number;
  preset: string;
  burnSubtitles: boolean;
}

export interface TimelineStatsDto {
  sourceDurationMs: number;
  outputDurationMs: number;
  removedMs: number;
  removedCueMs: number;
  removedFillerMs: number;
  removedSilenceMs: number;
  removedManualMs: number;
  cutCount: number;
  cueCount: number;
  enabledCueCount: number;
  fillerCount: number;
  silenceCount: number;
  lastCleanedAt?: string;
  lastRenderedAt?: string;
}

export interface EditTimelineDto {
  projectId: string;
  revision: number;
  primaryAssetId: string;
  sourceDurationMs: number;
  tracks: TimelineTrackDto[];
  cues: TranscriptCueDto[];
  removed: EditRemovalDto[];
  silences: EditRangeDto[];
  cleanOptions: CleanOptionsDto;
  subtitleStyle: SubtitleStyleDto;
  render: RenderSettingsDto;
  stats: TimelineStatsDto;
  updatedAt: string;
}

export interface OutputCueDto {
  startMs: number;
  endMs: number;
  text: string;
  style?: SubtitleStyleDto | null;
}

export interface TimelineViewDto {
  timeline: EditTimelineDto;
  cutList: EditRangeDto[];
  outputCues: OutputCueDto[];
}

export interface TimelineDeliveryDto {
  id: string;
  projectId: string;
  kind: 'mp4' | 'srt';
  fileName: string;
  createdAt: string;
  revision: number;
  durationMs: number;
  sizeBytes: number;
  burned: boolean;
  current: boolean;
  available: boolean;
}

export interface RenderOptionsDto {
  expectedRevision?: number;
  width?: number;
  height?: number;
  fps?: number;
  crf?: number;
  preset?: string;
  burnSubtitles?: boolean;
  outputName?: string;
}

export type RenderJobStatus =
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface RenderJobDto {
  id: string;
  projectId: string;
  status: RenderJobStatus;
  progress: number;
  outTimeMs: number;
  expectedDurationMs: number;
  fileName?: string;
  relPath?: string;
  absPath?: string;
  sizeBytes?: number;
  durationMs?: number;
  error?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface SubtitlePresetDto {
  id: string;
  label: string;
  style: SubtitleStyleDto;
}

export interface TimelinePresetsDto {
  subtitlePresets: SubtitlePresetDto[];
  defaultStyle: SubtitleStyleDto;
  defaultClean: CleanOptionsDto;
  defaultRender: RenderSettingsDto;
  defaultFillerWords: string[];
}

export interface TimelineCleanInputDto extends Partial<CleanOptionsDto> {
  projectId: string;
  cues?: TranscriptCueDto[];
}
