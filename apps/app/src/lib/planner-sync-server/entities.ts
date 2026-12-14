import { ApplicationError, readCatalogConflict } from "@uredan/application";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskSavedViewRepository,
  TaskListConflictError,
  TaskNotFoundError
} from "@uredan/db";
import type { z } from "zod";

import type {
  labelCreateMutationSchema,
  labelMoveMutationSchema,
  labelSetArchivedMutationSchema,
  labelUpdateMutationSchema,
  listCreateMutationSchema,
  listMoveMutationSchema,
  listSetArchivedMutationSchema,
  listUpdateMutationSchema,
  savedViewCreateMutationSchema,
  savedViewMoveMutationSchema,
  savedViewSetArchivedMutationSchema,
  savedViewUpdateMutationSchema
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
      case "limit-reached":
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
  if (error instanceof TaskNotFoundError || error instanceof AdvancedEntityNotFoundError) {
    return context.storeResult(rejectedResult(mutationId, "not-found"));
  }
  if (error instanceof TaskListConflictError || error instanceof AdvancedEntityConflictError) {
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

/**
 * The label family (ADR 0055, Track B step B2). A global label calls `labels.apply_v2` and a
 * List-scoped one `list_labels.apply_v2`, the capabilities MCP exposes, so the server checks
 * names, tokens, the 500-label bound, and the field-level expected values there. Archive and
 * restore call v1 `labels.apply` and `list_labels.apply` with the version read under the owner
 * lock. Outcomes follow the List family's, plus:
 * - a name another label uses is `already-exists`, like a taken ID;
 * - a full scope is `rejected/invalid`;
 * - an archived List is `changed-field` on `listId`, and a missing or foreign one is
 *   `rejected/invalid`;
 * - a label that never existed for the owner, including another owner's, is
 *   `rejected/not-found` (a removed one is settled as `deleted` before the handler runs).
 */

type LabelCreateMutation = z.infer<typeof labelCreateMutationSchema>;
type LabelUpdateMutation = z.infer<typeof labelUpdateMutationSchema>;
type LabelMoveMutation = z.infer<typeof labelMoveMutationSchema>;
type LabelSetArchivedMutation = z.infer<typeof labelSetArchivedMutationSchema>;

type LabelCommandV2 =
  | {
      kind: "create";
      idempotencyKey: string;
      id: string;
      name: string;
      colorToken: string;
      icon: string | null;
    }
  | {
      kind: "update";
      idempotencyKey: string;
      labelId: string;
      values: Record<string, unknown>;
      expected: Record<string, unknown>;
    }
  | {
      kind: "move";
      idempotencyKey: string;
      labelId: string;
      afterId: string | null;
      beforeId: string | null;
    };

/** One v2 command against the global catalog (`listId` null) or that List's labels. */
function applyLabelV2(
  context: EntityMutationContext,
  listId: string | null,
  command: LabelCommandV2
) {
  const { advanced } = context;
  return listId === null
    ? advanced.application.applyLabelV2(advanced.principal, { command })
    : advanced.application.applyListLabelV2(advanced.principal, { listId, command });
}

/** The owner's label the mutation addresses, read under the owner lock, or null. */
function currentLabel(context: EntityMutationContext, labelId: string) {
  return createTaskLabelRepository(context.transaction).getById(context.ownerId, labelId);
}

export const labelEntityMutationHandlers: SyncEntityMutationHandlers = {
  "label-create": {
    target: "entity",
    creates: true,
    apply(context, raw) {
      const mutation = raw as unknown as LabelCreateMutation;
      return settle(context, raw, ["label"], () =>
        applyLabelV2(context, mutation.label.listId, {
          kind: "create",
          idempotencyKey: mutation.mutationId,
          id: mutation.entityId,
          name: mutation.label.name,
          colorToken: mutation.label.colorToken,
          icon: mutation.label.icon
        })
      );
    }
  },
  "label-update": {
    target: "entity",
    creates: false,
    async apply(context, raw) {
      const mutation = raw as unknown as LabelUpdateMutation;
      const current = await currentLabel(context, mutation.entityId);
      if (!current) return context.storeResult(rejectedResult(mutation.mutationId, "not-found"));
      return settle(context, raw, Object.keys(mutation.values), () =>
        applyLabelV2(context, current.listId, {
          kind: "update",
          idempotencyKey: mutation.mutationId,
          labelId: mutation.entityId,
          values: mutation.values,
          expected: mutation.expected
        })
      );
    }
  },
  "label-move": {
    target: "entity",
    creates: false,
    async apply(context, raw) {
      const mutation = raw as unknown as LabelMoveMutation;
      const current = await currentLabel(context, mutation.entityId);
      if (!current) return context.storeResult(rejectedResult(mutation.mutationId, "not-found"));
      return settle(context, raw, ["sortKey"], () =>
        applyLabelV2(context, current.listId, {
          kind: "move",
          idempotencyKey: mutation.mutationId,
          labelId: mutation.entityId,
          afterId: mutation.afterId,
          beforeId: mutation.beforeId
        })
      );
    }
  },
  "label-set-archived": {
    target: "entity",
    creates: false,
    async apply(context, raw) {
      const mutation = raw as unknown as LabelSetArchivedMutation;
      const { advanced } = context;
      // The later accepted archive or restore wins: the version is the current one, read under
      // the owner lock, not the browser's. Setting the state the label already has changes
      // nothing and is applied.
      const current = await currentLabel(context, mutation.entityId);
      if (!current) return context.storeResult(rejectedResult(mutation.mutationId, "not-found"));
      if (current.listId !== null) {
        const list = await createTaskListRepository(context.transaction).getById(
          context.ownerId,
          current.listId
        );
        if (!list) return context.storeResult(rejectedResult(mutation.mutationId, "invalid"));
        if (list.archivedAt !== null) {
          return context.storeResult(
            conflictResult(mutation.mutationId, "changed-field", ["listId"], null)
          );
        }
      }
      if ((current.archivedAt !== null) === mutation.archived) {
        return applied(context, mutation.mutationId);
      }
      const command = {
        kind: mutation.archived ? ("archive" as const) : ("restore" as const),
        idempotencyKey: mutation.mutationId,
        labelId: mutation.entityId,
        expectedVersion: current.version
      };
      return settle(context, raw, ["archivedAt"], () =>
        current.listId === null
          ? advanced.application.applyLabel(advanced.principal, { command })
          : advanced.application.applyListLabel(advanced.principal, {
              listId: current.listId,
              command
            })
      );
    }
  }
};

/**
 * The saved-view family (ADR 0055, Track B step B3). Create, update, and move call
 * `saved_views.apply_v2`, and archive and restore call v1 `saved_views.apply` at the current
 * version, as the label family does, so MCP and sync writes share one capability. Outcomes follow
 * the List family's: a taken ID or name is `already-exists`; a field holding neither its expected
 * nor its attempted value is `changed-field`; a List or label the definition names that the owner
 * does not have, an invalid definition, or a full catalog is `rejected/invalid`; a view that never
 * existed for the owner is `rejected/not-found`.
 */

type SavedViewCreateMutation = z.infer<typeof savedViewCreateMutationSchema>;
type SavedViewUpdateMutation = z.infer<typeof savedViewUpdateMutationSchema>;
type SavedViewMoveMutation = z.infer<typeof savedViewMoveMutationSchema>;
type SavedViewSetArchivedMutation = z.infer<typeof savedViewSetArchivedMutationSchema>;

function applySavedViewV2(context: EntityMutationContext, command: Record<string, unknown>) {
  const { advanced } = context;
  return advanced.application.applySavedViewV2(advanced.principal, { command });
}

export const savedViewEntityMutationHandlers: SyncEntityMutationHandlers = {
  "saved-view-create": {
    target: "entity",
    creates: true,
    apply(context, raw) {
      const mutation = raw as unknown as SavedViewCreateMutation;
      return settle(context, raw, ["view"], () =>
        applySavedViewV2(context, {
          kind: "create",
          idempotencyKey: mutation.mutationId,
          id: mutation.entityId,
          name: mutation.view.name,
          definition: mutation.view.definition
        })
      );
    }
  },
  "saved-view-update": {
    target: "entity",
    creates: false,
    apply(context, raw) {
      const mutation = raw as unknown as SavedViewUpdateMutation;
      return settle(context, raw, Object.keys(mutation.values), () =>
        applySavedViewV2(context, {
          kind: "update",
          idempotencyKey: mutation.mutationId,
          viewId: mutation.entityId,
          values: mutation.values,
          expected: mutation.expected
        })
      );
    }
  },
  "saved-view-move": {
    target: "entity",
    creates: false,
    apply(context, raw) {
      const mutation = raw as unknown as SavedViewMoveMutation;
      return settle(context, raw, ["sortKey"], () =>
        applySavedViewV2(context, {
          kind: "move",
          idempotencyKey: mutation.mutationId,
          viewId: mutation.entityId,
          afterId: mutation.afterId,
          beforeId: mutation.beforeId
        })
      );
    }
  },
  "saved-view-set-archived": {
    target: "entity",
    creates: false,
    async apply(context, raw) {
      const mutation = raw as unknown as SavedViewSetArchivedMutation;
      const { advanced } = context;
      // The later accepted archive or restore wins: the version is the current one, read under
      // the owner lock, not the browser's. Setting the state the view already has is applied.
      const current = await createTaskSavedViewRepository(context.transaction).getById(
        context.ownerId,
        mutation.entityId
      );
      if (!current) return context.storeResult(rejectedResult(mutation.mutationId, "not-found"));
      if ((current.archivedAt !== null) === mutation.archived) {
        return applied(context, mutation.mutationId);
      }
      return settle(context, raw, ["archivedAt"], () =>
        advanced.application.applySavedView(advanced.principal, {
          command: {
            kind: mutation.archived ? "archive" : "restore",
            idempotencyKey: mutation.mutationId,
            viewId: mutation.entityId,
            expectedVersion: current.version
          }
        })
      );
    }
  }
};
