export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: ErrorEnvelope };

export interface ErrorEnvelope {
  code: string;
  message: string;
  detail?: string;
}

export type AccountMode = 'store_ip' | 'creator' | 'matrix' | 'general';

export interface AccountDto {
  id: string;
  slug: string;
  name: string;
  mode: AccountMode;
  roleDesc: string;
  audience: string;
  toneStyle: string;
  catchphrases: string[];
  tabooWords: string[];
  learnedNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountCreateDto {
  name: string;
  mode?: AccountMode;
  roleDesc?: string;
  audience?: string;
  toneStyle?: string;
  catchphrases?: string[];
  tabooWords?: string[];
  learnedNotes?: string;
}

export type AccountUpdateDto = Partial<AccountCreateDto>;

export type ProjectStage = 'idea' | 'drafting' | 'shooting' | 'editing' | 'published';

export interface ProjectDto {
  id: string;
  accountId: string | null;
  title: string;
  stage: ProjectStage;
  goal: string;
  folderRelPath: string;
  sourceRefId: string | null;
  sourceAngleId: string | null;
  tags: string[];
  scriptUpdatedAt: string | null;
  charCount: number;
  frameworkId: string | null;
  factInputs: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectDto {
  tags?: string[];
  title: string;
  accountId?: string | null;
  goal?: string;
  platform?: string;
  originMode?: string;
  sourceRefId?: string | null;
}

export type ScriptOrigin = 'ai' | 'human' | 'deai' | 'import';

export interface ScriptReadDto {
  revision?: string;
  content: string;
  updatedAt: string | null;
  charCount: number;
}

export interface ScriptVersionDto {
  relPath: string;
  label: string;
  origin: ScriptOrigin;
  charCount: number;
  createdAt: string;
}

export interface SaveScriptDto {
  expectedRevision?: string;
  preserveBefore?: boolean;
  projectId: string;
  content: string;
  expectedUpdatedAt?: string | null;
  expectedContent?: string;
  origin?: ScriptOrigin;
  label?: string;
  forceSnapshot?: boolean;
}

export interface SaveScriptResultDto {
  revision?: string;
  saved: boolean;
  conflict?: { currentUpdatedAt: string };
  version?: ScriptVersionDto;
  updatedAt: string;
  charCount: number;
}
