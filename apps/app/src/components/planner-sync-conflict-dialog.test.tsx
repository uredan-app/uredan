// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaConflict } from "@/lib/planner-replica";
import { task as syncTask } from "@/lib/planner-replica-test-support";

import { PlannerSyncConflictDialog } from "./planner-sync-conflict-dialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const conflict: PlannerReplicaConflict = {
  ownerId: "11111111-1111-4111-8111-111111111111",
  mutationId: "22222222-2222-4222-8222-222222222222",
  taskId: "33333333-3333-4333-8333-333333333333",
  mutation: {
    schemaVersion: 1,
    mutationId: "22222222-2222-4222-8222-222222222222",
    clientId: "44444444-4444-4444-8444-444444444444",
    clientSequence: "1",
    taskId: "33333333-3333-4333-8333-333333333333",
    baseRevision: "4",
    kind: "patch",
    values: { title: "My retained title" },
    expected: { title: "Original title" }
  },
  status: "conflict",
  reason: "changed-field",
  fields: ["title"],
  taskTitle: "My retained title",
  localTask: syncTask({
    id: "33333333-3333-4333-8333-333333333333",
    title: "My retained title"
  }),
  serverTask: syncTask({
    id: "33333333-3333-4333-8333-333333333333",
    title: "Changed elsewhere",
    revision: "5"
  }),
  createdAt: "2026-08-27T12:00:00.000Z"
};

describe("PlannerSyncConflictDialog", () => {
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
  });

  it("explains both authorities and retries the preserved local change explicitly", async () => {
    const onOpenChange = vi.fn();
    const onRetry = vi.fn(async () => undefined);

    await act(async () => {
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[conflict]}
          canRetryReadOnly
          onOpenChange={onOpenChange}
          onDiscard={vi.fn(async () => undefined)}
          onRetry={onRetry}
        />
      );
    });

    expect(document.body.textContent).toContain("Review changes that could not sync");
    expect(document.body.textContent).toContain(
      "The same task field changed elsewhere before this device synchronized."
    );
    expect(document.body.textContent).toContain("Attempted on this device");
    expect(document.body.textContent).toContain("Title: My retained title");

    const retry = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Try my change again"
    );
    expect(retry).toBeDefined();

    await act(async () => retry!.click());

    expect(onRetry).toHaveBeenCalledWith(conflict);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("names a checklist, split, or grouping change in the attempted change", async () => {
    const at = (taskId: string, mutation: Record<string, unknown>): PlannerReplicaConflict => ({
      ...conflict,
      taskId,
      mutationId: taskId,
      mutation: { ...conflict.mutation, taskId, ...mutation } as PlannerReplicaConflict["mutation"],
      fields: ["checklist"],
      localTask: syncTask({ id: taskId, title: "Trip" }),
      serverTask: syncTask({ id: taskId, title: "Trip", revision: "5" })
    });

    await act(async () => {
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[
            at("55555555-5555-4555-8555-555555555555", {
              kind: "checklist-add",
              items: [{ itemId: "a", taskId: "b", title: "Passport" }]
            }),
            at("66666666-6666-4666-8666-666666666666", {
              kind: "split-duration",
              originalPlannedMinutes: 30,
              createdPlannedMinutes: 15
            }),
            at("77777777-7777-4777-8777-777777777777", {
              kind: "group-as-checklist",
              title: "Errands",
              sources: [{}, {}, {}]
            })
          ]}
          canRetryReadOnly
          onOpenChange={vi.fn()}
          onDiscard={vi.fn(async () => undefined)}
          onRetry={vi.fn(async () => undefined)}
        />
      );
    });

    expect(document.body.textContent).toContain("Add checklist item “Passport”");
    expect(document.body.textContent).toContain("Split into 30 and 15 minutes");
    expect(document.body.textContent).toContain("Group 3 tasks as “Errands”");
  });

  it("highlights the exact failure, removes the reviewed task group, and focuses the result", async () => {
    const onSetAside = vi.fn(async () => undefined);
    const onOpenChange = vi.fn();
    const changes = [
      {
        mutationId: conflict.mutationId,
        taskId: conflict.taskId,
        taskTitle: conflict.taskTitle,
        mutation: conflict.mutation,
        failed: true
      },
      {
        mutationId: "second",
        taskId: conflict.taskId,
        taskTitle: conflict.taskTitle,
        mutation: conflict.mutation,
        failed: false
      }
    ];
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[]}
          queuedChanges={changes}
          onOpenChange={onOpenChange}
          onSetAside={onSetAside}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly
        />
      )
    );
    expect(document.querySelectorAll("[data-sync-failed]")).toHaveLength(1);
    expect(document.body.textContent).toContain("does not undo changes already saved");
    const remove = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Remove from queue"
    )!;
    await act(async () => remove.click());
    expect(onSetAside).toHaveBeenCalledWith(conflict.taskId, [conflict.mutationId, "second"]);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toContain("Changes set aside");
  });

  it("says when a queued change waits for a List or label create that needs attention", async () => {
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[]}
          queuedChanges={[
            {
              mutationId: conflict.mutationId,
              taskId: conflict.taskId,
              taskTitle: conflict.taskTitle,
              mutation: conflict.mutation,
              failed: false,
              heldBy: "55555555-5555-4555-8555-555555555555"
            },
            {
              mutationId: "second",
              taskId: conflict.taskId,
              taskTitle: conflict.taskTitle,
              mutation: conflict.mutation,
              failed: false
            }
          ]}
          onOpenChange={vi.fn()}
          onSetAside={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly
        />
      )
    );
    const statuses = [...document.querySelectorAll("li > span")].map((item) => item.textContent);
    expect(statuses).toEqual([
      "Waiting for a List or label that needs attention",
      "Waiting to sync"
    ]);
  });

  it("explains unknown failures and keeps offline and read-only decisions disabled", async () => {
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[{ ...conflict, status: "paused" }]}
          queuedChanges={[
            {
              mutationId: conflict.mutationId,
              taskId: conflict.taskId,
              taskTitle: conflict.taskTitle,
              mutation: conflict.mutation,
              failed: false
            }
          ]}
          syncError="unavailable"
          queueDisabledReason="Connect to check your synced planner before changing the queue."
          syncDisabled
          onOpenChange={vi.fn()}
          onSetAside={vi.fn()}
          onRestore={vi.fn()}
          onSyncRetry={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly={false}
        />
      )
    );
    expect(document.body.textContent).toContain("No individual failing change was identified");
    expect(document.body.textContent).toContain("Writable access is needed");
    for (const label of ["Remove from queue", "Restore to queue", "Retry sync"]) {
      expect(
        [...document.querySelectorAll("button")].find((button) => button.textContent === label)
          ?.disabled
      ).toBe(true);
    }
    expect(document.body.textContent).not.toContain("Discard local change");
  });
});
