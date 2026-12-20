export type JobState =
  | 'queued'
  | 'running'
  | 'done'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface JobDto {
  id: string;
  sourceId: string;
  type: string;
  state: JobState;
  cursor: string;
  attempts: number;
  nextRunAt: string | null;
  errorCode: string;
  errorText: string;
  idempotencyKey: string;
  payloadJson: string;
  total: number;
  done: number;
  summary: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface JobItemDto {
  jobId: string;
  workId: string;
  title: string;
  status: string;
  stage: string;
  error: string;
  updatedAt: string;
}

export interface SourceCapabilitiesDto {
  getCreator: boolean;
  listWorks: boolean;
  getWork: boolean;
  search: boolean;
  pagination: boolean;
  comments: boolean;
  metrics: boolean;
}

export interface SourceHealthDto {
  ok: boolean;
  detail: string;
  checkedAt: string;
}

export interface SourceViewDto {
  id: string;
  platform: string;
  provider: string;
  capabilities: SourceCapabilitiesDto;
  authStatus: string;
  health: SourceHealthDto;
}