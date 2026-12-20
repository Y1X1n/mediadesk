export interface FrameworkSlotDto {
  stepNo: number;
  name: string;
  pct: number;
  roleTag: string;
  formula: string;
  writingTips: string;
  exampleSnippet: string;
}

export interface RequiredFactDto {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
}

export interface CopyFrameworkDto {
  id: string;
  name: string;
  category: string;
  summary: string;
  platformFit: string[];
  targetDurationSec: number;
  slots: FrameworkSlotDto[];
  requiredFacts: RequiredFactDto[];
  constraints: string[];
  isBuiltin: boolean;
  sourceRefId: string | null;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FrameworkDraftDto {
  name: string;
  category: string;
  summary: string;
  platformFit: string[];
  targetDurationSec: number;
  slots: FrameworkSlotDto[];
  requiredFacts: RequiredFactDto[];
  constraints: string[];
}

export interface FrameworkGenerateResultDto {
  previewId: string;
  projectId: string;
  frameworkId: string;
  hadScript: boolean;
  expiresAt: string;
  versions: Array<{ label: string; fullText: string; charCount: number }>;
}

export interface FrameworkApplyResultDto {
  saved: true;
  projectId: string;
  choice: number;
  backup: boolean;
}

export interface HandbookItemDto {
  name: string;
  text: string;
}

export interface HandbookSectionDto {
  id: string;
  title: string;
  summary?: string;
  items: HandbookItemDto[];
  rules?: string[];
}

export interface CopywritingHandbookDto {
  version: number;
  title: string;
  sections: HandbookSectionDto[];
}
