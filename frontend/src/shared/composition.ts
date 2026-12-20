import type { IpcResult } from './types';

export type WritingKind = 'draft' | 'variants' | 'openings' | 'audit' | 'sequel' | 'selection';
export type WritingRequest = {
  kind: WritingKind;
  selection?: string;
  recordId?: string;
  recordVersion?: string;
};
export type Destination = { name: string; model: string; host: string; proof: string };
export interface WritingBrief {
  revision: string;
  scriptRevision: string;
  target?: Destination;
  hint?: string;
  action?: 'director' | 'settings';
  scope: string;
  sections?: string[];
  direction?: string;
  needsOwn?: string;
}

export interface ScriptAudit {
  value: string;
  resonance: string;
  rhythm: string;
  edits: { index: number; action: 'keep' | 'change' | 'fill'; reason: string; text: string; after: string }[];
}

export interface Sequel {
  title: string;
  hook: string;
  angle: string;
  needsOwn: string;
}

export interface Composition {
  replacement?: string;
  versions?: { label: string; paragraphs: string[] }[];
  openings?: string[];
  audit?: ScriptAudit;
  topics?: Sequel[];
}

export type DirectorTarget = 'materials' | 'structure' | 'goal';
export type ProjectRoute = DirectorTarget | 'draft' | 'audit' | 'prep' | 'review' | 'media';
export interface ProjectAction {
  stage: string;
  note: string;
  label: string;
  route: ProjectRoute;
  recordId?: string;
}

export interface CompositionAPI {
  next(id: string, signal?: AbortSignal): Promise<IpcResult<ProjectAction>>;
  prepare(id: string, request: WritingRequest, signal?: AbortSignal): Promise<IpcResult<WritingBrief>>;
  compose(
    id: string,
    request: WritingRequest & { revision: string; destination: string; authorNotes?: string },
    signal?: AbortSignal,
  ): Promise<IpcResult<Composition>>;
}
