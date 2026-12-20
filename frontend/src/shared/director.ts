import type { IpcResult } from './types';
import type { CompositionAPI, Destination } from './composition';

export type DirectorBoardCommand =
  | 'set_goal'
  | 'save_clip'
  | 'delete_clip'
  | 'earlier_clip'
  | 'later_clip'
  | 'choose_topic'
  | 'organize'
  | 'confirm'
  | 'add_source'
  | 'remove_source'
  | 'analyze'
  | 'open_draft'
  | 'clear_structure'
  | 'move_up'
  | 'move_down'
  | 'remove_beat'
  | 'import_source';

export interface DirectorBoardEvidence {
  title: string;
  label: string;
  quote: string;
  startMs?: number;
  endMs?: number;
  paragraph?: number;
  url?: string;
}

export interface DirectorBoardJudgment {
  key?: string;
  chosen?: boolean;
  lens?: string;
  opening?: string;
  approach?: string;
  needsOwn?: string;
  title: string;
  context?: string;
  decision: string;
  reason?: string;
  evidence: DirectorBoardEvidence[];
}

export interface ProjectClip {
  id: string;
  kind: 'quote' | 'picture' | 'question';
  source: string;
  text: string;
  anchor?: string;
}
export interface DirectorBoardView {
  clips?: ProjectClip[];
  projectId: string;
  title: string;
  goal: string;
  goalOrigin?: string;
  audience?: string;
  revision: string;
  state: string;
  status: string;
  actions: { id: DirectorBoardCommand; label: string }[];
  materials: {
    id: string;
    title: string;
    label: string;
    status: string;
    url?: string;
    removable?: boolean;
    readable?: boolean;
  }[];
  beats: {
    id: string;
    title: string;
    status: string;
    evidence: DirectorBoardEvidence[];
    patternEvidence?: DirectorBoardEvidence[];
    actions?: { id: DirectorBoardCommand; label: string }[];
  }[];
  topics?: DirectorBoardJudgment[];
  assessments?: DirectorBoardJudgment[];
  analysisTarget?: Destination;
  analysisHint?: string;
  analysisNeedsSetup?: boolean;
  issues: { at?: string; message: string }[];
  rules: { id: string; name: string; structure_action: string; applies_when: string; review_check: string }[];
  ruleSource: string;
  ruleCount: number;
  legacyBeats?: Array<{ move: string; quote: string }>;
  legacyDraft?: string;
}

export interface DirectorBoardCandidate {
  id: string;
  title: string;
  platform: string;
  author: string;
  matchNote?: string;
  usableText: boolean;
}

export interface DirectorSourceImport {
  sourceUrl: string;
  sourceText: string;
  sourceName?: string;
}

export interface ShootingSheet {
  revision: string;
  script: string;
  plan: string;
  unresolved: number;
}

export interface DirectorAPI extends CompositionAPI {
  shootingSheet(projectId: string, signal?: AbortSignal): Promise<IpcResult<ShootingSheet>>;
  onBoardChanged(callback: () => void): () => void;
  candidates(input: { keyword?: string; projectId?: string }): Promise<IpcResult<DirectorBoardCandidate[]>>;
  board(
    projectId: string,
    input: { action: 'read_source'; sourceId: string; revision: string },
    signal?: AbortSignal,
  ): Promise<IpcResult<{ text: string }>>;
  board(
    projectId: string,
    input?: {
      action: DirectorBoardCommand;
      clipId?: string;
      kind?: ProjectClip['kind'];
      text?: string;
      source?: string;
      anchor?: string;
      revision: string;
      goal?: string;
      sourceId?: string;
      topicId?: string;
      explore?: boolean;
      destination?: string;
    } & Partial<DirectorSourceImport>,
    signal?: AbortSignal,
  ): Promise<IpcResult<DirectorBoardView>>;
}
