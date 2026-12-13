import { ApplicationError, readCatalogConflict } from "@uredan/application";
import { createTaskListRepository, TaskListConflictError, TaskNotFoundError } from "@uredan/db";
import type { z } from "zod";

import type {
  listCreateMutationSchema,
  listMoveMutationSchema,
  listSetArchivedMutationSchema,
  listUpdateMutationSchema
} from "../planner-sync-protocol/entities";
import type { SyncEntityMutation, SyncMutationResult } from "../planner-sync-protocol";
import type { EntityMutationContext, SyncEntityMutationHandlers } from "./context";
import { conflictResult, rejectedResult, type AppliedMutationResult } from "./results";

/**
 * The List family (ADR 0055, Track B step B1). Each kind calls exactly one canonical
 * capability that MCP also exposes, so the server checks names, tokens, the hierarchy, and the
 * field-level expected values there, and a sync write produces the same change rows as an MCP
 * write.
 *
 * Outcomes follow "Merge and conflict rules":
 * - an ID that is already taken is `already-exists`;
 * - a field holding neither its expected nor its attempted value is `changed-field` on it;
 * - an archived parent is `changed-field` on `parentListId`, like any archived reference;
 * - a missing or foreign parent, a cycle, or a fifth level is `rejected/invalid`;
 * - a List that never existed for the owner is `rejected/not-found` (a removed one is settled
 *   as `deleted` before the handler runs).
 * Entity conflicts carry no server task: the List's current state reaches the client as entity
 * changes.
 */

type ListCreateMutation = z.infer<typeof listCreateMutationSchema>;
type ListUpdateMutation = z.infer<typeof listUpdateMutationSchema>;
type ListMoveMutation = z.infer<typeof listMoveMutationSchema>;
type ListSetArchivedMutation = z.infer<typeof listSetArchivedMutationSchema>;

/** The List's latest change, as the applied result's revision; null for a List older than the log. */
async function applied(
  context: EntityMutationContext,
  mutationId: string
): Promise<SyncMutationResult> {
  const latest = await context.latestEntityChange();
  const result: AppliedMutationResult = {
    mutationId,
    status: "applied",
    revision: latest === null ? null : latest.revision.toString()
  };
  return context.storeResult(result);
}

/**
 * Settles a canonical List error, or returns null for an error that is not a known outcome and
 * must propagate. `fields` names what a plain conflict, without a catalog reason, is about.
 */
function settleListError(
  context: EntityMutationContext,
  mutationId: string,
  error: unknown,
  fields: string[]
): Promise<SyncMutationResult> | null {
  const catalog = readCatalogConflict(error);
  if (catalog) {
    switch (catalog.reason) {
      case "already-exists":
        return context.storeResult(conflictResult(mutationId, "already-exists", [], null));
      case "changed-field":
        return context.storeResult(
          conflictResult(mutationId, "changed-field", catalog.fields, null)
        );
      case "reference-archived":
        return context.storeResult(
          conflictResult(mutationId, "changed-field", catalog.fields, null)
        );
      case "reference-missing":
      case "invalid-hierarchy":
        return context.storeResult(rejectedResult(mutationId, "invalid"));
    }
  }
  if (error instanceof ApplicationError) {
    if (error.code === "INVALID_INPUT") {
      return context.storeResult(rejectedResult(mutationId, "invalid"));
    }
    if (error.code === "NOT_FOUND") {
      return context.storeResult(rejectedResult(mutationId, "not-found"));
    }
    if (error.code === "CONFLICT") {
      return context.storeResult(conflictResult(mutationId, "changed-field", fields, null));
    }
    return null;
  }
  // Repository errors that reach the handler without an application wrapper.
  if (error instanceof TaskNotFoundError) {
    return context.storeResult(rejectedResult(mutationId, "not-found"));
  }
  if (error instanceof TaskListConflictError) {
    return context.storeResult(conflictResult(mutationId, "changed-field", fields, null));
  }
  return null;
}

async function settle(
  context: EntityMutationContext,
  mutation: SyncEntityMutation,
  fields: string[],
  write: () => Promise<unknown>
): Promise<SyncMutationResult> {
  try {
    await write();
  } catch (error) {
    const settled = settleListError(context, mutation.mutationId, error, fields);
    if (settled) return settled;
    throw error;
  }
  return applied(context, mutation.mutationId);
}

export const listEntityMutationHandlers: SyncEntityMutationHandlers = {
  "list-create": {
    target: "entity",
    creates: true,
    apply(context, raw) {
      const mutation = raw as unknown as ListCreateMutation;
      const { canonical } = context;
      return settle(context, raw, ["list"], () =>
        canonical.application.createListV5(canonical.principal, {
          mutationId: mutation.mutationId,
          listId: mutation.entityId,
          name: mutation.list.name,
          icon: mutation.list.icon,
          colorToken: mutation.list.colorToken,
          parentListId: mutation.list.parentListId
        })
      );
    }
  },
  "list-update": {
    target: "entity",
    creates: false,
    apply(context, raw) {
      const mutation = raw as unknown as ListUpdateMutation;
      const { canonical } = context;
      return settle(context, raw, Object.keys(mutation.values), () =>
        canonical.application.updateListV5(canonical.principal, {
          mutationId: mutation.mutationId,
          listId: mutation.entityId,
          values: mutation.values,
          expected: mutation.expected
        })
      );
    }
  },
  "list-move": {
    target: "entity",
    creates: false,
    apply(context, raw) {
      const mutation = raw as unknown as ListMoveMutation;
      const { canonical } = context;
      return settle(context, raw, ["parentListId", "sortKey"], () =>
        canonical.application.moveList(canonical.principal, {
          mutationId: mutation.mutationId,
          listId: mutation.entityId,
          parentListId: mutation.parentListId,
          afterId: mutation.afterId,
          beforeId: mutation.beforeId
        })
      );
    }
  },
  "list-set-archived": {
    target: "entity",
    creates: false,
    async apply(context, raw) {
      const mutation = raw as unknown as ListSetArchivedMutation;
      const { canonical } = context;
      // The later accepted archive or restore wins: the version is the current one, read under
      // the owner lock, not the browser's. Setting the state the List already has changes
      // nothing and is applied.
      const current = await createTaskListRepository(context.transaction).getById(
        context.ownerId,
        mutation.entityId
      );
      if (!current) {
        return context.storeResult(rejectedResult(mutation.mutationId, "not-found"));
      }
      const input = {
        mutationId: mutation.mutationId,
        listId: mutation.entityId,
        expectedVersion: current.version
      };
      return settle(context, raw, ["archivedAt"], () =>
        mutation.archived
          ? canonical.application.archiveListV4(canonical.principal, input)
          : canonical.application.restoreListV4(canonical.principal, input)
      );
    }
  }
};
