import { ApplicationError } from "@uredan/application";
import type { Task, TaskChange } from "@uredan/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { syncMutationSchema, type SyncMutation } from "../planner-sync-protocol";
import type { TaskMutationContext } from "./context";
import { SYNC_MUTATION_HANDLERS } from "./registry";

const repository = vi.hoisted(() => ({
  get: vi.fn(),
  fileState: vi.fn(),
  enqueueCleanup: vi.fn()
}));
vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskAttachmentRepository: vi.fn(() => repository),
  taskAttachmentFileState: repository.fileState,
  enqueueTaskAttachmentCleanup: repository.enqueueCleanup
}));

/**
 * The attachment handlers (ADR 0056, "Upload queue") with a stub canonical application. The
 * PostgreSQL suite `sync-attachment-mutations.integration.test.ts` covers them end to end.
 */

const taskId = "22222222-2222-4222-8222-222222222222";
const otherTaskId = "33333333-3333-4333-8333-333333333333";
const attachmentId = "44444444-4444-4444-8444-444444444444";
const current = { id: taskId, revision: 5n, version: 3 } as unknown as Task;

function mutation(kind: string, fields: Record<string, unknown>): SyncMutation {
  return syncMutationSchema.parse({
    schemaVersion: 1,
    mutationId: "11111111-1111-4111-8111-111111111111",
    clientId: "55555555-5555-4555-8555-555555555555",
    clientSequence: "1",
    taskId,
    baseRevision: "5",
    kind,
    ...fields
  });
}

const add = (pathname: string | null) =>
  mutation("add-attachment", {
    attachmentId,
    filename: "receipt.png",
    contentType: "image/png",
    sizeBytes: 2048,
    sha256: "0123456789abcdef".repeat(4),
    pathname
  });
const remove = mutation("remove-attachment", { attachmentId });

function contextFor(view: { revision: bigint } | null = { revision: 9n }) {
  const application = { addAttachmentV2: vi.fn(), removeAttachmentV2: vi.fn() };
  const settled = {
    mutationId: "settled",
    status: "rejected" as const,
    reason: "invalid" as const
  };
  const canonicalConflict = vi.fn<TaskMutationContext["canonicalConflict"]>(async () => settled);
  const storeResult = vi.fn<TaskMutationContext["storeResult"]>(async (result) => result);
  const context = {
    transaction: {},
    ownerId: "66666666-6666-4666-8666-666666666666",
    canonical: { application, principal: { ownerId: "owner" } },
    // After the write the task is at revision 9, as a moved preview would leave it.
    currentTaskView: vi.fn(async () => (view ? { ...current, ...view } : null)),
    canonicalConflict,
    storeResult
  } as unknown as TaskMutationContext;
  return { context, application, canonicalConflict, storeResult, settled };
}

async function apply(context: TaskMutationContext, value: SyncMutation) {
  const handler = SYNC_MUTATION_HANDLERS[value.kind] as {
    apply(context: TaskMutationContext, mutation: SyncMutation, current: Task): Promise<unknown>;
  };
  return handler.apply(context, value, current);
}

/** The handler's answer for a task that is no longer active: in Trash, or deleted forever. */
async function settleMissing(
  context: TaskMutationContext,
  value: SyncMutation,
  latestChange: TaskChange | null = null
) {
  const handler = SYNC_MUTATION_HANDLERS[value.kind] as {
    whenMissing?(
      context: TaskMutationContext,
      mutation: SyncMutation,
      latestChange: TaskChange | null
    ): Promise<unknown>;
  };
  return handler.whenMissing!(context, value, latestChange);
}

beforeEach(() => {
  repository.get.mockReset();
  repository.fileState.mockReset();
  repository.fileState.mockResolvedValue(null);
  repository.enqueueCleanup.mockReset();
});

describe("add-attachment", () => {
  it("finalizes the uploaded file and reports the task's revision", async () => {
    const { context, application } = contextFor();
    const value = add(`task-attachments/owner/${taskId}/${attachmentId}/receipt-x7Q2.png`);

    await expect(apply(context, value)).resolves.toEqual({
      mutationId: value.mutationId,
      status: "applied",
      revision: "9"
    });
    expect(application.addAttachmentV2).toHaveBeenCalledWith(
      { ownerId: "owner" },
      {
        attachmentId,
        taskId,
        source: {
          kind: "uploaded_file",
          pathname: `task-attachments/owner/${taskId}/${attachmentId}/receipt-x7Q2.png`,
          filename: "receipt.png",
          contentType: "image/png",
          sizeBytes: 2048
        }
      }
    );
  });

  it('adds to a task in Trash, after the same base check (ADR 0056, "Task in Trash")', async () => {
    const { context, application } = contextFor();
    const value = add(`task-attachments/owner/${taskId}/${attachmentId}/receipt-x7Q2.png`);

    await expect(settleMissing(context, value)).resolves.toEqual({
      mutationId: value.mutationId,
      status: "applied",
      revision: "9"
    });
    expect(context.currentTaskView).toHaveBeenCalledWith(true);
    expect(application.addAttachmentV2).toHaveBeenCalledTimes(1);

    // A base above the task in Trash came from a restored history.
    const restored = contextFor({ revision: 4n });
    await expect(settleMissing(restored.context, value)).resolves.toMatchObject({
      status: "rejected",
      reason: "invalid"
    });
    expect(restored.application.addAttachmentV2).not.toHaveBeenCalled();
  });

  it("refuses an add to a task deleted forever as not-found, and queues its upload", async () => {
    const { context, application } = contextFor(null);
    const pathname = `task-attachments/${context.ownerId}/${taskId}/${attachmentId}/receipt-x7Q2.png`;
    const value = add(pathname);

    await expect(
      settleMissing(context, value, { revision: 12n, changeKind: "delete" } as TaskChange)
    ).resolves.toEqual({ mutationId: value.mutationId, status: "rejected", reason: "not-found" });
    expect(application.addAttachmentV2).not.toHaveBeenCalled();
    expect(repository.enqueueCleanup).toHaveBeenCalledWith(context.transaction, [pathname], {
      ownerId: context.ownerId
    });
  });

  it("refuses a file that has not uploaded without calling the application", async () => {
    const { context, application } = contextFor();
    const value = add(null);
    await expect(apply(context, value)).resolves.toEqual({
      mutationId: value.mutationId,
      status: "rejected",
      reason: "invalid"
    });
    expect(application.addAttachmentV2).not.toHaveBeenCalled();
  });
});

describe("remove-attachment", () => {
  it("removes the task's own attachment and reports the task's revision", async () => {
    const { context, application } = contextFor();
    repository.get.mockResolvedValueOnce({ id: attachmentId, taskId });

    await expect(apply(context, remove)).resolves.toEqual({
      mutationId: remove.mutationId,
      status: "applied",
      revision: "9"
    });
    expect(repository.get).toHaveBeenCalledWith(context.ownerId, attachmentId);
    expect(application.removeAttachmentV2).toHaveBeenCalledWith(
      { ownerId: "owner" },
      { attachmentId }
    );
  });

  it("applies a removal whose attachment is already gone", async () => {
    const { context, application } = contextFor();
    repository.get.mockResolvedValueOnce(null);
    await expect(apply(context, remove)).resolves.toMatchObject({ status: "applied" });
    expect(application.removeAttachmentV2).not.toHaveBeenCalled();
  });

  it("removes from a task in Trash, which keeps its attachments until then", async () => {
    const { context, application } = contextFor();
    repository.get.mockResolvedValueOnce({ id: attachmentId, taskId });

    await expect(settleMissing(context, remove)).resolves.toMatchObject({
      status: "applied",
      revision: "9"
    });
    expect(application.removeAttachmentV2).toHaveBeenCalledTimes(1);
  });

  it("applies a removal from a task deleted forever as a no-op at its deletion", async () => {
    const { context, application } = contextFor(null);
    const deletion = { revision: 12n, changeKind: "delete" } as TaskChange;
    repository.get.mockResolvedValueOnce(null);

    await expect(settleMissing(context, remove, deletion)).resolves.toEqual({
      mutationId: remove.mutationId,
      status: "applied",
      revision: "12"
    });
    expect(application.removeAttachmentV2).not.toHaveBeenCalled();

    // An attachment still recorded belongs to another task.
    repository.get.mockResolvedValueOnce({ id: attachmentId, taskId: otherTaskId });
    await expect(settleMissing(context, remove, deletion)).resolves.toMatchObject({
      status: "rejected",
      reason: "invalid"
    });
    // A task that never reached the server keeps the shared answer.
    await expect(settleMissing(context, remove, null)).resolves.toBeNull();
  });

  it("refuses to remove another task's attachment", async () => {
    const { context, application } = contextFor();
    repository.get.mockResolvedValueOnce({ id: attachmentId, taskId: otherTaskId });
    await expect(apply(context, remove)).resolves.toEqual({
      mutationId: remove.mutationId,
      status: "rejected",
      reason: "invalid"
    });
    expect(application.removeAttachmentV2).not.toHaveBeenCalled();
  });

  for (const code of ["CONFLICT", "NOT_FOUND", "INVALID_INPUT"] as const) {
    it(`passes ${code} to the shared mapping with its field`, async () => {
      const { context, application, canonicalConflict, settled } = contextFor();
      repository.get.mockResolvedValueOnce({ id: attachmentId, taskId });
      const error = new ApplicationError(code, "Stubbed failure.");
      application.removeAttachmentV2.mockRejectedValueOnce(error);
      await expect(apply(context, remove)).resolves.toBe(settled);
      expect(canonicalConflict).toHaveBeenCalledWith(error, ["attachments"]);
    });
  }

  it("rethrows an error the mapping does not settle", async () => {
    const { context, application, canonicalConflict } = contextFor();
    repository.get.mockResolvedValueOnce({ id: attachmentId, taskId });
    const error = new ApplicationError("UNAVAILABLE", "Stubbed failure.");
    application.removeAttachmentV2.mockRejectedValueOnce(error);
    canonicalConflict.mockResolvedValueOnce(null);
    await expect(apply(context, remove)).rejects.toBe(error);
  });
});
