import type { AccountMode, SheetStatus } from '@mediadesk/core';

export type DisplaySheetStatus = SheetStatus | 'invalid';

export interface UiError {
  code: string;
  message: string;
  remediation?: string | undefined;
}

export type UiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: UiError };

export interface AppInfoDto {
  version: string;
  root: string;
  offline: true;
  fixture: boolean;
}

export interface AccountDto {
  id: string;
  displayName: string;
  mode: AccountMode | null;
  modeLabel: string | null;
  sheetCount: number;
  invalidCount: number;
  valid: boolean;
  errors: string[];
}

export interface AccountsDto {
  accounts: AccountDto[];
}

export interface SheetSummaryDto {
  sheetId: string;
  status: DisplaySheetStatus;
  coreStoryExcerpt: string;
  updatedAt: string;
  valid: boolean;
  awaitingConfirmation: boolean;
  error?: string | null;
}

export interface SheetsDto {
  sheets: SheetSummaryDto[];
}

export interface SheetStepDto {
  step: 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  state: 'done' | 'current' | 'pending';
  detail: string;
}

export interface SheetArtifactDto {
  label: string;
  path: string | null;
  exists: boolean;
}

export interface SheetIssueDto {
  code: string;
  path?: string | undefined;
  message: string;
}

export interface SheetDetailDto {
  sheetId: string;
  accountId: string;
  status: DisplaySheetStatus;
  createdAt: string;
  updatedAt: string;
  goalType: string | null;
  coreStory: string;
  frameworkRef: string | null;
  awaitingConfirmation: boolean;
  steps: SheetStepDto[];
}

export interface ScriptVariantSummaryDto {
  variantId: 'v1' | 'v2' | 'v3';
  angle: string;
  title: string;
  hook: string;
  bodyExcerpt: string;
  cta: string;
  deaiPassed: boolean;
  dedupMaxSimilarity: number | null;
}

export interface SheetReadDto {
  sheet: SheetDetailDto;
  artifacts: SheetArtifactDto[];
  generatedImages: SheetGeneratedImageDto[];
  issues: SheetIssueDto[];
  variants: ScriptVariantSummaryDto[];
}

export interface SheetGeneratedImageDto {
  id: string;
  role: 'cover' | 'broll';
  cue: string | null;
  path: string;
  exists: boolean;
}

export interface ArtifactPreviewDto {
  kind: 'text' | 'image';
  content: string;
  mimeType?: string;
  truncated: boolean;
}

export type TaskType = 'sheet_new' | 'script_generate' | 'sheet_select' | 'prep_generate';
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface TaskLogDto {
  ts: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  message: string;
}

export interface TaskDto {
  taskId: string;
  type: TaskType;
  status: TaskStatus;
  progress: number;
  attempts: number;
  maxRetries: number;
  accountId: string | null;
  sheetId: string | null;
  result: Record<string, unknown> | null;
  lastError: UiError | null;
  logs: TaskLogDto[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface TasksDto {
  tasks: TaskDto[];
}

export interface CreateSheetTaskInput {
  accountId: string;
  idea: string;
  goal: 'traffic' | 'persona' | 'conversion';
  framework?: string | undefined;
  corpusIds?: string[] | undefined;
}

export interface ScriptTaskInput {
  accountId: string;
  sheetId: string;
}

export interface SelectScriptTaskInput extends ScriptTaskInput {
  variantId: 'v1' | 'v2' | 'v3';
}

export interface TaskFilterInput {
  status?: TaskStatus | undefined;
  type?: TaskType | undefined;
}

export interface TaskExportDto {
  format: 'csv' | 'json';
  content: string;
}

export interface AgentToolSummaryDto {
  name: string;
  calls: number;
  lastStatus: TaskStatus | null;
}

export interface AgentInfoDto {
  status: 'configured' | 'unconfigured' | 'error';
  model: string | null;
  channel: string | null;
  session: 'idle';
  tools: AgentToolSummaryDto[];
  budget: {
    limitCny: number | null;
    spentCny: number | null;
    source: 'providers' | 'none';
  };
  error: UiError | null;
}

export interface MediaDeskApi {
  app: {
    info(): Promise<UiResult<AppInfoDto>>;
  };
  accounts: {
    list(): Promise<UiResult<AccountsDto>>;
  };
  sheets: {
    list(input: { accountId: string }): Promise<UiResult<SheetsDto>>;
  };
  sheet: {
    read(input: { accountId: string; sheetId: string }): Promise<UiResult<SheetReadDto>>;
    artifactPreview(input: {
      accountId: string;
      sheetId: string;
      path: string;
    }): Promise<UiResult<ArtifactPreviewDto>>;
  };
  tasks: {
    list(input?: TaskFilterInput): Promise<UiResult<TasksDto>>;
    get(input: { taskId: string }): Promise<UiResult<TaskDto>>;
    createSheet(input: CreateSheetTaskInput): Promise<UiResult<TaskDto>>;
    generateScript(input: ScriptTaskInput): Promise<UiResult<TaskDto>>;
    selectScript(input: SelectScriptTaskInput): Promise<UiResult<TaskDto>>;
    generatePrep(input: ScriptTaskInput): Promise<UiResult<TaskDto>>;
    cancel(input: { taskId: string }): Promise<UiResult<TaskDto>>;
    retry(input: { taskId: string }): Promise<UiResult<TaskDto>>;
    export(input: { format: 'csv' | 'json'; taskId?: string }): Promise<UiResult<TaskExportDto>>;
    onEvent(listener: (task: TaskDto) => void): () => void;
  };
  agent: {
    info(): Promise<UiResult<AgentInfoDto>>;
  };
}