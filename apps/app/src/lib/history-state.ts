export type HistoryStateRecord = Record<string, unknown>;

// Next's public pushState/replaceState patch copies these fields itself. Passing
// them back marks the call as an internal router write, which drops both the
// custom state and the requested URL.
const NEXT_INTERNAL_HISTORY_KEYS = ["__NA", "__PRIVATE_NEXTJS_INTERNALS_TREE", "_N"] as const;

export function historyStateRecord(state: unknown): HistoryStateRecord {
  return state !== null && typeof state === "object" && !Array.isArray(state)
    ? { ...(state as HistoryStateRecord) }
    : {};
}

export function withoutNextInternalHistoryState(state: unknown): HistoryStateRecord {
  const next = historyStateRecord(state);
  for (const key of NEXT_INTERNAL_HISTORY_KEYS) delete next[key];
  return next;
}
