import { describe, expect, it } from "vitest";

import {
  SYNC_MUTATION_GATES,
  syncMutationKindOpen,
  syncMutationRecordKeys,
  syncMutationSchema
} from "../planner-sync-protocol";
import { entityRecordKey, taskRecordKey } from "./gates";

const taskId = "22222222-2222-4222-8222-222222222222";
const attachmentId = "44444444-4444-4444-8444-444444444444";
const base = {
  schemaVersion: 1,
  mutationId: "11111111-1111-4111-8111-111111111111",
  clientId: "55555555-5555-4555-8555-555555555555",
  clientSequence: "1",
  taskId,
  baseRevision: "5"
};
const add = {
  ...base,
  kind: "add-attachment",
  attachmentId,
  filename: "receipt.png",
  contentType: "image/png",
  sizeBytes: 2048,
  sha256: "0123456789abcdef".repeat(4),
  pathname: `task-attachments/owner/${taskId}/${attachmentId}/receipt-x7Q2.png`
};
const remove = { ...base, kind: "remove-attachment", attachmentId };

describe("attachment mutation schemas (ADR 0056)", () => {
  it("accepts an uploaded file, and one still waiting to upload", () => {
    expect(syncMutationSchema.parse(add)).toEqual(add);
    expect(syncMutationSchema.parse({ ...add, pathname: null })).toMatchObject({ pathname: null });
    expect(syncMutationSchema.parse(remove)).toEqual(remove);
  });

  it.each([
    ["an uppercase hash", { sha256: "0123456789ABCDEF".repeat(4) }],
    ["a short hash", { sha256: "0123" }],
    ["an empty file", { sizeBytes: 0 }],
    ["a file over 25 MB", { sizeBytes: 25 * 1024 * 1024 + 1 }],
    ["a fractional size", { sizeBytes: 1.5 }],
    ["an empty name", { filename: "" }],
    ["an empty path", { pathname: "" }],
    ["a path over 1,000 characters", { pathname: "a".repeat(1001) }],
    ["an attachment ID that is not a UUID", { attachmentId: "file-1" }],
    ["an unknown field", { url: "https://images.example.test/a.png" }]
  ])("refuses an add with %s", (_name, change) => {
    expect(syncMutationSchema.safeParse({ ...add, ...change }).success).toBe(false);
  });

  it("refuses a removal with anything beyond its attachment", () => {
    expect(syncMutationSchema.safeParse({ ...remove, filename: "receipt.png" }).success).toBe(
      false
    );
    expect(syncMutationSchema.safeParse({ ...remove, attachmentId: "file-1" }).success).toBe(false);
  });
});

describe("attachment mutation gates", () => {
  it("opens each kind only while the deployment lists it", () => {
    for (const kind of ["add-attachment", "remove-attachment"]) {
      expect(
        syncMutationKindOpen(kind, { entityKinds: [], mutationKinds: [] }, SYNC_MUTATION_GATES)
      ).toBe(false);
      // The attachment entity kind does not open the task-addressed kinds.
      expect(
        syncMutationKindOpen(
          kind,
          { entityKinds: ["attachment"], mutationKinds: [] },
          SYNC_MUTATION_GATES
        )
      ).toBe(false);
      expect(
        syncMutationKindOpen(kind, { entityKinds: [], mutationKinds: [kind] }, SYNC_MUTATION_GATES)
      ).toBe(true);
    }
  });

  it("holds the attachment as well as its task, so a removal waits behind a held add", () => {
    for (const mutation of [add, { ...add, pathname: null }, remove]) {
      expect(syncMutationRecordKeys(mutation, SYNC_MUTATION_GATES)).toEqual([
        taskRecordKey(taskId),
        entityRecordKey("attachment", attachmentId)
      ]);
    }
    // Malformed input still holds its task.
    expect(syncMutationRecordKeys({ ...remove, attachmentId: 7 }, SYNC_MUTATION_GATES)).toEqual([
      taskRecordKey(taskId)
    ]);
  });
});
