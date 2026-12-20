import type { EditPlanDto, IpcResult, MediaAssetDto, SubtitleCueDto } from '../../shared/types';

export type MediaTab = 'subtitle' | 'cover' | 'edit' | 'chatcut';

export interface CueDraft {
  startText: string;
  endText: string;
  text: string;
}

export interface PlanClipDraft {
  order: number;
  assetId: string;
  startMs: number;
  endMs: number;
  text: string;
  reason: string;
  included: boolean;
}

// Go's bridge passes through the actual RPC arguments. These handlers take
// an object, unlike the legacy flat preload signatures in shared/types.
export interface OriginalSrt {
  assetId: string;
  projectId: string;
  fileName: string;
  relPath: string;
  content: string;
}
export interface SubtitleTarget {
  assetId: string;
  projectId: string;
  expectedVersion?: string;
}
interface MediaRPC {
  abortTranscribe(input: {
    assetId: string;
    requestId: string;
  }): Promise<IpcResult<{ aborted: boolean }>>;
  saveSubtitles(
    input: SubtitleTarget & {
      cues: SubtitleCueDto[];
    },
  ): Promise<IpcResult<MediaAssetDto>>;
  setCover(input: { assetId: string }): Promise<IpcResult<MediaAssetDto>>;
  exportSrt(input: SubtitleTarget): Promise<IpcResult<OriginalSrt>>;
  readPlan(id: string): Promise<IpcResult<{ plan: EditPlanDto } | EditPlanDto | null>>;
}
export const mediaRPC = () => window.mediadesk.media as unknown as MediaRPC;
