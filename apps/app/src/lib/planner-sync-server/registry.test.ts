import type { Task, TaskChange } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { SYNC_MUTATION_KINDS, type SyncMutation } from "../planner-sync-protocol";
import { SYNC_MUTATION_SCHEMA_FAMILIES } from "../planner-sync-protocol/registry";
import type { TaskMutationContext } from "./context";
import {
  dispatchSyncMutation,
  legacyReceiptMutationKind,
  SYNC_MUTATION_HANDLER_FAMILIES,
  SYNC_MUTATION_HANDLERS
} from "./registry";

const taskId = "22222222-2222-4222-8222-222222222222";

describe("sync mutation handler registry", () => {
  it("has one handler per protocol kind, in the protocol's families", () => {
    expect(Object.keys(SYNC_MUTATION_HANDLERS).sort()).toEqual([...SYNC_MUTATION_KINDS].sort());
    expect(
      Object.fromEntries(
        Object.entries(SYNC_MUTATION_HANDLER_FAMILIES).map(([family, handlers]) => [
          family,
          Object.keys(handlers)
        ])
      )
    ).toEqual(
      Object.fromEntries(
        Object.entries(SYNC_MUTATION_SCHEMA_FAMILIES).map(([family, schemas]) => [
          family,
          schemas.map((schema) => schema.shape.kind.value)
        ])
      )
    );
  });

  it("keeps the receipt kinds a rollback build's CHECK accepts", () => {
    expect(
      Object.fromEntries(SYNC_MUTATION_KINDS.map((kind) => [kind, legacyReceiptMutationKind(kind)]))
    ).toEqual({
      create: "create",
      patch: "patch",
      "set-completion": "set-completion",
      "correct-completed-timeline": "patch",
      place: "place",
      "assign-list": "patch",
      "set-labels": "patch",
      delete: "delete",
      "checklist-add": "patch",
      "checklist-reorder": "patch",
      "checklist-remove": "patch",
      "checklist-restore": "patch",
      "split-duration": "patch",
      "group-as-checklist": "patch"
    });
  });
});

describe("sync mutation dispatch targets", () => {
  it("pins each kind's target and its missing-task handling", () => {
    expect(
      Object.fromEntries(
        SYNC_MUTATION_KINDS.map((kind) => {
          const handler = SYNC_MUTATION_HANDLERS[kind];
          return [
            kind,
            handler.target === "active-task" && handler.whenMissing
              ? `${handler.target}, settles a missing task`
              : handler.target
          ];
        })
      )
    ).toEqual({
      create: "new-task",
      patch: "active-task",
      "set-completion": "active-task",
      "correct-completed-timeline": "active-task",
      place: "active-task",
      "assign-list": "active-task",
      "set-labels": "active-task",
      delete: "active-task, settles a missing task",
      "checklist-add": "active-task",
      "checklist-reorder": "active-task",
      "checklist-remove": "active-task",
      "checklist-restore": "active-task",
      "split-duration": "active-task",
      "group-as-checklist": "new-task"
    });
  });
});

describe("sync mutation dispatch", () => {
  function contextFor(input: { task: Task | null; latestChange: TaskChange | null }) {
    const storeResult = vi.fn<TaskMutationContext["storeResult"]>(async (result) => result);
    const context = {
      loadTask: vi.fn(async () => input.task),
      latestTaskChange: vi.fn(async () => input.latestChange),
      storeResult
    } as unknown as TaskMutationContext;
    return { context, storeResult };
  }
  const task = { id: taskId, revision: 5n, version: 2 } as Task;
  const deletion = { revision: 6n, taskId, changeKind: "delete" } as TaskChange;
  const mutation = (kind: "patch" | "delete", baseRevision: string | null) =>
    ({
      schemaVersion: 1,
      mutationId: "11111111-1111-4111-8111-111111111111",
      clientId: "33333333-3333-4333-8333-333333333333",
      clientSequence: "1",
      taskId,
      baseRevision,
      kind,
      ...(kind === "patch" ? { values: { title: "New" }, expected: { title: "Old" } } : {})
    }) as SyncMutation;

  it("rejects an edit without a base revision before reading the task", async () => {
    const { context } = contextFor({ task, latestChange: null });
    await expect(dispatchSyncMutation(context, mutation("patch", null))).resolves.toEqual({
      mutationId: "11111111-1111-4111-8111-111111111111",
      status: "rejected",
      reason: "invalid"
    });
    expect(context.loadTask).not.toHaveBeenCalled();
  });

  it("settles a missing task as deleted after a deletion and not-found otherwise", async () => {
    await expect(
      dispatchSyncMutation(
        contextFor({ task: null, latestChange: deletion }).context,
        mutation("patch", "4")
      )
    ).resolves.toMatchObject({
      status: "conflict",
      reason: "deleted",
      fields: [],
      serverTask: null
    });
    await expect(
      dispatchSyncMutation(
        contextFor({ task: null, latestChange: null }).context,
        mutation("patch", "4")
      )
    ).resolves.toMatchObject({ status: "rejected", reason: "not-found" });
  });

  it("answers a repeated Trash of a deleted task with the earlier deletion", async () => {
    await expect(
      dispatchSyncMutation(
        contextFor({ task: null, latestChange: deletion }).context,
        mutation("delete", "4")
      )
    ).resolves.toEqual({
      mutationId: "11111111-1111-4111-8111-111111111111",
      status: "applied",
      revision: "6"
    });
  });

  it("rejects a base revision above the task's own", async () => {
    await expect(
      dispatchSyncMutation(contextFor({ task, latestChange: null }).context, mutation("patch", "6"))
    ).resolves.toMatchObject({ status: "rejected", reason: "invalid" });
  });
});
