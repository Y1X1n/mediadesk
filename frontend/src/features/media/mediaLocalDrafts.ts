import type { MediaAssetDto } from '../../shared/types';
import type { CueDraft, PlanClipDraft } from './mediaContracts';

interface PlanDraft {
  clips: PlanClipDraft[];
  synopsis: string;
  base: string;
}
export const planDrafts = new Map<string, PlanDraft>();
export type OriginalDraft = { cues: CueDraft[]; original: string; version?: string };
export const originalDrafts = new Map<string, OriginalDraft>();
export const versionOf = (asset: MediaAssetDto) =>
  (asset as MediaAssetDto & { subtitleVersion?: string }).subtitleVersion;
// Saving can outlive this route. A new mount must read the persisted version
// *after* the original submit finishes, never expose its stale draft to edits.
// Keep independent projects usable and allow an in-flight ASR to be stopped.
export type ProjectWrite = { done: Promise<void>; transcribingAsset?: string; requestId?: string };
export const pendingWrites = new Map<string, ProjectWrite>();
export function beginWrite(projectId: string | null, transcribingAsset?: string, requestId?: string) {
  if (!projectId || pendingWrites.has(projectId)) return;
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  pendingWrites.set(projectId, { done, transcribingAsset, requestId });
  guardDrafts();
  return () => {
    pendingWrites.delete(projectId);
    guardDrafts();
    finish();
  };
}
const warn = (event: BeforeUnloadEvent) => {
  if (originalDrafts.size || planDrafts.size || pendingWrites.size) event.preventDefault();
};
export function updateDraft(key: string, value?: OriginalDraft) {
  if (value) originalDrafts.set(key, value);
  else originalDrafts.delete(key);
  guardDrafts();
}
export function guardDrafts() {
  window.removeEventListener('beforeunload', warn);
  if (originalDrafts.size || planDrafts.size || pendingWrites.size)
    window.addEventListener('beforeunload', warn);
}
