import type { AsrInfoDto, MediaAssetDto, MediaToolsInfoDto, SubtitleCueDto } from './media';

export type ResolverProviderDto = 'off' | 'tikhub' | 'custom';

export interface ResolverConfigDto {
  provider: ResolverProviderDto;
  baseUrl: string;
  itemEndpointUrl: string;
  creatorEndpointUrl: string;
}

export interface ResolverInfoDto extends ResolverConfigDto {
  tokenConfigured: boolean;
}

export interface McpInfoDto {
  enabled: boolean;
  port: number;
  running: boolean;
  actualPort: number | null;
  tokenConfigured: boolean;
}

export interface PublishVideoInventoryDto {
  projectId: string;
  ready: boolean;
  videos: Array<{ assetId: string; filename: string; durationMs: number | null }>;
}

export interface PublishVideoPrepareDto {
  asset: MediaAssetDto;
  covers: { vertical: MediaAssetDto; horizontal: MediaAssetDto };
  warnings: string[];
}

export interface YoutubeInfoDto {
  configured: boolean;
  maskedKey: string;
}

export interface ConnectionTestDto {
  ok: boolean;
  status?: number;
  message: string;
}

export interface MediaToolsStatusDto {
  tools: MediaToolsInfoDto;
  asr: AsrInfoDto;
}

export interface MediaTranscribeResultDto {
  asset: MediaAssetDto;
  cues: SubtitleCueDto[];
  provider: string;
  timingMode: string;
}
