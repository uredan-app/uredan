"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Bounds how long a card may show automatic-duration progress. The server
 * request is short, but a queued offline create or a dropped response must not
 * leave the indicator running forever.
 */
export const AUTOMATIC_DURATION_PROGRESS_TIMEOUT_MS = 20_000;

export type AutomaticDurationProgressTask = {
  id: string;
  plannedMinutes?: number | null;
};

export type AutomaticDurationProgress = ReadonlyMap<string, number>;

const EMPTY_PROGRESS: AutomaticDurationProgress = new Map();

export function beginAutomaticDurationProgress(
  current: AutomaticDurationProgress,
  taskId: string,
  startedAt: number
): AutomaticDurationProgress {
  if (current.has(taskId)) return current;
  const next = new Map(current);
  next.set(taskId, startedAt);
  return next;
}

export function cancelAutomaticDurationProgress(
  current: AutomaticDurationProgress,
  taskIds: string | readonly string[]
): AutomaticDurationProgress {
  const requested = typeof taskIds === "string" ? [taskIds] : taskIds;
  if (!requested.some((taskId) => current.has(taskId))) return current;
  const next = new Map(current);
  for (const taskId of requested) next.delete(taskId);
  return next;
}

/**
 * Clears progress for tasks that received an authoritative planned time and for
 * requests that outlived the bounded wait. Returns the same map when nothing
 * changed so React state updates and effects stay idempotent.
 */
export function resolveAutomaticDurationProgress(
  current: AutomaticDurationProgress,
  input: {
    tasks: Iterable<AutomaticDurationProgressTask>;
    now: number;
    timeoutMs?: number;
  }
): AutomaticDurationProgress {
  if (current.size === 0) return current;
  const timeoutMs = input.timeoutMs ?? AUTOMATIC_DURATION_PROGRESS_TIMEOUT_MS;
  const settled = new Set<string>();

  for (const task of input.tasks) {
    if (current.has(task.id) && task.plannedMinutes != null) settled.add(task.id);
  }
  for (const [taskId, startedAt] of current) {
    if (input.now - startedAt >= timeoutMs) settled.add(taskId);
  }

  return settled.size === 0 ? current : cancelAutomaticDurationProgress(current, [...settled]);
}

export type AutomaticDurationProgressController = {
  /** Reports whether the task is still waiting for its automatic planned time. */
  isPending: (taskId: string) => boolean;
  /** Starts progress for one optimistic task that was created without a duration. */
  begin: (taskId: string) => void;
  /** Stops progress after a manual duration, a failed create, or a removed task. */
  cancel: (taskIds: string | readonly string[]) => void;
};

/**
 * Tracks which newly created tasks are waiting for their server-generated
 * planned time. Progress ends when the authoritative task carries a duration,
 * when the caller cancels it, or when the bounded wait expires.
 */
export function useAutomaticDurationProgress(
  tasks: readonly AutomaticDurationProgressTask[]
): AutomaticDurationProgressController {
  const [progress, setProgress] = useState<AutomaticDurationProgress>(EMPTY_PROGRESS);

  const begin = useCallback((taskId: string) => {
    setProgress((current) => beginAutomaticDurationProgress(current, taskId, Date.now()));
  }, []);

  const cancel = useCallback((taskIds: string | readonly string[]) => {
    setProgress((current) => cancelAutomaticDurationProgress(current, taskIds));
  }, []);

  useEffect(() => {
    if (progress.size === 0) return;
    const settle = () =>
      setProgress((current) =>
        resolveAutomaticDurationProgress(current, { tasks, now: Date.now() })
      );
    settle();
    const oldestStart = Math.min(...progress.values());
    const remaining = oldestStart + AUTOMATIC_DURATION_PROGRESS_TIMEOUT_MS - Date.now();
    const timer = window.setTimeout(settle, Math.max(remaining, 0) + 50);
    return () => window.clearTimeout(timer);
  }, [progress, tasks]);

  return {
    isPending: useCallback((taskId: string) => progress.has(taskId), [progress]),
    begin,
    cancel
  };
}
