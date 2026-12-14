import type { Task } from "@uredan/db";

import type {
  SyncEntityMutation,
  SyncMutation,
  SyncMutationResult
} from "../planner-sync-protocol";
import { attachmentMutationHandlers } from "./attachments";
import { captureMutationHandlers } from "./capture";
import { checklistMutationHandlers } from "./checklists";
import type {
  EntityMutationContext,
  LegacyReceiptMutationKind,
  SyncEntityMutationHandlers,
  SyncMutationHandler,
  SyncMutationHandlers,
  TaskMutationContext
} from "./context";
import {
  labelEntityMutationHandlers,
  listEntityMutationHandlers,
  savedViewEntityMutationHandlers
} from "./entities";
import { fieldMutationHandlers } from "./fields";
import { labelMutationHandlers } from "./labels";
import { listLabelMutationHandlers } from "./list-labels";
import { organizationMutationHandlers } from "./organization";
import { organizationOrderMutationHandlers } from "./organization-order";
import { placementMutationHandlers } from "./placement";
import { conflictResult, mutationBaseIsValid, rejectedResult } from "./results";
import { statusMutationHandlers } from "./status";
import { restoreMutationHandlers, trashMutationHandlers } from "./trash";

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
  listLabels: listLabelMutationHandlers,
  checklists: checklistMutationHandlers,
  attachments: attachmentMutationHandlers,
  restore: restoreMutationHandlers,
  organizationOrder: organizationOrderMutationHandlers
} as const;

export const SYNC_MUTATION_HANDLERS: SyncMutationHandlers<SyncMutation["kind"]> = {
  ...captureMutationHandlers,
  ...fieldMutationHandlers,
  ...placementMutationHandlers,
  ...organizationMutationHandlers,
  ...labelMutationHandlers,
  ...trashMutationHandlers,
  ...statusMutationHandlers,
  ...listLabelMutationHandlers,
  ...checklistMutationHandlers,
  ...attachmentMutationHandlers,
  ...restoreMutationHandlers,
  ...organizationOrderMutationHandlers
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

/**
 * The registry of entity-addressed handlers (ADR 0055), by family, with the same family names
 * as the protocol's entity registry. Track B registers the catalog family.
 */
export const SYNC_ENTITY_MUTATION_HANDLER_FAMILIES: Readonly<
  Record<string, SyncEntityMutationHandlers>
> = {
  // Track B step B1 (ADR 0055): Lists.
  lists: listEntityMutationHandlers,
  // Track B step B2 (ADR 0055): global and List-scoped labels.
  labels: labelEntityMutationHandlers,
  // Track B step B3 (ADR 0055): saved views.
  savedViews: savedViewEntityMutationHandlers
};

export const SYNC_ENTITY_MUTATION_HANDLERS: SyncEntityMutationHandlers = Object.assign(
  {},
  ...Object.values(SYNC_ENTITY_MUTATION_HANDLER_FAMILIES)
);

/**
 * Settles one validated entity mutation inside its owner-locked transaction (ADR 0055,
 * "Merge and conflict rules"). An entity ID is final: a create naming a removed entity is
 * `already-exists`. Any other kind needs a base revision; a removed entity wins as a `deleted`
 * conflict, and a base above the entity's latest change came from a restored history and is
 * invalid. The handler then applies its own rules.
 */
export async function dispatchSyncEntityMutation(
  context: EntityMutationContext,
  mutation: SyncEntityMutation,
  handlers: SyncEntityMutationHandlers = SYNC_ENTITY_MUTATION_HANDLERS
): Promise<SyncMutationResult> {
  const handler = Object.hasOwn(handlers, mutation.kind) ? handlers[mutation.kind] : undefined;
  // A parsed kind always has a handler; the registry tests keep the two registries aligned.
  if (!handler) return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));

  const latest = await context.latestEntityChange();
  if (handler.creates) {
    if (latest?.changeKind === "delete") {
      return context.storeResult(conflictResult(mutation.mutationId, "already-exists", [], null));
    }
    return handler.apply(context, mutation);
  }

  if (mutation.baseRevision === null) {
    return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
  }
  if (latest?.changeKind === "delete") {
    return context.storeResult(conflictResult(mutation.mutationId, "deleted", [], null));
  }
  if (BigInt(mutation.baseRevision) > (latest?.revision ?? 0n)) {
    return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
  }
  return handler.apply(context, mutation);
}
