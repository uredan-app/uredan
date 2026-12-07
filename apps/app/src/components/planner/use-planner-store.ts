"use client";

import {
  beginPlannerMutation,
  confirmPlannerMutation,
  createPlannerMutationQueue,
  createPlannerMutationState,
  failPlannerMutation,
  materializePlannerMutations,
  resolvePlannerTaskId,
  type PlannerMutationState,
  type PlannerOptimisticChange
} from "@/lib/planner-mutations";
import type { PlannerTask } from "@/lib/planner";
import { useCallback, useMemo, useRef, useState } from "react";

import type { TaskGroups } from "./planner-core";

export function usePlannerStore(initialTasks: PlannerTask[], initialDates: string[]) {
  const [mutationState, setMutationStateValue] = useState<PlannerMutationState>(() =>
    createPlannerMutationState(initialTasks, initialDates)
  );
  const mutationStateRef = useRef(mutationState);
  const materializedGroups = useMemo(
    () => materializePlannerMutations(mutationState),
    [mutationState]
  );
  const [dragGroups, setDragGroupsValue] = useState<TaskGroups | null>(null);
  const [keyboardDragActive, setKeyboardDragActive] = useState(false);
  const dragGroupsRef = useRef<TaskGroups | null>(null);
  const groups = dragGroups ?? materializedGroups;
  const groupsRef = useRef(groups);
  const dragSnapshotRef = useRef<TaskGroups | null>(null);
  const mutationCounterRef = useRef(0);
  const mutationRevisionRef = useRef(0);
  const resolvedTaskIdsRef = useRef(new Map<string, string>());
  const [resolvedTaskIds, setResolvedTaskIds] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  );
  const enqueueMutationRef = useRef(createPlannerMutationQueue());
  /**
   * Set while the replica is the read model (LF-37). Confirming a command then writes its
   * canonical online results into the replica, and only afterwards drops the in-flight layer;
   * nothing is folded into memory, so no second read model outlives the command.
   */
  const canonicalTaskSinkRef = useRef<((tasks: PlannerTask[]) => Promise<void>) | null>(null);

  const setMutationState = useCallback(
    (next: PlannerMutationState | ((current: PlannerMutationState) => PlannerMutationState)) => {
      const resolved = typeof next === "function" ? next(mutationStateRef.current) : next;
      mutationStateRef.current = resolved;
      if (!dragGroupsRef.current) {
        groupsRef.current = materializePlannerMutations(resolved);
      }
      setMutationStateValue(resolved);
    },
    []
  );

  const setDragGroups = useCallback(
    (next: TaskGroups | null | ((current: TaskGroups) => TaskGroups)) => {
      const current = dragGroupsRef.current ?? groupsRef.current;
      const resolved = typeof next === "function" ? next(current) : next;
      dragGroupsRef.current = resolved;
      groupsRef.current = resolved ?? materializePlannerMutations(mutationStateRef.current);
      setDragGroupsValue(resolved);
    },
    []
  );

  const beginMutation = useCallback(
    (change: PlannerOptimisticChange, keys: string[]): number => {
      const id = ++mutationCounterRef.current;
      mutationRevisionRef.current += 1;
      setMutationState((current) =>
        beginPlannerMutation(current, { id, keys: Array.from(new Set(keys)), change })
      );
      return id;
    },
    [setMutationState]
  );

  const confirmMutation = useCallback(
    (id: number, tasks: PlannerTask[] = []) => {
      mutationRevisionRef.current += 1;
      const sink = canonicalTaskSinkRef.current;
      if (!sink) {
        setMutationState((current) => confirmPlannerMutation(current, id, tasks));
        return;
      }
      // Local commands already committed to the replica; canonical results are written now.
      void sink(tasks)
        .catch(() => undefined)
        .finally(() => setMutationState((current) => failPlannerMutation(current, id)));
    },
    [setMutationState]
  );

  const failMutation = useCallback(
    (id: number) => {
      mutationRevisionRef.current += 1;
      setMutationState((current) => failPlannerMutation(current, id));
    },
    [setMutationState]
  );

  const resolveTaskId = useCallback(
    (taskId: string): string => resolvePlannerTaskId(taskId, resolvedTaskIdsRef.current),
    []
  );

  return {
    beginMutation,
    canonicalTaskSinkRef,
    confirmMutation,
    dragGroupsRef,
    dragSnapshotRef,
    enqueueMutationRef,
    failMutation,
    groups,
    groupsRef,
    keyboardDragActive,
    materializedGroups,
    mutationRevisionRef,
    mutationState,
    mutationStateRef,
    resolveTaskId,
    resolvedTaskIds,
    resolvedTaskIdsRef,
    setDragGroups,
    setKeyboardDragActive,
    setMutationState,
    setResolvedTaskIds
  };
}
