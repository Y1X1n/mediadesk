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

export interface SheetReadDto {
  sheet: SheetDetailDto;
  artifacts: SheetArtifactDto[];
  issues: SheetIssueDto[];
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
  };
}