import type { IpcResult } from './core';
import type { PlaybookTargetDto } from './playbook';
import type { PlaybookRefDto } from './playbook_daily';

export type ReviewVerdict = 'pending' | 'changes_requested' | 'approved';

export interface PlaybookReviewNoteDto {
  timecode: string;
  severity: 'blocker' | 'warn' | 'tip';
  category: string;
  issue: string;
  fix: string;
}

export interface PlaybookVideoReviewReportDto {
  verdict: 'approved' | 'changes_requested';
  summary: string;
  hookCheck: string;
  factCheck: string;
  pacingCheck: string;
  items: PlaybookReviewNoteDto[];
}

export interface PlaybookReviewDto {
  id: string;
  scriptId: string;
  scriptCode: string;
  scriptTitle: string;
  productId: string;
  cutVersion: string;
  videoPath: string;
  cutNotes: string;
  verdict: ReviewVerdict;
  report: PlaybookVideoReviewReportDto | null;
  handbackText: string;
  manualNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookReviewListDto {
  items: PlaybookReviewDto[];
  analysisTarget: PlaybookTargetDto | null;
  analysisHint: string;
}

export interface PlaybookPubMetricsDto {
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  hold3sRate?: number | null;
  completionRate?: number | null;
  avgWatchSec?: number | null;
  ctr?: number | null;
}

export interface PlaybookFunnelDiagnosisDto {
  stage: 'mother_ready' | 'hook_fix' | 'proof_fix' | 'interaction_fix' | 'small_sample' | 'tracking' | string;
  label: string;
  reasons: string[];
}

export interface PlaybookRetroReportDto {
  performanceSummary: string;
  problemLocation: string;
  supportingEvidence: string[];
  uncertainties: string[];
  nextTestHypothesis: string;
  actions: Array<{ decision: string; target: string; reason: string }>;
  factFollowUps: string[];
}

export interface PlaybookPubDto {
  id: string;
  scriptId: string;
  scriptCode: string;
  scriptTitle: string;
  variantType: string;
  parentScriptId: string | null;
  productId: string;
  platform: string;
  channelAccountId: string | null;
  platformItemId: string;
  publishedUrl: string;
  publishedAt: string;
  metrics: PlaybookPubMetricsDto;
  diagnosis: PlaybookFunnelDiagnosisDto;
  retro: PlaybookRetroReportDto | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookPubListDto {
  items: PlaybookPubDto[];
  analysisTarget: PlaybookTargetDto | null;
  analysisHint: string;
}

export interface PlaybookReviewApi {
  listReviews(filter?: {
    productId?: string;
    scriptId?: string;
  }): Promise<IpcResult<PlaybookReviewListDto>>;
  createReview(
    scriptId: string,
    input: { cutVersion?: string; videoPath?: string; cutNotes?: string },
  ): Promise<IpcResult<PlaybookReviewDto>>;
  aiRunReview(
    reviewId: string,
    input: { destination: string },
  ): Promise<IpcResult<PlaybookReviewDto>>;
  decideReview(
    reviewId: string,
    input: { verdict: ReviewVerdict; manualNotes?: string },
  ): Promise<IpcResult<PlaybookReviewDto>>;
  listPublications(filter?: { productId?: string }): Promise<IpcResult<PlaybookPubListDto>>;
  bindPublication(
    scriptId: string,
    input: {
      platform: string;
      channelAccountId?: string | null;
      platformItemId?: string;
      publishedUrl?: string;
      publishedAt?: string;
      metrics?: PlaybookPubMetricsDto;
    },
  ): Promise<IpcResult<PlaybookPubDto>>;
  syncChannelMetrics(productId: string): Promise<IpcResult<{ synced: number }>>;
  importMetricsCSV(input: {
    productId?: string;
    csvText: string;
  }): Promise<IpcResult<{ updated: number }>>;
  aiAnalyzePublication(
    pubId: string,
    input: { destination: string; comments?: string },
  ): Promise<IpcResult<PlaybookPubDto>>;
  promoteMother(
    pubId: string,
  ): Promise<IpcResult<{ publication: PlaybookPubDto; reference: PlaybookRefDto }>>;
}
