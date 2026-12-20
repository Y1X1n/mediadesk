import type { IpcResult, ProjectDto } from './core';
import type { PlaybookTargetDto } from './playbook';
import type { CitationSnapshotDto } from './agent';

export type RefTier = 'own_mother' | 'competitor' | 'cross_category';
export type ShellStatus = 'pending' | 'shootable' | 'adapt_hook' | 'blocked';
export type ShotStage = 'hook' | 'problem' | 'demo' | 'proof' | 'scene' | 'cta';
export type ScriptStatus = 'draft' | 'ready' | 'in_review' | 'approved' | 'published';
export type ScriptSaveState = 'draft' | 'saved' | 'archived_fail';

export interface PlaybookRefMetricsDto {
  impressions?: number | null;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  hold3sRate?: number | null;
  completionRate?: number | null;
}

export interface PlaybookHookSixDto {
  forWho: string;
  firstFrame: string;
  whyStay: string;
  curiosity: string;
  payoff: string;
  valueLink: string;
}

export interface PlaybookProgressionStepDto {
  stage: string;
  timeHint: string;
  visualMove: string;
  copyMove: string;
  proofMove: string;
}

export interface PlaybookHookAnatomyDto {
  hookCategory: string;
  firstFrameVisual: string;
  openingCopy: string;
  overlayText: string;
  stopScrollWhy: string;
  payoffTimeSec: number;
}

export interface PlaybookStructureBeatDto {
  stage: string;
  timeHint: string;
  shotCount: number;
  visualMove: string;
  copyFunction: string;
}

export interface PlaybookStructureBeatsDto {
  structureType: string;
  totalSec: number;
  avgShotSec: number;
  beats: PlaybookStructureBeatDto[];
}

export interface PlaybookProofEngineDto {
  proofType: string;
  keyProofAction: string;
  reproducibility: 'desktop_easy' | 'needs_props' | 'unshootable' | string;
}

export interface PlaybookCopyRetentionDto {
  toneFeatures: string[];
  retentionHooks: string[];
  commentPainPoints: string[];
}

export interface PlaybookSegmentMappingDto {
  origMove: string;
  ourVisual: string;
  ourFactKeys: string[];
  ourCopyIntent: string;
}

export interface PlaybookSuggestedCorpusDto {
  category: string;
  title: string;
  content: string;
  tags: string[];
}

export interface PlaybookReferenceBreakdownDto {
  summary: string;
  angle: string;
  format: string;
  shellStatus: ShellStatus;
  shellReason: string;
  hookSix: PlaybookHookSixDto;
  progression: PlaybookProgressionStepDto[];
  commentPainPoints: string[];
  migration: {
    borrowLayer: string;
    adaptationNotes: string;
    factWarnings: string[];
    segmentMapping?: PlaybookSegmentMappingDto[];
    factRedlines?: string[];
  };
  hookAnatomy?: PlaybookHookAnatomyDto;
  structureBeats?: PlaybookStructureBeatsDto;
  proofEngine?: PlaybookProofEngineDto;
  copyAndRetention?: PlaybookCopyRetentionDto;
  suggestedCorpus?: PlaybookSuggestedCorpusDto[];
}

export interface PlaybookRefDto {
  id: string;
  productId: string | null;
  tier: RefTier;
  platform: string;
  title: string;
  author: string;
  url: string;
  localMediaPath: string;
  coverUrl: string;
  transcript: string;
  commentsText: string;
  metrics: PlaybookRefMetricsDto;
  shellStatus: ShellStatus;
  shellReason: string;
  matchScore: number;
  breakdown: PlaybookReferenceBreakdownDto | null;
  linkedIdeaId: string | null;
  externalId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookRefListDto {
  items: PlaybookRefDto[];
  counts: Record<string, number>;
  analysisTarget: PlaybookTargetDto | null;
  analysisHint: string;
}

export interface PlaybookShotDto {
  index: number;
  stage: ShotStage;
  durationSec: number;
  visual: string;
  spoken: string;
  spokenZh?: string;
  subtitle: string;
  audio: string;
  proofNote: string;
  actionSec: number;
  factKeys: string[];
}

export interface PlaybookShotScriptDataDto {
  title: string;
  language: 'zh' | 'en' | 'es';
  targetPace: number;
  variantType: string;
  audience: string;
  motive: string;
  sellingPoint: string;
  testVariable: string;
  cta: string;
  complianceNote: string;
  shots: PlaybookShotDto[];
}

export interface PlaybookShotBudgetRowDto {
  index: number;
  stage: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  spokenUnits: number;
  unitLabel: string;
  estimatedSpokenSec: number;
  actionSec: number;
  remainingVisualSec: number;
  remainingTask: string;
  warnings: string[];
}

export interface PlaybookScriptAuditDto {
  passed: boolean;
  language: string;
  targetPace: number;
  totalDurationSec: number;
  totalSpokenSec: number;
  totalRemainingSec: number;
  rows: PlaybookShotBudgetRowDto[];
  issues: string[];
  blockers?: Array<{ code: string; shotIndex?: number; message: string }>;
  info?: string[];
}

export interface PlaybookScriptDto {
  id: string;
  productId: string;
  ideaId: string | null;
  referenceId: string | null;
  parentScriptId: string | null;
  projectId: string | null;
  code: string;
  variantType: string;
  title: string;
  language: 'zh' | 'en' | 'es';
  targetPace: number;
  script: PlaybookShotScriptDataDto;
  status: ScriptStatus;
  saveState: ScriptSaveState | string;
  citations: CitationSnapshotDto[];
  factRevAtWrite: number;
  currentFactRev: number;
  factsOutdated: boolean;
  audit: PlaybookScriptAuditDto;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookScriptListDto {
  items: PlaybookScriptDto[];
  analysisTarget: PlaybookTargetDto | null;
  analysisHint: string;
}

export interface PlaybookDailyApi {
  listReferences(filter?: {
    productId?: string;
    tier?: string;
    shellStatus?: string;
  }): Promise<IpcResult<PlaybookRefListDto>>;
  addReference(input: {
    productId?: string | null;
    tier: RefTier;
    platform?: string;
    title?: string;
    author?: string;
    url?: string;
    localMediaPath?: string;
    transcript?: string;
    commentsText?: string;
    metrics?: PlaybookRefMetricsDto;
  }): Promise<IpcResult<PlaybookRefDto>>;
  deleteReference(id: string): Promise<IpcResult<{ deletedId: string }>>;
  importReferencesCSV(input: {
    productId?: string | null;
    tier: RefTier;
    platform?: string;
    csvText: string;
  }): Promise<IpcResult<{ imported: number }>>;
  aiScreenReferences(
    productId: string,
    input: { destination: string; tier?: string },
  ): Promise<IpcResult<{ updated: number }>>;
  aiBreakdownReference(
    refId: string,
    input: { destination: string; productId?: string },
  ): Promise<IpcResult<PlaybookRefDto>>;
  listScripts(filter?: { productId?: string }): Promise<IpcResult<PlaybookScriptListDto>>;
  getScript(id: string): Promise<IpcResult<PlaybookScriptDto>>;
  saveScript(
    productId: string,
    input: {
      id?: string;
      ideaId?: string | null;
      referenceId?: string | null;
      parentScriptId?: string | null;
      status?: ScriptStatus;
      refreshFactRev?: boolean;
      citations?: Array<{ kind: string; id: string; title?: string; content?: string }>;
      script: PlaybookShotScriptDataDto;
    },
  ): Promise<IpcResult<PlaybookScriptDto>>;
  deleteScript(id: string): Promise<IpcResult<{ deletedId: string; softDeleted?: boolean; trashKind?: string }>>;
  saveFinalScript(id: string): Promise<IpcResult<{ script: PlaybookScriptDto; exportPath: string }>>;
  clearDraftScripts(input?: { productId?: string }): Promise<IpcResult<{ cleared: number }>>;
  archiveFailedScript(
    id: string,
    input?: { lesson?: string; reason?: string },
  ): Promise<IpcResult<{ script: PlaybookScriptDto; antiPattern: unknown; corpusCreated: boolean }>>;
  aiGenerateScript(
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
  ): Promise<IpcResult<PlaybookScriptDto>>;
  aiForkHookVariants(
    scriptId: string,
    input: { destination: string; count?: number; hookCategory?: string },
  ): Promise<IpcResult<{ created: PlaybookScriptDto[] }>>;
  syncScriptToProject(
    scriptId: string,
  ): Promise<IpcResult<{ project: ProjectDto; script: PlaybookScriptDto }>>;
}
