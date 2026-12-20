import type { IpcResult } from './core';

export interface PlaybookStructureSkeletonDto {
  type: string;
  name: string;
  summary: string;
  beats: string[];
}

export interface PlaybookHookFormulaDto {
  category: string;
  name: string;
  formula: string;
}

export interface PlaybookPeerWeightsDto {
  hook: number;
  structure: number;
  copy: number;
  shootable: number;
}

export interface PlaybookMotherThresholdsDto {
  medianMultiple: number;
  topPercent: number;
  windowDays: number;
}

export interface PlaybookRulesDto {
  version: number;
  structures: PlaybookStructureSkeletonDto[];
  hookTemplates: PlaybookHookFormulaDto[];
  allowedFormats: string[];
  blockedFormats: string[];
  hypeWords: string[];
  complianceEnabled: boolean;
  allowGreetings: boolean;
  unlimitedLength: boolean;
  peerWeights: PlaybookPeerWeightsDto;
  motherThresholds: PlaybookMotherThresholdsDto;
  antiPatterns?: string[];
  notes?: string;
}

export interface PlaybookRulesEnvelopeDto {
  productId: string;
  rules: PlaybookRulesDto;
  defaultRules: PlaybookRulesDto;
  allowGreetings: boolean;
  unlimitedLength: boolean;
  policyNote: string;
}

export interface AccountCtosDto {
  presenceMode: {
    form: string;
    faceOnCamera: boolean;
    depersonifyLevel: string;
    replicabilityScore: number;
    note: string;
  };
  topicAngles: Array<{ name: string; share: number; note?: string }>;
  structureDist: Array<{ name: string; share: number; note?: string }>;
  shellDist: Array<{ name: string; share: number; note?: string }>;
  hitPattern: {
    windowDays: number;
    publishedCount: number;
    hitCount: number;
    hitRate: number;
    isRacing: boolean;
    raceNote: string;
  };
  visualAndCopyBank: { visualHooks: string[]; openingPatterns: string[] };
  commentPainGaps: string[];
  grade: 'A' | 'B' | 'C' | string;
  summary: string;
  eliminationRisks: string[];
}

export interface BenchmarkAccountDto {
  id: string;
  productId: string;
  platform: string;
  poolGroup: 'core_peer' | 'adjacent' | 'dark_horse' | string;
  handle: string;
  displayName: string;
  profileUrl: string;
  followerCount: number;
  grade: 'A' | 'B' | 'C' | 'pending' | string;
  ct: Partial<AccountCtosDto> | Record<string, unknown>;
  recentWorks: unknown[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface BenchmarkAccountListDto {
  items: BenchmarkAccountDto[];
  counts: Record<string, number>;
  poolPlan: Record<string, number>;
  eliminationRules: string[];
}

export interface AccountApi {
  list(filter?: { productId?: string; poolGroup?: string }): Promise<IpcResult<BenchmarkAccountListDto>>;
  save(
    productId: string,
    input: {
      id?: string;
      platform?: string;
      poolGroup?: string;
      handle?: string;
      displayName?: string;
      profileUrl?: string;
      followerCount?: number;
      grade?: string;
      notes?: string;
      recentWorks?: unknown[];
      ct?: Record<string, unknown>;
    },
  ): Promise<IpcResult<{ account: BenchmarkAccountDto }>>;
  delete(id: string): Promise<IpcResult<{ deletedId: string; trashKind: string }>>;
  analyze(
    accountId: string,
    input: { destination: string },
  ): Promise<IpcResult<{ account: BenchmarkAccountDto; ct: AccountCtosDto; grade: string; exportPath: string }>>;
}
