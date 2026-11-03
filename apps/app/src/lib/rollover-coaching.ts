"use client";

import { useCallback, useSyncExternalStore } from "react";

import type { PlannerTask } from "./planner";

/** A Today task is suggested once it has carried forward this many times. */
export const ROLLOVER_COACHING_THRESHOLD = 3;
/** After any resolution, the same task returns only after this many more carry-overs. */
export const ROLLOVER_COACHING_REPEAT_INTERVAL = 3;
export const ROLLOVER_COACHING_MAX_ENTRIES = 100;
export const ROLLOVER_COACHING_STORAGE_PREFIX = "uredan:planner:rollover-coaching:v1:";

const dateOnlyPattern = /^\d{4}-\d{2}-\d{2}$/;

export type RolloverCoachingState = {
  /** Task ID to the rollover count it had when the user last resolved its suggestion. */
  acknowledged: Readonly<Record<string, number>>;
  /** Saved-timezone day of the last resolution; one suggestion per local day. */
  lastResolvedOn: string | null;
};

export const EMPTY_ROLLOVER_COACHING_STATE: RolloverCoachingState = Object.freeze({
  acknowledged: Object.freeze({}),
  lastResolvedOn: null
});

type CoachingCandidate = Pick<
  PlannerTask,
  "id" | "parentTaskId" | "plannedDate" | "completed" | "trashed" | "rolloverCount"
>;

export function selectRolloverCoachingTask<Task extends CoachingCandidate>(
  todayTasks: readonly Task[],
  options: { today: string; readOnly: boolean; state: RolloverCoachingState }
): Task | null {
  const { today, readOnly, state } = options;
  if (readOnly || state.lastResolvedOn === today) return null;

  let candidate: Task | null = null;
  for (const task of todayTasks) {
    if (
      task.plannedDate !== today ||
      task.completed ||
      task.trashed ||
      task.parentTaskId ||
      task.rolloverCount < ROLLOVER_COACHING_THRESHOLD
    ) {
      continue;
    }
    const acknowledgedAt = state.acknowledged[task.id];
    if (
      acknowledgedAt !== undefined &&
      task.rolloverCount < acknowledgedAt + ROLLOVER_COACHING_REPEAT_INTERVAL
    ) {
      continue;
    }
    // Ties keep Today's order, so only a strictly higher count replaces the candidate.
    if (!candidate || task.rolloverCount > candidate.rolloverCount) candidate = task;
  }
  return candidate;
}

export function acknowledgeRolloverCoaching(
  state: RolloverCoachingState,
  task: Pick<PlannerTask, "id" | "rolloverCount">,
  today: string
): RolloverCoachingState {
  const entries = Object.entries(state.acknowledged).filter(([taskId]) => taskId !== task.id);
  entries.push([task.id, task.rolloverCount]);
  return {
    acknowledged: Object.fromEntries(entries.slice(-ROLLOVER_COACHING_MAX_ENTRIES)),
    lastResolvedOn: today
  };
}

export function parseRolloverCoachingState(value: string | null): RolloverCoachingState {
  if (!value) return EMPTY_ROLLOVER_COACHING_STATE;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return EMPTY_ROLLOVER_COACHING_STATE;
    const { acknowledged, lastResolvedOn } = parsed as Record<string, unknown>;
    const entries =
      acknowledged && typeof acknowledged === "object" && !Array.isArray(acknowledged)
        ? Object.entries(acknowledged).filter(
            (entry): entry is [string, number] =>
              entry[0].length > 0 &&
              entry[0].length <= 256 &&
              Number.isSafeInteger(entry[1]) &&
              (entry[1] as number) >= 0
          )
        : [];
    return {
      acknowledged: Object.fromEntries(entries.slice(-ROLLOVER_COACHING_MAX_ENTRIES)),
      lastResolvedOn:
        typeof lastResolvedOn === "string" && dateOnlyPattern.test(lastResolvedOn)
          ? lastResolvedOn
          : null
    };
  } catch {
    return EMPTY_ROLLOVER_COACHING_STATE;
  }
}

export function rolloverCoachingStorageKey(ownerKey: string): string {
  return `${ROLLOVER_COACHING_STORAGE_PREFIX}${ownerKey}`;
}

const cachedStates = new Map<string, RolloverCoachingState>();
const listeners = new Set<() => void>();

function readStoredState(key: string): RolloverCoachingState {
  try {
    return parseRolloverCoachingState(window.localStorage.getItem(key));
  } catch {
    return EMPTY_ROLLOVER_COACHING_STATE;
  }
}

function handleStorage(event: StorageEvent) {
  if (!event.key?.startsWith(ROLLOVER_COACHING_STORAGE_PREFIX)) return;
  cachedStates.set(event.key, parseRolloverCoachingState(event.newValue));
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", handleStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", handleStorage);
  };
}

function writeState(key: string, state: RolloverCoachingState) {
  cachedStates.set(key, state);
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Presentation state remains available for this client session.
  }
  listeners.forEach((listener) => listener());
}

/** Test seam: forget cached per-owner state between isolated runs. */
export function resetRolloverCoachingCache(): void {
  cachedStates.clear();
}

export function useRolloverCoaching(
  ownerKey: string
): readonly [
  RolloverCoachingState,
  (task: Pick<PlannerTask, "id" | "rolloverCount">, today: string) => void
] {
  const key = rolloverCoachingStorageKey(ownerKey);
  const getSnapshot = useCallback(() => {
    let state = cachedStates.get(key);
    if (!state) {
      state = readStoredState(key);
      cachedStates.set(key, state);
    }
    return state;
  }, [key]);
  const state = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_ROLLOVER_COACHING_STATE);
  const acknowledge = useCallback(
    (task: Pick<PlannerTask, "id" | "rolloverCount">, today: string) => {
      writeState(key, acknowledgeRolloverCoaching(getSnapshot(), task, today));
    },
    [getSnapshot, key]
  );
  return [state, acknowledge] as const;
}
