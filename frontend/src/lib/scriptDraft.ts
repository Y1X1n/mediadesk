import type { ScriptDraft } from '../state/AppContext';
import type { ProjectDto } from '../shared/types';

type Drafts = Map<string, ScriptDraft>;
type ProjectIdentity = Pick<ProjectDto, 'id' | 'accountId' | 'createdAt'>;
type Session = {
  tab: string;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
};

const backups = new WeakMap<Drafts, { session?: Session; keys: Map<string, string> }>();

// An opener's sessionStorage may be copied into a new tab. The entry token
// survives refresh without being inherited on ordinary window.open navigation.
function currentSession(): Session | undefined {
  try {
    const state = window.history.state;
    if (state != null && typeof state !== 'object') return;
    let tab = state?.mediaDeskScriptTab;
    if (typeof tab !== 'string' || !tab) {
      tab = window.crypto.getRandomValues(new Uint32Array(4)).join('-');
      window.history.replaceState({ ...state, mediaDeskScriptTab: tab }, '');
    }
    return { tab, storage: window.sessionStorage };
  } catch {
    return; // Blocked storage or history: keep the in-memory draft and warn the editor.
  }
}

function isManualDraft(value: ScriptDraft | null): value is ScriptDraft {
  return !!value && value.manual === true &&
    (value.content === null || typeof value.content === 'string') &&
    typeof value.base === 'string' &&
    (value.updatedAt === null || typeof value.updatedAt === 'string') &&
    Array.isArray(value.previous) && value.previous.every((text) => typeof text === 'string');
}

/** Register only projects returned by this workspace. The account selector is
 * a filter, not an identity: the actual project's owner scopes the backup. */
export function bindScriptDrafts(
  drafts: Drafts,
  workspace: string,
  projects: ProjectIdentity[],
  session = currentSession(),
) {
  const old = backups.get(drafts);
  const keys = new Map<string, string>();
  for (const project of projects) {
    const { id, accountId, createdAt } = project;
    if (!workspace || !id || !createdAt || (accountId !== null && !accountId)) continue;
    keys.set(id, 'mediadesk:manual:v1:' + JSON.stringify([workspace, accountId, id, createdAt]));
  }
  for (const [id, key] of old?.keys ?? []) {
    if (key === keys.get(id)) continue;
    drafts.delete(id);
    try {
      if (old?.session) old.session.storage.removeItem(old.session.tab + key);
    } catch {
      // This binding is no longer readable from the current workspace.
    }
  }
  backups.set(drafts, { session, keys });
  if (!session) return;
  for (const [id, key] of keys) {
    if (old?.keys.get(id) === key || drafts.has(id)) continue;
    try {
      const raw = session.storage.getItem(session.tab + key);
      if (!raw) continue;
      const draft = JSON.parse(raw);
      if (isManualDraft(draft)) drafts.set(id, draft);
    } catch {
      // A broken entry must not prevent opening other projects.
    }
  }
}

function backUpManualDraft(drafts: Drafts, id: string): boolean {
  const store = backups.get(drafts);
  const session = store?.session;
  const scope = store?.keys.get(id);
  if (!session || !scope) return false;
  const { storage } = session;
  const key = session.tab + scope;
  const draft = drafts.get(id);
  try {
    // Keep debounced Studio edits recoverable during the same window's reload.
    // A restored draft always requires confirmation, never automatic disk writes.
    if (draft) {
      storage.setItem(key, JSON.stringify({ ...draft, manual: true }));
    } else {
      storage.removeItem(key);
    }
    return true;
  } catch {
    // In particular, a quota failure must not resurrect a known stale edit.
    try { storage.removeItem(key); } catch { /* storage disabled */ }
    return false;
  }
}

/** Session drafts belong to a project and the exact on-disk text we started from.
 * Timestamp-only checks miss edits written inside the file system's timestamp granularity. */
export type ScriptSnapshot = { content: string; updatedAt: string | null };
export const sameScript = (
  disk: ScriptSnapshot,
  content: string,
  updatedAt: string | null,
): boolean => disk.content === content && disk.updatedAt === updatedAt;

// An interrupted response does not prove whether the write committed. Check
// the exact current file, without attributing an identical file to our request.
export function scriptSaveDecision(
  disk: ScriptSnapshot,
  next: string,
  base: string,
  updatedAt: string | null,
) {
  if (disk.content === next) return 'matched';
  return sameScript(disk, base, updatedAt) ? 'write' : 'conflict';
}

export function recoverScript(draft: ScriptDraft | undefined, disk: ScriptSnapshot) {
  const same = draft && sameScript(disk, draft.base, draft.updatedAt);
  const content = draft?.content;
  const previous = [...(draft?.previous ?? [])];
  if (!same && content != null && content !== disk.content && !previous.includes(content))
    previous.unshift(content);
  return {
    content: same ? (content ?? disk.content) : disk.content,
    previous,
    manual: !!(same && draft?.manual),
    ...(same && draft?.assisted === true && content != null && content !== disk.content ? { assisted: true } : {}),
  };
}

export function rememberScript(
  drafts: Map<string, ScriptDraft>,
  id: string,
  text: string,
  base: string,
  updatedAt: string | null,
  previous: string[],
  manual: boolean,
  assisted = false,
) {
  const writing = !!pendingScriptWrite(drafts, id);
  if (text === base && !previous.length && !writing) {
    drafts.delete(id);
    return backUpManualDraft(drafts, id);
  }
  drafts.set(id, {
    content: text === base && !writing ? null : text,
    base,
    updatedAt,
    previous,
    manual,
    ...(assisted && text !== base ? { assisted: true } : {}),
  });
  return backUpManualDraft(drafts, id);
}

/** A page can unmount between a debounced save and its response. Wait only
 * for this project's pending write, and never block an unrelated project. */
const writes = new WeakMap<Map<string, ScriptDraft>, Map<string, Promise<void>>>();
export function pendingScriptWrite(drafts: Map<string, ScriptDraft>, id: string) {
  return writes.get(drafts)?.get(id);
}
export function beginScriptWrite(drafts: Map<string, ScriptDraft>, id: string) {
  const byId = writes.get(drafts) ?? new Map<string, Promise<void>>();
  if (byId.has(id)) return null;
  writes.set(drafts, byId);
  let complete: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    complete = resolve;
  });
  byId.set(id, pending);
  return () => {
    if (byId.get(id) === pending) byId.delete(id);
    complete();
  };
}

/** Later keystrokes made while saving now rest on the version just written.
 * Never treat that successful in-session write as an external conflict. */
export function finishSave(
  drafts: Map<string, ScriptDraft>,
  id: string,
  submitted: string,
  updatedAt: string | null,
  base: string,
) {
  const draft = drafts.get(id);
  if (!draft || draft.base !== base) return;
  const content = draft.content === submitted ? null : draft.content;
  if (content === null && !draft.previous.length) {
    drafts.delete(id);
  } else {
    drafts.set(id, { ...draft, content, base: submitted, updatedAt });
  }
  backUpManualDraft(drafts, id);
}
