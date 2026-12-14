// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaConflict } from "@/lib/planner-replica";
import { task as syncTask } from "@/lib/planner-replica-test-support";
import { syncMutationSchema } from "@/lib/planner-sync-protocol/registry";

import { PlannerSyncConflictDialog } from "./planner-sync-conflict-dialog";

/**
 * Review for a move inside a List (ADR 0055, Track B step B5; offline catalog UX amendment of
 * 2026-12-14): Discard only, whether the task left the List or the List is gone.
 */

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const TASK = "33333333-3333-4333-8333-333333333333";
const LIST = "66666666-6666-4666-8666-666666666666";
const OTHER_LIST = "77777777-7777-4777-8777-777777777777";

const move = syncMutationSchema.parse({
  schemaVersion: 1,
  mutationId: "22222222-2222-4222-8222-222222222222",
  clientId: "44444444-4444-4444-8444-444444444444",
  clientSequence: "1",
  taskId: TASK,
  baseRevision: "4",
  kind: "set-organization-order",
  listId: LIST,
  afterId: "88888888-8888-4888-8888-888888888888",
  beforeId: null,
  organizationSortKey: 3072,
  previousOrganizationSortKey: 1024,
  previousAfterId: null,
  previousBeforeId: "88888888-8888-4888-8888-888888888888",
  plannerSlots: []
});

function conflictWith(
  reason: PlannerReplicaConflict["reason"],
  serverListId: string
): PlannerReplicaConflict {
  return {
    ownerId: "11111111-1111-4111-8111-111111111111",
    mutationId: move.mutationId,
    taskId: TASK,
    mutation: move,
    status: "conflict",
    reason,
    fields: ["listId"],
    taskTitle: "Draft the brief",
    localTask: syncTask({ id: TASK, title: "Draft the brief", listId: LIST }),
    serverTask: syncTask({
      id: TASK,
      title: "Draft the brief",
      listId: serverListId,
      revision: "5"
    }),
    createdAt: "2026-12-14T12:00:00.000Z"
  };
}

describe("Review for a move inside a List", () => {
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

  it.each([
    [
      "the task left the List",
      conflictWith("changed-field", OTHER_LIST),
      "This task moved to another List before its new order synced."
    ],
    [
      "the List was archived or removed",
      conflictWith("deleted", LIST),
      "This task's List was archived or removed before its new order synced."
    ]
  ])("offers Discard only when %s", async (_case, conflict, summary) => {
    const onDiscard = vi.fn(async () => undefined);
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[conflict]}
          onOpenChange={vi.fn()}
          onDiscard={onDiscard}
          onRetry={vi.fn()}
          canRetryReadOnly
        />
      )
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain(summary);
    expect(text).toContain("Move within its List");
    const buttons = [...document.querySelectorAll("button")].map(({ textContent }) => textContent);
    expect(buttons).not.toContain("Try my change again");
    const discard = [...document.querySelectorAll("button")].find(
      ({ textContent }) => textContent === "Discard local change"
    );
    expect(discard).toBeDefined();
    await act(async () => discard!.click());
    expect(onDiscard).toHaveBeenCalledWith(conflict);
  });
});
