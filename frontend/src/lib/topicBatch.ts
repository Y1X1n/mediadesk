type BatchResult = { referenceId: string; ok: boolean; error?: string };
type Issue = { referenceId: string; unknown: boolean; error?: string };
type Receipt = { running: boolean; issues: Issue[]; volatile: boolean };
type Backup = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// Only an explicit item-level failure is eligible for a preselected retry.
// An interrupted response, missing or duplicate ID is never proof of failure.
export function classifyTopicBatch(ids: string[], results: BatchResult[]): Issue[] {
  const issues: Issue[] = [];
  for (const referenceId of ids) {
    const records = results.filter((item) => item?.referenceId === referenceId);
    if (records.length !== 1 || typeof records[0].ok !== 'boolean') {
      issues.push({ referenceId, unknown: true });
    } else if (!records[0].ok) {
      issues.push({ referenceId, unknown: false, error: records[0].error });
    }
  }
  return issues;
}

// Keep the in-flight lock across page changes. Persist only the IDs and state
// of unfinished work in this browser's workspace, never titles, text or errors.
export function createTopicJournal(workspace: string, storage?: Backup) {
  const key = 'mediadesk:topics:last:v1:' + workspace;
  let state: Receipt = { running: false, issues: [], volatile: !storage };
  const listeners = new Set<() => void>();
  if (storage) {
    try {
      const raw = storage.getItem(key);
      const ids: unknown = raw ? JSON.parse(raw) : [];
      if (
        Array.isArray(ids) &&
        ids.length <= 10 &&
        ids.every(
          (row) =>
            typeof row?.referenceId === 'string' &&
            row.referenceId.length > 0 &&
            typeof row.unknown === 'boolean',
        ) &&
        new Set(ids.map((row) => row.referenceId)).size === ids.length
      ) {
        state.issues = ids.map(({ referenceId, unknown }) => ({ referenceId, unknown }));
      }
    } catch {
      state.volatile = true;
    }
  }

  function publish(running: boolean, issues: Issue[]) {
    let volatile = !storage;
    try {
      if (issues.length) {
        storage?.setItem(
          key,
          JSON.stringify(issues.map(({ referenceId, unknown }) => ({ referenceId, unknown }))),
        );
      } else {
        storage?.removeItem(key);
      }
    } catch {
      volatile = true;
      try {
        storage?.removeItem(key);
      } catch {
        /* inaccessible storage */
      }
    }
    state = { running, issues, volatile };
    for (const notify of listeners) notify();
  }

  return {
    getSnapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    begin(ids: string[]) {
      if (state.running || !ids.length || ids.length > 10 || new Set(ids).size !== ids.length)
        return false;
      publish(
        true,
        ids.map((referenceId) => ({ referenceId, unknown: true })),
      );
      return true;
    },
    finish(results: BatchResult[]) {
      if (!state.running) return state.issues;
      const issues = classifyTopicBatch(
        state.issues.map((issue) => issue.referenceId),
        results,
      );
      publish(false, issues);
      return issues;
    },
    dismiss() {
      if (!state.running) publish(false, []);
    },
  };
}

const journals = new Map<string, ReturnType<typeof createTopicJournal>>();
export function topicJournal(workspace: string) {
  const existing = journals.get(workspace);
  if (existing) return existing;
  let storage: Backup | undefined;
  try {
    if (workspace) storage = window.localStorage;
  } catch {
    /* memory only */
  }
  const created = createTopicJournal(workspace, storage);
  journals.set(workspace, created);
  return created;
}
