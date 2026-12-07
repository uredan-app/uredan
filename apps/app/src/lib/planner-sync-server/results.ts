import type { Task } from "@uredan/db";

import { serializeSyncTask } from "../planner-server";
import type { SyncMutation, SyncMutationResult, SyncTask } from "../planner-sync-protocol";

/** Outcome builders shared by every mutation family and the receipt layer. */

export type AppliedMutationResult = {
  mutationId: string;
  status: "applied";
  revision: string | null;
};
export type ConflictMutationResult = Extract<SyncMutationResult, { status: "conflict" }>;
export type RejectedMutationResult = Extract<SyncMutationResult, { status: "rejected" }>;
export type PersistedMutationResult =
  AppliedMutationResult | ConflictMutationResult | RejectedMutationResult;

export function mutationBaseIsValid(mutation: SyncMutation, task: Task): boolean {
  if (mutation.kind === "create" || mutation.baseRevision === null) return false;
  return BigInt(mutation.baseRevision) <= requireTaskRevision(task);
}

export function requireTaskRevision(task: Task): bigint {
  if (task.revision === null) {
    throw new Error("Task sync metadata was not reconciled before synchronization.");
  }
  return task.revision;
}

export function appliedResult(mutationId: string, revision: bigint): AppliedMutationResult {
  return {
    mutationId,
    status: "applied",
    revision: revision.toString()
  };
}

export function rejectedResult(
  mutationId: string,
  reason: RejectedMutationResult["reason"]
): RejectedMutationResult {
  return {
    mutationId,
    status: "rejected",
    reason
  };
}

export function conflictResult(
  mutationId: string,
  reason: ConflictMutationResult["reason"],
  fields: string[],
  serverTask: Task | null
): ConflictMutationResult {
  return {
    mutationId,
    status: "conflict",
    reason,
    fields,
    serverTask: serverTask ? serializeSyncTask(serverTask) : null
  };
}

export function metadataConflictResult(
  mutationId: string,
  reason: ConflictMutationResult["reason"],
  fields: string[],
  serverTask: SyncTask | null
): ConflictMutationResult {
  return {
    mutationId,
    status: "conflict",
    reason,
    fields,
    serverTask
  };
}
