import { ApplicationError } from "@uredan/application";
import type { Task, TaskChange, TaskView } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { task as syncTask } from "../planner-replica-test-support";
import { syncMutationSchema, type SyncMutation } from "../planner-sync-protocol";
import type { TaskMutationContext } from "./context";
import { dispatchSyncMutation } from "./registry";

/**
 * `restore` (ADR 0055, "Task restore"; Track B step B4) through the registry's dispatch, with the
 * canonical application stubbed. `sync-trash-restore.integration.test.ts` runs it against
 * PostgreSQL.
 */

const taskId = "22222222-2222-4222-8222-222222222222";
const mutationId = "11111111-1111-4111-8111-111111111111";

function restore(baseRevision: string | null): SyncMutation {
  return syncMutationSchema.parse({
    schemaVersion: 1,
    mutationId,
    clientId: "55555555-5555-4555-8555-555555555555",
    clientSequence: "1",
    taskId,
    baseRevision,
    kind: "restore",
    task: syncTask({ id: taskId, title: "Draft the brief", revision: "8" })
  });
}

function view(revision: bigint, version: number): TaskView {
  return { id: taskId, title: "Draft the brief", revision, version } as unknown as TaskView;
}

function contextFor(input: {
  active?: Task | null;
  trashed?: TaskView | null;
  latestChange?: TaskChange | null;
  restore?: () => Promise<unknown>;
}) {
  let inTrash = input.trashed ?? null;
  let restored: TaskView | null = null;
  const restoreTask = vi.fn(
    input.restore ??
      (async () => {
        restored = inTrash ? view(inTrash.revision! + 1n, (inTrash.version ?? 0) + 1) : null;
        inTrash = null;
        return { task: restored };
      })
  );
  const canonicalConflict = vi.fn<TaskMutationContext["canonicalConflict"]>(async () => ({
    mutationId,
    status: "conflict",
    reason: "changed-field",
    fields: ["lifecycle"],
    serverTask: null
  }));
  const storeResult = vi.fn<TaskMutationContext["storeResult"]>(async (result) => result);
  const context = {
    transaction: {},
    ownerId: "66666666-6666-4666-8666-666666666666",
    canonical: { application: { restore: restoreTask }, principal: { ownerId: "owner" } },
    advanced: { application: {}, principal: {} },
    loadTask: vi.fn(async () => input.active ?? null),
    latestTaskChange: vi.fn(async () => input.latestChange ?? null),
    currentTaskView: vi.fn(async (includeTrash?: boolean) =>
      includeTrash ? (inTrash ?? restored) : restored
    ),
    currentSyncTask: vi.fn(async () => null),
    canonicalConflict,
    storeResult
  } as unknown as TaskMutationContext;
  return { context, restoreTask, canonicalConflict, storeResult };
}

const trashChange = { changeKind: "delete", revision: 8n } as unknown as TaskChange;

describe("restore (ADR 0055, Task restore)", () => {
  it("restores the task in Trash at its current version, read on the server", async () => {
    const { context, restoreTask } = contextFor({
      trashed: view(8n, 4),
      latestChange: trashChange
    });
    await expect(dispatchSyncMutation(context, restore("8"))).resolves.toEqual({
      mutationId,
      status: "applied",
      revision: "9"
    });
    expect(restoreTask).toHaveBeenCalledWith(
      { ownerId: "owner" },
      { mutationId, taskId, expectedVersion: 4 }
    );
  });

  it("restores from a base below the Trash change, as after a delete still being sent", async () => {
    const { context, restoreTask } = contextFor({
      trashed: view(8n, 4),
      latestChange: trashChange
    });
    await expect(dispatchSyncMutation(context, restore("6"))).resolves.toMatchObject({
      status: "applied"
    });
    expect(restoreTask).toHaveBeenCalledTimes(1);
  });

  it("applies a restore of an active task as a no-op at its revision", async () => {
    const { context, restoreTask } = contextFor({
      active: { id: taskId, revision: 10n, version: 6 } as unknown as Task
    });
    await expect(dispatchSyncMutation(context, restore("8"))).resolves.toEqual({
      mutationId,
      status: "applied",
      revision: "10"
    });
    expect(restoreTask).not.toHaveBeenCalled();
  });

  it("answers a task deleted forever with the shared deleted conflict", async () => {
    const { context, restoreTask } = contextFor({ latestChange: trashChange });
    await expect(dispatchSyncMutation(context, restore("8"))).resolves.toEqual({
      mutationId,
      status: "conflict",
      reason: "deleted",
      fields: [],
      serverTask: null
    });
    expect(restoreTask).not.toHaveBeenCalled();
  });

  it("answers a task the server never had as not-found", async () => {
    const { context } = contextFor({});
    await expect(dispatchSyncMutation(context, restore("8"))).resolves.toEqual({
      mutationId,
      status: "rejected",
      reason: "not-found"
    });
  });

  it("refuses a base above the Trash change, from a restored history", async () => {
    const { context, restoreTask } = contextFor({
      trashed: view(8n, 4),
      latestChange: trashChange
    });
    await expect(dispatchSyncMutation(context, restore("9"))).resolves.toEqual({
      mutationId,
      status: "rejected",
      reason: "invalid"
    });
    expect(restoreTask).not.toHaveBeenCalled();
  });

  it("refuses a restore with no base", async () => {
    const { context } = contextFor({ trashed: view(8n, 4), latestChange: trashChange });
    await expect(dispatchSyncMutation(context, restore(null))).resolves.toMatchObject({
      status: "rejected",
      reason: "invalid"
    });
  });

  it("maps a canonical failure through canonicalConflict, on lifecycle", async () => {
    const error = new ApplicationError("CONFLICT", "Stubbed failure.");
    const { context, canonicalConflict } = contextFor({
      trashed: view(8n, 4),
      latestChange: trashChange,
      restore: async () => {
        throw error;
      }
    });
    await expect(dispatchSyncMutation(context, restore("8"))).resolves.toMatchObject({
      status: "conflict",
      fields: ["lifecycle"]
    });
    expect(canonicalConflict).toHaveBeenCalledWith(error, ["lifecycle"]);
  });

  it("rethrows a failure the mapping does not settle", async () => {
    const error = new ApplicationError("UNAVAILABLE", "Stubbed failure.");
    const { context, canonicalConflict } = contextFor({
      trashed: view(8n, 4),
      latestChange: trashChange,
      restore: async () => {
        throw error;
      }
    });
    canonicalConflict.mockResolvedValueOnce(null);
    await expect(dispatchSyncMutation(context, restore("8"))).rejects.toBe(error);
  });

  it("refuses a restore whose task snapshot is another task's", () => {
    expect(() =>
      syncMutationSchema.parse({
        ...restore("8"),
        task: syncTask({ id: "99999999-9999-4999-8999-999999999999" })
      })
    ).toThrow();
  });
});
