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
      setMutationState((current) => confirmPlannerMutation(current, id, tasks));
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
