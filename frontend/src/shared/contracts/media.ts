export type MediaKindDto = 'video' | 'audio' | 'image' | 'cover' | 'subtitle';

export interface SubtitleCueDto {
  startMs: number;
  endMs: number;
  text: string;
}

export interface MediaAssetDto {
  id: string;
  projectId: string;
  kind: MediaKindDto;
  filename: string;
  relPath: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  asr: SubtitleCueDto[] | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface ImportMediaDto {
  assets: MediaAssetDto[];
  warnings: string[];
}

export interface AsrInfoDto {
  mode: 'deepseek' | 'whisper';
  baseUrl: string;
  model: string;
  keyConfigured: boolean;
}

export interface MediaToolsInfoDto {
  ffmpegPath: string | null;
  ffprobePath: string | null;
  ytdlpPath: string | null;
  detectedYtdlpPath: string | null;
  configuredYtdlpPath: string | null;
}

export interface GenerateCoverRequestDto {
  projectId: string;
  prompt: string;
  aspectRatio: string;
  kind: 'cover' | 'image';
}

export interface GenerateCoverResultDto {
  asset: MediaAssetDto;
  prompt: string;
}

export interface EditPlanClipDto {
  order: number;
  assetId: string;
  startMs: number;
  endMs: number;
  text: string;
  reason: string;
}

export interface EditPlanDto {
  synopsis: string;
  totalEstimatedMs: number;
  clips: EditPlanClipDto[];
}
