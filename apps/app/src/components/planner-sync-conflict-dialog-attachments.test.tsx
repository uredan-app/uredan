// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaConflict } from "@/lib/planner-replica";
import { task as syncTask } from "@/lib/planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION } from "@/lib/planner-sync-protocol";
import type { AttachmentReviewState } from "@/lib/task-commands/attachments";

import { PlannerSyncConflictDialog } from "./planner-sync-conflict-dialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** ADR 0056, "Conflicts and recovery": Review of a file the server refused. */
const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "33333333-3333-4333-8333-333333333333";
const attachmentId = "55555555-5555-4555-8555-555555555555";
const placement = { listId: null, plannedDate: "2026-12-13", backlogWeekStart: null };
const fileBytes = new Blob(["<svg onload=alert(1)>"], { type: "image/svg+xml" });

function refusedAdd(overrides: Partial<PlannerReplicaConflict> = {}): PlannerReplicaConflict {
  return {
    ownerId,
    mutationId: "22222222-2222-4222-8222-222222222222",
    taskId,
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      kind: "add-attachment",
      mutationId: "22222222-2222-4222-8222-222222222222",
      clientId: "44444444-4444-4444-8444-444444444444",
      clientSequence: "1",
      taskId,
      baseRevision: "4",
      attachmentId,
      filename: "receipt.svg",
      contentType: "image/svg+xml",
      sizeBytes: fileBytes.size,
      sha256: "0".repeat(64),
      pathname: null
    },
    status: "rejected",
    reason: "invalid",
    fields: ["attachments"],
    taskTitle: "Expenses",
    localTask: syncTask({ id: taskId, title: "Expenses" }),
    serverTask: syncTask({ id: taskId, title: "Expenses" }),
    createdAt: "2026-12-13T12:00:00.000Z",
    ...overrides
  };
}

function review(overrides: Partial<AttachmentReviewState> = {}): AttachmentReviewState {
  return {
    files: new Map([[attachmentId, { blob: fileBytes, filename: "receipt.svg" }]]),
    taskFileCounts: new Map([[taskId, 3]]),
    ...overrides
  };
}

function buttons() {
  return [...document.querySelectorAll("button")].map((button) => button.textContent);
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label
  );
  if (!found) throw new Error(`No ${label} button`);
  return found;
}

describe("PlannerSyncConflictDialog: files", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function show(
    conflict: PlannerReplicaConflict,
    props: {
      attachmentReview?: AttachmentReviewState | null;
      canRetryReadOnly?: boolean;
      onTask?: boolean;
    } = {}
  ) {
    const onRetry = vi.fn(async () => undefined);
    const onDiscard = vi.fn(async () => undefined);
    await act(async () => {
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[conflict]}
          canRetryReadOnly={props.canRetryReadOnly ?? true}
          currentTask={(id) => (id === taskId && props.onTask !== false ? placement : undefined)}
          attachmentReview={"attachmentReview" in props ? props.attachmentReview : review()}
          onOpenChange={vi.fn()}
          onDiscard={onDiscard}
          onRetry={onRetry}
        />
      );
    });
    return { onRetry, onDiscard };
  }

  it("offers Upload again and Save file for an upload the server could not keep", async () => {
    const { onRetry } = await show(refusedAdd());

    expect(document.body.textContent).toContain(
      "The server couldn't keep this upload. Upload again sends the file from this device, or save it to keep a copy."
    );
    expect(document.body.textContent).toContain("Attach “receipt.svg”");
    expect(buttons()).toEqual(
      expect.arrayContaining(["Discard local change", "Save file", "Upload again"])
    );
    expect(buttons()).not.toContain("Try my change again");

    await act(async () => button("Upload again").click());

    expect(onRetry).toHaveBeenCalledWith(refusedAdd());
  });

  it("saves the device's copy under its name as a download, and revokes the URL later", async () => {
    vi.useFakeTimers();
    let saved: Blob | null = null;
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      saved = blob as Blob;
      return "blob:saved";
    });
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this);
    });
    await show(refusedAdd());

    await act(async () => button("Save file").click());

    expect(create).toHaveBeenCalledTimes(1);
    // Typed as a download, never as the SVG it is.
    expect(saved!.type).toBe("application/octet-stream");
    await expect(saved!.text()).resolves.toBe(await fileBytes.text());
    expect(clicked).toHaveLength(1);
    expect(clicked[0]!.download).toBe("receipt.svg");
    expect(clicked[0]!.getAttribute("href")).toBe("blob:saved");
    expect(clicked[0]!.isConnected).toBe(false);
    expect(revoke).not.toHaveBeenCalled();

    vi.advanceTimersByTime(40_000);

    expect(revoke).toHaveBeenCalledWith("blob:saved");
  });

  it("says so when the file cannot be saved, and keeps the change", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      throw new Error("Out of memory");
    });
    const { onDiscard } = await show(refusedAdd());

    await act(async () => button("Save file").click());

    expect(document.body.textContent).toContain("The file could not be saved. Try again.");
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it("offers no Upload again for a task that already has 20 files", async () => {
    await show(refusedAdd(), {
      attachmentReview: review({ taskFileCounts: new Map([[taskId, 20]]) })
    });

    expect(document.body.textContent).toContain(
      "This task already has 20 files, so this one can't be attached. Save the file to keep a copy."
    );
    expect(buttons()).toContain("Save file");
    expect(buttons()).not.toContain("Upload again");
  });

  it("offers no Upload again for a task deleted forever", async () => {
    await show(refusedAdd({ reason: "not-found", localTask: null, serverTask: null }), {
      onTask: false
    });

    expect(document.body.textContent).toContain(
      "This task was deleted forever, so the file can't be attached. Save the file to keep a copy."
    );
    expect(buttons()).toContain("Save file");
    expect(buttons()).not.toContain("Upload again");
  });

  it("offers Upload again after access changed only to an owner who can write", async () => {
    await show(refusedAdd({ reason: "read-only" }));

    expect(document.body.textContent).toContain(
      "Your access changed before this file could upload. Save the file to keep a copy."
    );
    expect(buttons()).toContain("Upload again");

    await show(refusedAdd({ reason: "read-only" }), { canRetryReadOnly: false });

    expect(buttons()).toContain("Save file");
    expect(buttons()).not.toContain("Upload again");
  });

  it("offers no Upload again while the task is not on this device", async () => {
    await show(refusedAdd(), { onTask: false });

    expect(document.body.textContent).toContain(
      "The server couldn't keep this upload. Save the file to keep a copy."
    );
    expect(buttons()).toContain("Save file");
    expect(buttons()).not.toContain("Upload again");
  });

  it("offers neither once this device no longer keeps the file", async () => {
    await show(refusedAdd(), { attachmentReview: review({ files: new Map() }) });

    expect(document.body.textContent).toContain(
      "The server couldn't keep this upload. This device no longer keeps the file."
    );
    expect(buttons()).toContain("Discard local change");
    expect(buttons()).not.toContain("Save file");
    expect(buttons()).not.toContain("Upload again");
  });

  it("offers Discard only until Review knows what the device keeps", async () => {
    await show(refusedAdd(), { attachmentReview: null });

    expect(document.body.textContent).toContain("The server couldn't keep this upload.");
    expect(buttons()).toContain("Discard local change");
    expect(buttons()).not.toContain("Save file");
    expect(buttons()).not.toContain("Upload again");
  });

  it("offers no Upload again when the server keeps other values under the identity", async () => {
    await show(refusedAdd({ status: "conflict", reason: "changed-field" }));

    expect(document.body.textContent).toContain(
      "The server already has a different file under this upload's identity. Save the file to keep a copy."
    );
    expect(buttons()).toContain("Save file");
    expect(buttons()).not.toContain("Upload again");
    expect(buttons()).not.toContain("Try my change again");
  });

  it("explains a removal refused because its file moved to another task", async () => {
    await show({
      ...refusedAdd(),
      mutation: {
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        kind: "remove-attachment",
        mutationId: "22222222-2222-4222-8222-222222222222",
        clientId: "44444444-4444-4444-8444-444444444444",
        clientSequence: "1",
        taskId,
        baseRevision: "4",
        attachmentId
      }
    });

    expect(document.body.textContent).toContain(
      "This file moved to another task before the removal synced."
    );
    expect(document.body.textContent).toContain("Remove attachment");
    expect(buttons()).not.toContain("Save file");
    expect(buttons()).not.toContain("Try my change again");
  });
});
