import type { Task } from "@uredan/db";

import type { SyncMutation, SyncMutationResult } from "../planner-sync-protocol";
import { captureMutationHandlers } from "./capture";
import type {
  LegacyReceiptMutationKind,
  SyncMutationHandler,
  SyncMutationHandlers,
  TaskMutationContext
} from "./context";
import { fieldMutationHandlers } from "./fields";
import { labelMutationHandlers } from "./labels";
import { listLabelMutationHandlers } from "./list-labels";
import { organizationMutationHandlers } from "./organization";
import { placementMutationHandlers } from "./placement";
import { conflictResult, mutationBaseIsValid, rejectedResult } from "./results";
import { statusMutationHandlers } from "./status";
import { trashMutationHandlers } from "./trash";

/**
 * The one registry of sync mutation handlers, keyed by kind. Each family
 * module owns its kinds, with the same family names as the protocol registry;
 * a kind without a handler fails to compile.
 */
export const SYNC_MUTATION_HANDLER_FAMILIES = {
  capture: captureMutationHandlers,
  fields: fieldMutationHandlers,
  placement: placementMutationHandlers,
  organization: organizationMutationHandlers,
  labels: labelMutationHandlers,
  trash: trashMutationHandlers,
  status: statusMutationHandlers,
  listLabels: listLabelMutationHandlers
} as const;

export const SYNC_MUTATION_HANDLERS: SyncMutationHandlers<SyncMutation["kind"]> = {
  ...captureMutationHandlers,
  ...fieldMutationHandlers,
  ...placementMutationHandlers,
  ...organizationMutationHandlers,
  ...labelMutationHandlers,
  ...trashMutationHandlers,
  ...statusMutationHandlers,
  ...listLabelMutationHandlers
};

export function legacyReceiptMutationKind(kind: SyncMutation["kind"]): LegacyReceiptMutationKind {
  return SYNC_MUTATION_HANDLERS[kind].legacyReceiptKind;
}

/**
 * Settles one validated mutation inside its owner-locked transaction. A
 * handler that edits an existing task runs after the shared checks: a base
 * revision is required, a task that is no longer active is `deleted` (after a
 * recorded deletion) or `not-found`, and a base above the task's revision is
 * invalid, which is how a queued edit based on a restored history is caught.
 */
export async function dispatchSyncMutation(
  context: TaskMutationContext,
  mutation: SyncMutation
): Promise<SyncMutationResult> {
  // Each handler accepts its own kind; the registry is keyed by that kind.
  const handler = SYNC_MUTATION_HANDLERS[mutation.kind] as SyncMutationHandler<
    SyncMutation["kind"]
  >;
  if (handler.target === "new-task") return handler.apply(context, mutation);

  if (mutation.baseRevision === null) {
    return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
  }

  const current: Task | null = await context.loadTask(true);
  if (!current) {
    const deletion = await context.latestTaskChange();
    const settled = await handler.whenMissing?.(context, mutation, deletion);
    if (settled) return settled;
    return context.storeResult(
      deletion?.changeKind === "delete"
        ? conflictResult(mutation.mutationId, "deleted", [], null)
        : rejectedResult(mutation.mutationId, "not-found")
    );
  }

  if (!mutationBaseIsValid(mutation, current)) {
    return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
  }

  return handler.apply(context, mutation, current);
}
