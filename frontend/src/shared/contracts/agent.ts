import type { IpcResult } from './core';

export interface CitationSnapshotDto {
  kind: 'fact' | 'corpus' | 'breakdown' | 'asset' | 'mother';
  id: string;
  title: string;
  content: string;
  meta?: Record<string, unknown>;
  capturedAt?: string;
}

export interface AgentRunDto {
  id: string;
  kind: string;
  productId: string | null;
  status: 'running' | 'done' | 'failed' | string;
  summary: string;
  steps: Array<{ name: string; status: string; detail: string; durationMs: number }>;
  result: Record<string, unknown>;
  errorText: string;
  durationMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentInboxDto {
  toApproveRefs: unknown[];
  topCandidates: unknown[];
  crossMigrations: unknown[];
  pendingIdeas: unknown[];
  draftScripts: unknown[];
  toFinalizeScripts: unknown[];
  toSignOffReviews: unknown[];
  toScaleMothers: unknown[];
  pendingRefCount: number;
  runs: AgentRunDto[];
  hotDirs: Record<string, unknown>;
  analysisTarget: { name: string; host: string; model: string; proof: string } | null;
  analysisHint: string;
}

export interface CitationSearchDto {
  items: Array<{
    kind: 'fact' | 'corpus' | 'breakdown' | 'asset' | 'mother';
    id: string;
    title: string;
    content: string;
    meta?: Record<string, unknown>;
  }>;
  groups: Record<string, Array<Record<string, unknown>>>;
  totals: Record<string, number>;
}

export interface WatcherStatusDto {
  status: {
    running: boolean;
    root: string;
    radarDir: string;
    cutsDir: string;
    pending: number;
    processed: number;
    failed: number;
    lastScanAt: string;
    lastEventAt: string;
    lastError: string;
    radarFiles: number;
    cutReviewFiles: number;
  };
  dirs: Record<string, unknown>;
}

export interface DropzoneEventDto {
  action: string;
  file?: string;
  deduped?: boolean;
  dispatched?: boolean;
  asset?: unknown;
  reference?: unknown;
  reviewId?: string;
  scriptId?: string;
  scriptCode?: string;
}

export interface AgentApi {
  inbox(filter?: { productId?: string }): Promise<IpcResult<AgentInboxDto>>;
  runs(): Promise<IpcResult<AgentRunDto[]>>;
  extractFacts(input: {
    destination: string;
    rawText?: string;
    imagePath?: string;
    productId?: string;
    name?: string;
    platform?: string;
  }): Promise<IpcResult<{ detail: unknown; unknownGaps: string[]; run: AgentRunDto }>>;
  runSourcing(
    productId: string,
    input: { destination: string; maxBreakdown?: number },
  ): Promise<IpcResult<{ run: AgentRunDto; screened: number; brokenDown: number }>>;
  runAutoScript(
    productId: string,
    input: {
      destination: string;
      ideaId?: string | null;
      referenceId?: string | null;
      language?: 'zh' | 'en' | 'es';
      note?: string;
      structureType?: string;
      hookCategory?: string;
      citations?: Array<{ kind: string; id: string; title?: string; content?: string }>;
    },
  ): Promise<IpcResult<{ script: unknown; repairRounds: number; run: AgentRunDto; citations: CitationSnapshotDto[] }>>;
  runCrossMigrate(
    referenceId: string,
    input: { destination: string; productId?: string },
  ): Promise<IpcResult<{
    run: AgentRunDto;
    reference: unknown;
    breakdown: unknown;
    corpusCreated: number;
    corpusItems: unknown[];
    script: unknown;
    repairRounds: number;
    exportPath: string;
  }>>;
  onRun(callback: (event: AgentRunDto) => void): () => void;
}

export interface CitationApi {
  search(input: { productId?: string; query?: string }): Promise<IpcResult<CitationSearchDto>>;
}

export interface ExtensionApi {
  ingestNetworkPayload(payload: Record<string, unknown>): Promise<IpcResult<Record<string, unknown>>>;
}

export interface WatcherApi {
  status(): Promise<IpcResult<WatcherStatusDto>>;
  scanNow(): Promise<IpcResult<{ results: unknown[]; status: WatcherStatusDto['status'] }>>;
  onDropzoneEvent(callback: (event: DropzoneEventDto) => void): () => void;
}
