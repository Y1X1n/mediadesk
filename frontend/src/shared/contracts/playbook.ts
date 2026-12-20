import type { IpcResult, ProjectDto } from './core';
import type { PlaybookDailyApi } from './playbook_daily';
import type { PlaybookReviewApi } from './playbook_review';
import type {
  AccountApi,
  PlaybookRulesDto,
  PlaybookRulesEnvelopeDto,
} from './accounts';

export * from './playbook_daily';
export * from './playbook_review';
export * from './accounts';

export type FactStatus =
  | 'confirmed'
  | 'tested'
  | 'provided'
  | 'supplier'
  | 'external'
  | 'assumed'
  | 'unknown';

export type IdeaPriority = 'P1' | 'P2' | 'redo' | 'vetoed' | 'unscored';
export type IdeaState = 'active' | 'paused' | 'retired' | 'promoted';

export interface PlaybookFieldDefDto {
  key: string;
  label: string;
  level: number;
  hint: string;
}

export interface PlaybookProductDto {
  id: string;
  accountId: string | null;
  name: string;
  code: string;
  market: string;
  platform: string;
  audienceNote: string;
  allowedFormats: string[];
  blockedFormats: string[];
  factRevision: number;
  factCount: number;
  ideaCount: number;
  staleCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookFactDto {
  field: string;
  label: string;
  level: number;
  value: string;
  status: FactStatus;
  source: string;
  updatedAt: string;
}

export interface PlaybookChangeDto {
  id: string;
  revision: number;
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
  oldStatus: string;
  newStatus: string;
  source: string;
  impact: number;
  impactLabel: string;
  impactAction: string;
  createdAt: string;
}

export interface PlaybookIdeaDataDto {
  audience: string;
  scene: string;
  need: string;
  motive: string;
  sellingPoint: string;
  angle: string;
  hookType: string;
  firstFrame: string;
  stayReason: string;
  curiosity: string;
  payoff: string;
  proof: string;
  format: string;
  cta: string;
  difficulty: string;
  testGoal: string;
  risk: string;
  factKeys: string[];
}

export interface PlaybookScoresDto {
  audience: number | null;
  hook: number | null;
  proof: number | null;
  purchase: number | null;
  feasibility: number | null;
}

export interface PlaybookIdeaVerdictDto {
  total: number | null;
  priority: IdeaPriority;
  issues: string[];
}

export interface PlaybookAffectedChangeDto {
  revision: number;
  field: string;
  impact: number;
}

export interface PlaybookIdeaDto {
  id: string;
  productId: string;
  code: string;
  idea: PlaybookIdeaDataDto;
  scores: PlaybookScoresDto;
  factConflict: boolean;
  state: IdeaState;
  reviewedFactRev: number;
  projectId: string | null;
  verdict: PlaybookIdeaVerdictDto;
  hypeWords: string[];
  affectedBy: PlaybookAffectedChangeDto[];
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookTargetDto {
  name: string;
  host: string;
  model: string;
  proof: string;
}

export interface PlaybookDetailDto {
  product: PlaybookProductDto;
  standardFields: PlaybookFieldDefDto[];
  statuses: FactStatus[];
  facts: PlaybookFactDto[];
  changes: PlaybookChangeDto[];
  ideas: PlaybookIdeaDto[];
  analysisTarget: PlaybookTargetDto | null;
  analysisHint: string;
}

export interface PlaybookSummaryDto {
  products: number;
  ideas: number;
  staleIdeas: number;
  references: number;
  scripts: number;
  pendingReviews: number;
  publications: number;
}

export interface PlaybookApi extends PlaybookDailyApi, PlaybookReviewApi {
  summary(): Promise<IpcResult<PlaybookSummaryDto>>;
  list(filter?: { accountId?: string }): Promise<IpcResult<PlaybookProductDto[]>>;
  get(productId: string): Promise<IpcResult<PlaybookDetailDto>>;
  createProduct(input: {
    name: string;
    code?: string;
    market?: string;
    platform?: string;
    audienceNote?: string;
    allowedFormats?: string[];
    blockedFormats?: string[];
    accountId?: string | null;
  }): Promise<IpcResult<PlaybookDetailDto>>;
  updateProduct(
    productId: string,
    input: {
      name?: string;
      code?: string;
      market?: string;
      platform?: string;
      audienceNote?: string;
      allowedFormats?: string[];
      blockedFormats?: string[];
      accountId?: string | null;
    },
  ): Promise<IpcResult<PlaybookDetailDto>>;
  saveFact(
    productId: string,
    input: {
      field: string;
      value: string;
      status: FactStatus;
      source?: string;
      expectedRevision?: number;
    },
  ): Promise<IpcResult<{ detail: PlaybookDetailDto; change: PlaybookChangeDto | null }>>;
  saveIdea(
    productId: string,
    input: {
      id?: string;
      idea: PlaybookIdeaDataDto;
      scores: PlaybookScoresDto;
      factConflict?: boolean;
      state?: IdeaState;
      markReviewed?: boolean;
    },
  ): Promise<IpcResult<PlaybookDetailDto>>;
  deleteIdea(productId: string, ideaId: string): Promise<IpcResult<PlaybookDetailDto>>;
  promoteIdea(
    productId: string,
    ideaId: string,
  ): Promise<IpcResult<{ project: ProjectDto; detail: PlaybookDetailDto }>>;
  generateMatrix(
    productId: string,
    input: { destination: string; count?: number; focus?: string },
  ): Promise<IpcResult<{ detail: PlaybookDetailDto; created: number; dropped: number }>>;
  getRules(productId: string): Promise<IpcResult<PlaybookRulesEnvelopeDto>>;
  updateRules(productId: string, input: { rules: PlaybookRulesDto }): Promise<IpcResult<PlaybookRulesEnvelopeDto>>;
  listAccounts(filter?: { productId?: string; poolGroup?: string }): Promise<IpcResult<import('./accounts').BenchmarkAccountListDto>>;
  saveAccount(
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
  ): Promise<IpcResult<{ account: import('./accounts').BenchmarkAccountDto }>>;
  deleteAccount(id: string): Promise<IpcResult<{ deletedId: string; trashKind: string }>>;
  analyzeAccount(
    accountId: string,
    input: { destination: string },
  ): Promise<IpcResult<{ account: import('./accounts').BenchmarkAccountDto; ct: unknown; grade: string; exportPath: string }>>;
}

export type { AccountApi };
