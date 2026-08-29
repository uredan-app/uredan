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
    expect(document.body.textContent).toContain("title: My retained title");

    const retry = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Try my change again"
    );
    expect(retry).toBeDefined();

    await act(async () => retry!.click());

    expect(onRetry).toHaveBeenCalledWith(conflict);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
