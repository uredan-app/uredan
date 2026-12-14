// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaConflict, PlannerReplicaQueuedChange } from "@/lib/planner-replica";
import { syncEntityMutationSchema } from "@/lib/planner-sync-protocol/entity-schemas";
import { syncMutationSchema } from "@/lib/planner-sync-protocol/registry";
import type { GroupSourcePlacement } from "@/lib/planner-sync-protocol/checklists";
import type { StatusCatalogRecord } from "@/lib/planner-sync-protocol/status";
import { task as syncTask } from "@/lib/planner-replica-test-support";

import {
  conflictReferenceCatalog,
  PlannerSyncConflictDialog,
  type ConflictReferenceCatalog
} from "./planner-sync-conflict-dialog";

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

/** The envelope every task mutation fixture shares with `conflict`'s patch. */
const mutationBase = {
  schemaVersion: 1,
  mutationId: conflict.mutationId,
  clientId: "44444444-4444-4444-8444-444444444444",
  clientSequence: "1",
  taskId: conflict.taskId,
  baseRevision: "4"
} as const;

/**
 * A mutation fixture in the shape the protocol accepts: it is parsed through the real schema, so
 * a fixture cannot put a field where no real change carries it (such as a List create's name
 * outside `list`).
 */
function mutationFixture(value: Record<string, unknown>): PlannerReplicaConflict["mutation"] {
  return "entityKind" in value
    ? syncEntityMutationSchema.parse(value)
    : syncMutationSchema.parse(value);
}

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

  it("names a removed List or label without saying the task was removed", async () => {
    const assignment = mutationFixture({
      ...mutationBase,
      kind: "assign-list",
      listId: "66666666-6666-4666-8666-666666666666",
      previousListId: null,
      expectedListVersion: 2
    });
    const removedList: PlannerReplicaConflict = {
      ...conflict,
      mutation: assignment,
      reason: "deleted",
      fields: ["listId"]
    };
    const removedLabel: PlannerReplicaConflict = {
      ...conflict,
      mutationId: "77777777-7777-4777-8777-777777777777",
      taskId: "88888888-8888-4888-8888-888888888888",
      reason: "deleted",
      fields: ["labels"]
    };
    const removedTask: PlannerReplicaConflict = {
      ...conflict,
      mutationId: "99999999-9999-4999-8999-999999999999",
      taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      reason: "deleted",
      fields: [],
      serverTask: null
    };
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[removedList, removedLabel, removedTask]}
          onOpenChange={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly
        />
      )
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("This change used a List that was removed on another device.");
    expect(text).toContain("This change used a label that was removed on another device.");
    expect(text.match(/This task was removed on another device\./g)).toHaveLength(1);
    // Only Discard settles a removed reference; retrying would send the same reference again.
    const buttons = [...document.querySelectorAll("button")].map(({ textContent }) => textContent);
    expect(buttons.filter((label) => label === "Try my change again")).toHaveLength(0);
    expect(buttons.filter((label) => label === "Discard local change")).toHaveLength(3);
  });

  it("names an archived List or label and offers a retry only once it is restored", async () => {
    const [goneList, activeList, keptLabel, goneLabel] = [
      "66666666-6666-4666-8666-666666666666",
      "67666666-6666-4666-8666-666666666666",
      "68666666-6666-4666-8666-666666666666",
      "69666666-6666-4666-8666-666666666666"
    ];
    const assignTo = (listId: string) =>
      mutationFixture({
        ...mutationBase,
        kind: "assign-list",
        listId,
        previousListId: null,
        expectedListVersion: 2
      });
    const addGoneLabel = mutationFixture({
      ...mutationBase,
      kind: "set-labels",
      labels: [
        { id: keptLabel, name: "Kept" },
        { id: goneLabel, name: "Gone label" }
      ],
      previousLabelIds: [keptLabel]
    });
    const withKeptLabel = syncTask({
      id: conflict.taskId,
      title: "Changed elsewhere",
      labels: [{ id: keptLabel, name: "Kept" }]
    });
    const archivedList: PlannerReplicaConflict = {
      ...conflict,
      mutation: assignTo(goneList),
      fields: ["listId"]
    };
    // The List version moved but the List is active: a retry with the new version can succeed.
    const staleList: PlannerReplicaConflict = {
      ...conflict,
      mutationId: "77777777-7777-4777-8777-777777777777",
      taskId: "88888888-8888-4888-8888-888888888888",
      mutation: assignTo(activeList),
      fields: ["listId"]
    };
    // The server still has the labels the change started from, so it refused the added label.
    const archivedLabel: PlannerReplicaConflict = {
      ...conflict,
      mutationId: "99999999-9999-4999-8999-999999999999",
      taskId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      mutation: addGoneLabel,
      fields: ["labels"],
      serverTask: withKeptLabel
    };
    // The labels changed elsewhere: an ordinary conflict, whatever the catalog says.
    const changedLabels: PlannerReplicaConflict = {
      ...archivedLabel,
      mutationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      taskId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      serverTask: { ...withKeptLabel, labels: [] }
    };
    const render = (referenceCatalog: ConflictReferenceCatalog | null) =>
      act(async () =>
        root.render(
          <PlannerSyncConflictDialog
            open
            conflicts={[archivedList, staleList, archivedLabel, changedLabels]}
            onOpenChange={vi.fn()}
            onDiscard={vi.fn()}
            onRetry={vi.fn()}
            canRetryReadOnly
            referenceCatalog={referenceCatalog}
          />
        )
      );
    const retries = () =>
      [...document.querySelectorAll("button")].filter(
        ({ textContent }) => textContent === "Try my change again"
      ).length;

    await render({
      archivedLists: new Map([[goneList, "Gone List"]]),
      activeLabelIds: new Set([keptLabel])
    });
    const text = document.body.textContent ?? "";
    expect(text).toContain(
      "This change used the List “Gone List”, which was archived on another device. Restore the List to try the change again."
    );
    expect(text).toContain(
      "This change added the label “Gone label”, which was archived on another device. Restore the label to try the change again."
    );
    expect(text.match(/The same task field changed elsewhere/g)).toHaveLength(2);
    expect(retries()).toBe(2);

    // Restored elsewhere and reread: both are ordinary conflicts again, and each can be retried.
    await render({ archivedLists: new Map(), activeLabelIds: new Set([keptLabel, goneLabel]) });
    expect(document.body.textContent).not.toContain("archived on another device");
    expect(retries()).toBe(4);

    // Without a saved catalog the dialog cannot tell, and keeps every retry.
    await render(null);
    expect(retries()).toBe(4);
  });

  it("reads archived Lists and active global labels from the saved catalog", () => {
    expect(conflictReferenceCatalog(null)).toBeNull();
    const catalog = conflictReferenceCatalog({
      schemaVersion: 1,
      savedAt: "2026-12-10T10:00:00.000Z",
      lists: [
        { id: "list-active", name: "Active", icon: null, colorToken: null, version: 1 },
        {
          id: "list-archived",
          name: "Archived",
          icon: null,
          colorToken: null,
          version: 2,
          archivedAt: "2026-12-09T10:00:00.000Z"
        }
      ],
      globalLabels: [
        { id: "label-active", name: "Active", colorToken: "stone" },
        { id: "label-archived", name: "Archived", colorToken: "stone", archived: true }
      ],
      listLabels: []
    } as unknown as Parameters<typeof conflictReferenceCatalog>[0]);
    expect([...catalog!.archivedLists]).toEqual([["list-archived", "Archived"]]);
    expect([...catalog!.activeLabelIds]).toEqual(["label-active"]);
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

  describe("entity changes (ADR 0055)", () => {
    const listId = "a0000000-0000-4000-8000-00000000000a";
    const createId = "e0000000-0000-4000-8000-00000000000e";
    // Deliberately generic, for the wording of a kind without its own: no saved-view kind is
    // registered yet, so this shape is cast. A registered kind's fixture goes through
    // `mutationFixture` instead.
    const savedViewUpdate = {
      schemaVersion: 1,
      mutationId: createId,
      clientId: "client",
      clientSequence: "1",
      entityKind: "saved-view",
      entityId: listId,
      baseRevision: null,
      kind: "saved-view-update",
      values: {}
    } as unknown as PlannerReplicaConflict["mutation"];
    /** A registered List or label edit, parsed through the protocol's schema. */
    const entityEdit = (
      entityKind: "list" | "label",
      entityId: string,
      kind: string,
      values: Record<string, unknown>
    ) =>
      mutationFixture({
        schemaVersion: 1,
        mutationId: createId,
        clientId: "44444444-4444-4444-8444-444444444444",
        clientSequence: "1",
        entityKind,
        entityId,
        baseRevision: "3",
        kind,
        ...values
      });
    const listCreate = (status: PlannerReplicaConflict["status"]): PlannerReplicaConflict => ({
      ownerId: conflict.ownerId,
      mutationId: createId,
      taskId: listId,
      entityKey: `list:${listId}`,
      mutation: mutationFixture({
        schemaVersion: 1,
        mutationId: createId,
        clientId: "44444444-4444-4444-8444-444444444444",
        clientSequence: "1",
        entityKind: "list",
        entityId: listId,
        baseRevision: null,
        kind: "list-create",
        list: { name: "Errands", icon: null, colorToken: null, parentListId: null, sortKey: 1 }
      }),
      status,
      reason: status === "paused" ? "set-aside" : "already-exists",
      fields: [],
      taskTitle: "Errands",
      localTask: null,
      serverTask: null,
      createdAt: conflict.createdAt
    });
    const assign = (mutationId: string, heldBy?: string) => ({
      mutationId,
      taskId: conflict.taskId,
      taskTitle: "Buy milk",
      mutation: { ...conflict.mutation, mutationId },
      failed: false,
      ...(heldBy ? { heldBy } : {})
    });

    it("describes List and label changes in their own wording, and others generically", async () => {
      const changes = [
        listCreate("conflict").mutation,
        entityEdit("label", "b0000000-0000-4000-8000-00000000000b", "label-set-archived", {
          archived: false,
          previousArchived: true
        }),
        savedViewUpdate,
        entityEdit("list", listId, "list-move", {
          parentListId: "a0000000-0000-4000-8000-00000000000c",
          previousParentListId: null,
          afterId: null,
          beforeId: null,
          sortKey: 1024,
          previousSortKey: 2048
        })
      ].map((mutation, index) => ({
        ...listCreate("conflict"),
        mutationId: `${index}`,
        taskId: `${index}`,
        mutation
      }));
      await act(async () =>
        root.render(
          <PlannerSyncConflictDialog
            open
            conflicts={changes}
            onOpenChange={vi.fn()}
            onDiscard={vi.fn()}
            onRetry={vi.fn()}
            canRetryReadOnly
          />
        )
      );
      const text = document.body.textContent;
      expect(text).toContain("Create List “Errands”");
      // The label and List changes read in their own wording, summary included.
      expect(text).toContain("Restore label");
      expect(text).toContain("This label changed on another device.");
      expect(text).toContain("Move List into another List");
      expect(text).toContain("This List moved on another device.");
      // A kind without its own wording reads generically.
      expect(text).toContain("Change saved view");
      // Without the device's Lists and labels, Review has nothing to rebuild these changes over.
      expect(text).not.toContain("Try my change again");
    });

    it("lists changes held behind a create under it and removes a task's whole queue", async () => {
      const onSetAside = vi.fn(async () => undefined);
      await act(async () =>
        root.render(
          <PlannerSyncConflictDialog
            open
            conflicts={[listCreate("rejected")]}
            queuedChanges={[assign("first"), assign("second", createId)]}
            onOpenChange={vi.fn()}
            onSetAside={onSetAside}
            onDiscard={vi.fn()}
            onRetry={vi.fn()}
            canRetryReadOnly
          />
        )
      );
      expect(document.body.textContent).toContain("Queued changes · 1");
      const create = [...document.querySelectorAll("section")].find(
        (section) => section.querySelector("h3")?.textContent === "Errands"
      )!;
      expect(create.textContent).toContain("Waiting for this · 1");
      expect(create.textContent).toContain("Buy milk");
      expect(create.textContent).toContain("Discarding it sets them aside");
      expect(document.body.textContent).toContain(
        "1 more change waits for a List or label that needs attention"
      );
      expect(document.body.textContent).toContain("Remove all 2 queued changes for this task");
      const remove = [...document.querySelectorAll("button")].find(
        (button) => button.textContent === "Remove from queue"
      )!;
      await act(async () => remove.click());
      expect(onSetAside).toHaveBeenCalledWith(conflict.taskId, ["first", "second"]);
    });

    it("lists a change held behind two creates under each of them (review #806, 3)", async () => {
      const labelCreateId = "66666666-6666-4666-8666-666666666666";
      const labelCreate: PlannerReplicaConflict = {
        ...listCreate("rejected"),
        mutationId: labelCreateId,
        taskId: "label-one",
        entityKey: "label:label-one",
        mutation: mutationFixture({
          schemaVersion: 1,
          mutationId: labelCreateId,
          clientId: "44444444-4444-4444-8444-444444444444",
          clientSequence: "1",
          entityKind: "label",
          entityId: "c0000000-0000-4000-8000-00000000000c",
          baseRevision: null,
          kind: "label-create",
          label: { listId: null, name: "Urgent", icon: null, colorToken: "stone" }
        }),
        taskTitle: "Urgent"
      };
      await act(async () =>
        root.render(
          <PlannerSyncConflictDialog
            open
            conflicts={[listCreate("rejected"), labelCreate]}
            queuedChanges={[
              { ...assign("both", createId), heldByAll: [createId, labelCreateId] },
              { ...assign("unlisted", createId), heldByAll: [createId, "not-listed"] }
            ]}
            onOpenChange={vi.fn()}
            onSetAside={vi.fn()}
            onDiscard={vi.fn()}
            onRetry={vi.fn()}
            canRetryReadOnly
          />
        )
      );
      const section = (title: string) =>
        [...document.querySelectorAll("section")].find(
          (item) => item.querySelector("h3")?.textContent === title
        )!;
      // Discarding either create sets the shared change aside, so each lists it.
      expect(section("Errands").textContent).toContain("Waiting for this · 2");
      expect(section("Urgent").textContent).toContain("Waiting for this · 1");
      expect(section("Urgent").textContent).toContain("Buy milk");
      // Each create names its item from inside `list` or `label`, where a real change carries it.
      expect(section("Errands").textContent).toContain("Create List “Errands”");
      expect(section("Urgent").textContent).toContain("Create label “Urgent”");
      expect(document.body.textContent).toContain("Queued changes · 0");
    });

    it("discards a set-aside create from Set aside with the changes waiting for it", async () => {
      const paused = listCreate("paused");
      const onDiscard = vi.fn(async () => undefined);
      await act(async () =>
        root.render(
          <PlannerSyncConflictDialog
            open
            conflicts={[paused]}
            queuedChanges={[assign("held", createId)]}
            onOpenChange={vi.fn()}
            onSetAside={vi.fn()}
            onRestore={vi.fn()}
            onDiscard={onDiscard}
            onRetry={vi.fn()}
            canRetryReadOnly
          />
        )
      );
      expect(document.body.textContent).toContain("No changes are waiting to sync.");
      const setAside = document.querySelector('section[aria-label="Set aside"]')!;
      expect(setAside.textContent).toContain("Waiting for this · 1");
      expect(setAside.textContent).toContain("They sync after this is restored to the queue.");
      const discard = [...setAside.querySelectorAll("button")].find(
        (button) => button.textContent === "Discard saved attempt"
      )!;
      await act(async () => discard.click());
      expect(onDiscard).toHaveBeenCalledWith(paused);
      expect(document.activeElement?.textContent).toBe(
        "Saved attempt discarded. Changes that waited for it are set aside."
      );
    });

    it("offers no discard for a set-aside task change", async () => {
      await act(async () =>
        root.render(
          <PlannerSyncConflictDialog
            open
            conflicts={[{ ...conflict, status: "paused", reason: "set-aside" }]}
            onOpenChange={vi.fn()}
            onRestore={vi.fn()}
            onDiscard={vi.fn()}
            onRetry={vi.fn()}
            canRetryReadOnly
          />
        )
      );
      expect(document.body.textContent).not.toContain("Discard saved attempt");
    });
  });
});

describe("PlannerSyncConflictDialog Status and List-label changes", () => {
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

  const listA = "55555555-5555-4555-8555-555555555551";
  const listB = "55555555-5555-4555-8555-555555555552";
  const definition = (id: string, name: string, category: string, position: number) => ({
    id: `00000000-0000-4000-8000-00000000000${id}`,
    name,
    colorToken: "stone" as const,
    category: category as "not_started" | "in_progress" | "complete",
    isDefault: position === 0,
    position
  });
  const todo = definition("1", "To do", "not_started", 0);
  const doing = definition("2", "Doing", "in_progress", 1);
  const done = definition("3", "Done", "complete", 2);

  function statusConflict(
    overrides: Partial<PlannerReplicaConflict>,
    chosen: ReturnType<typeof definition> = doing
  ): PlannerReplicaConflict {
    return {
      ...conflict,
      mutation: mutationFixture({
        ...mutationBase,
        kind: "set-status",
        catalogId: "66666666-6666-4666-8666-666666666666",
        statusId: chosen.id,
        previousStatusId: todo.id,
        expectedCategory: chosen.category,
        status: chosen
      }),
      fields: ["status"],
      localTask: syncTask({ id: conflict.taskId, listId: listA, status: chosen }),
      serverTask: syncTask({
        id: conflict.taskId,
        listId: listA,
        status: todo,
        statusOptions: [todo, doing, done],
        revision: "5"
      }),
      ...overrides
    };
  }

  function listLabelConflict(overrides: Partial<PlannerReplicaConflict>): PlannerReplicaConflict {
    return {
      ...conflict,
      mutation: mutationFixture({
        ...mutationBase,
        kind: "set-list-labels",
        listId: listA,
        labels: [{ id: "77777777-7777-4777-8777-777777777771", name: "Client" }],
        previousLabelIds: []
      }),
      fields: ["listLabels"],
      serverTask: syncTask({ id: conflict.taskId, listId: listA, revision: "5" }),
      ...overrides
    };
  }

  /** The Review text and whether Retry is offered, for one conflict on its own. */
  async function review(
    item: PlannerReplicaConflict,
    referenceCatalog: ConflictReferenceCatalog | null = null,
    device: {
      queuedChanges?: PlannerReplicaQueuedChange[];
      statusCatalogs?: StatusCatalogRecord[] | null;
    } = {}
  ) {
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[item]}
          onOpenChange={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly
          referenceCatalog={referenceCatalog}
          {...device}
        />
      )
    );
    const buttons = [...document.querySelectorAll("button")].map(({ textContent }) => textContent);
    return {
      text: document.body.textContent ?? "",
      retry: buttons.includes("Try my change again")
    };
  }

  const retained = "Your attempted change is retained below.";
  const server = (values: Parameters<typeof syncTask>[0]) =>
    syncTask({ id: conflict.taskId, revision: "5", ...values });

  it.each([
    ["the status changed elsewhere", {}, undefined, "Status changed on another device.", true],
    [
      "the status was removed",
      { serverTask: server({ listId: listA, status: todo, statusOptions: [todo, done] }) },
      undefined,
      "This status no longer exists.",
      false
    ],
    [
      "the status changed category",
      {
        serverTask: server({
          listId: listA,
          status: todo,
          statusOptions: [todo, { ...doing, category: "not_started" as const }, done]
        })
      },
      undefined,
      "This status now means something else.",
      true
    ],
    [
      "the task moved to a List whose workflow lacks the status",
      { serverTask: server({ listId: listB, status: todo, statusOptions: [todo, done] }) },
      undefined,
      "The task moved to another List.",
      false
    ],
    [
      "the task moved to a List whose workflow has the status",
      { serverTask: server({ listId: listB, status: todo, statusOptions: [todo, doing, done] }) },
      undefined,
      "The task moved to another List.",
      true
    ],
    [
      "a completed recurring occurrence refused the reopen",
      {
        fields: ["completion"],
        serverTask: server({
          listId: listA,
          status: done,
          statusOptions: [todo, doing, done],
          recurrenceStatus: "active",
          completedAt: "2026-08-27T12:00:00.000Z"
        })
      },
      undefined,
      "This recurring task was completed on another device. Retry reopens it, then sets the status.",
      true
    ],
    [
      // Review runs the rebuild's plan, which checks the definition before it reopens anything.
      "a completed recurring occurrence refused the reopen and the status was removed since",
      {
        fields: ["completion"],
        serverTask: server({
          listId: listA,
          status: done,
          statusOptions: [todo, done],
          recurrenceStatus: "active",
          completedAt: "2026-08-27T12:00:00.000Z"
        })
      },
      undefined,
      "This status no longer exists.",
      false
    ],
    [
      "Statuses were turned off for the task's List",
      { serverTask: server({ listId: listA }) },
      undefined,
      "Statuses are turned off for this task's List.",
      false
    ],
    [
      "a Complete status reached an open recurring occurrence",
      {
        serverTask: server({
          listId: listA,
          status: todo,
          statusOptions: [todo, doing, done],
          recurrenceStatus: "active"
        })
      },
      done,
      "Complete this recurring task with its Complete action.",
      false
    ]
  ] as const)(
    "explains a Status change when %s",
    async (_case, overrides, chosen, summary, retry) => {
      const shown = await review(
        statusConflict(overrides as Partial<PlannerReplicaConflict>, chosen)
      );
      expect(shown.text).toContain(`${summary} ${retained}`);
      expect(shown.text).toContain(`Set status to “${(chosen ?? doing).name}”`);
      expect(shown.retry).toBe(retry);
    }
  );

  describe("Retry where the rebuild can queue it", () => {
    const catalogId = "66666666-6666-4666-8666-666666666666";
    const at = "2026-08-27T12:00:00.000Z";
    /** This device's cached workflows: the global one, and List A's own with `statuses`. */
    const cached = (statuses: ReturnType<typeof definition>[]): StatusCatalogRecord[] => [
      {
        id: "66666666-6666-4666-8666-666666666660",
        entity: {
          id: "66666666-6666-4666-8666-666666666660",
          listId: null,
          inherited: false,
          enabled: true,
          assignByDefault: true,
          version: 1,
          statuses: [todo, doing, done],
          createdAt: at,
          updatedAt: at
        }
      },
      {
        id: catalogId,
        entity: {
          id: catalogId,
          listId: listA,
          inherited: false,
          enabled: true,
          assignByDefault: false,
          version: 1,
          statuses,
          createdAt: at,
          updatedAt: at
        }
      }
    ];
    const queuedChange = (mutation: Record<string, unknown>): PlannerReplicaQueuedChange => ({
      mutationId: "88888888-8888-4888-8888-888888888888",
      taskId: String(mutation.taskId),
      taskTitle: "Queued here",
      mutation: mutationFixture({ ...mutationBase, ...mutation }),
      failed: false
    });
    const listMove = queuedChange({
      kind: "assign-list",
      taskId: conflict.taskId,
      listId: listB,
      previousListId: listA,
      expectedListVersion: 1
    });
    const completion = queuedChange({
      kind: "set-completion",
      taskId: conflict.taskId,
      completed: true
    });
    const reopen = {
      fields: ["completion"],
      serverTask: server({
        listId: listA,
        status: done,
        statusOptions: [todo, doing, done],
        recurrenceStatus: "active",
        completedAt: at
      })
    };
    const pending =
      "Another change to this task is still waiting to sync. Retry is available once it has.";
    const catchingUp =
      "This device is still catching up with this task's statuses. Retry is available once it has.";

    it.each([
      ["a List move is queued for the task", {}, { queuedChanges: [listMove] }, pending, false],
      ["a completion is queued for the task", {}, { queuedChanges: [completion] }, pending, false],
      [
        "a reopen waits for a List move queued for the task",
        reopen,
        { queuedChanges: [listMove] },
        pending,
        false
      ],
      [
        "another field's change is queued for the task",
        {},
        {
          queuedChanges: [
            queuedChange({
              kind: "patch",
              taskId: conflict.taskId,
              values: { title: "Later" },
              expected: { title: "My retained title" }
            })
          ]
        },
        "Status changed on another device.",
        true
      ],
      [
        "a List move is queued for another task",
        {},
        {
          queuedChanges: [
            queuedChange({
              kind: "assign-list",
              taskId: "99999999-9999-4999-8999-999999999999",
              listId: listB,
              previousListId: listA,
              expectedListVersion: 1
            })
          ]
        },
        "Status changed on another device.",
        true
      ],
      [
        "the cached workflow has the status",
        {},
        { statusCatalogs: cached([todo, doing, done]) },
        "Status changed on another device.",
        true
      ],
      [
        "the cached workflow has the status a reopen sets",
        reopen,
        { statusCatalogs: cached([todo, doing, done]) },
        "This recurring task was completed on another device. Retry reopens it, then sets the status.",
        true
      ],
      [
        "the cached workflow lacks the status yet",
        {},
        { statusCatalogs: cached([todo, done]) },
        catchingUp,
        false
      ],
      [
        "the replica cannot answer for the workflows yet",
        {},
        { statusCatalogs: null },
        catchingUp,
        false
      ],
      [
        "the server removed the status the cache still has",
        { serverTask: server({ listId: listA, status: todo, statusOptions: [todo, done] }) },
        { statusCatalogs: cached([todo, doing, done]) },
        "This status no longer exists.",
        false
      ]
    ] as const)(
      "explains a Status change when %s",
      async (_case, overrides, device, summary, retry) => {
        const shown = await review(
          statusConflict(overrides as Partial<PlannerReplicaConflict>),
          null,
          device as Parameters<typeof review>[2]
        );
        expect(shown.text).toContain(`${summary} ${retained}`);
        expect(shown.retry).toBe(retry);
      }
    );

    it("names the List create a queued List move waits for, when this review lists it", async () => {
      const createId = "e0000000-0000-4000-8000-00000000000f";
      const listCreate: PlannerReplicaConflict = {
        ownerId: conflict.ownerId,
        mutationId: createId,
        taskId: listB,
        entityKey: `list:${listB}`,
        mutation: mutationFixture({
          schemaVersion: 1,
          mutationId: createId,
          clientId: "44444444-4444-4444-8444-444444444444",
          clientSequence: "1",
          entityKind: "list",
          entityId: listB,
          baseRevision: null,
          kind: "list-create",
          list: { name: "Errands", icon: null, colorToken: null, parentListId: null, sortKey: 1 }
        }),
        status: "conflict",
        reason: "already-exists",
        fields: [],
        taskTitle: "Errands",
        localTask: null,
        serverTask: null,
        createdAt: conflict.createdAt
      };
      const held = { ...listMove, heldBy: createId };
      const status = statusConflict({});
      await act(async () =>
        root.render(
          <PlannerSyncConflictDialog
            open
            conflicts={[status, listCreate]}
            onOpenChange={vi.fn()}
            onDiscard={vi.fn()}
            onRetry={vi.fn()}
            canRetryReadOnly
            queuedChanges={[held]}
          />
        )
      );
      expect(document.body.textContent).toContain(
        `Another change to this task is waiting for the new List “Errands”, which also needs review here. Retry is available once both have synced. ${retained}`
      );

      // Once that conflict is not in this review, the general wording stays.
      const shown = await review(status, null, { queuedChanges: [held] });
      expect(shown.text).toContain(`${pending} ${retained}`);
      expect(shown.retry).toBe(false);
    });
  });

  it.each([
    [
      "the task moved to another List",
      { fields: ["listId"], serverTask: server({ listId: listB }) },
      "The task moved to another List.",
      false
    ],
    [
      "a chosen label was removed",
      { reason: "deleted" },
      "This change used a label that was removed on another device.",
      false
    ],
    [
      "the List assignments changed elsewhere",
      {},
      "The same task field changed elsewhere before this device synchronized.",
      true
    ]
  ] as const)("explains a List-label change when %s", async (_case, overrides, summary, retry) => {
    const shown = await review(listLabelConflict(overrides as Partial<PlannerReplicaConflict>));
    expect(shown.text).toContain(summary);
    expect(shown.text).toContain("Change List labels");
    expect(shown.text).not.toContain("This task was removed on another device.");
    expect(shown.retry).toBe(retry);
  });
  it.each([
    [
      "its List was archived, named from this device's catalog",
      { archivedLists: new Map([[listA, "Clients"]]), activeLabelIds: new Set<string>() },
      ["listLabels", "archivedList"],
      [],
      "This change used the List “Clients”, which was archived on another device. Restore the List to try the change again."
    ],
    [
      "its List was archived, unknown to this device's catalog",
      null,
      ["listLabels", "archivedList"],
      [],
      "This change used a List that was archived on another device. Restore the List to try the change again."
    ],
    [
      "the one label it added was archived",
      null,
      ["listLabels", "archivedLabel"],
      [],
      "This change added the label “Client”, which was archived on another device. Restore the label to try the change again."
    ],
    [
      "one of the labels it added was archived",
      null,
      ["listLabels", "archivedLabel"],
      [{ id: "77777777-7777-4777-8777-777777777772", name: "Waiting" }],
      "This change added a label that was archived on another device. Restore the label to try the change again."
    ]
  ] as const)(
    "keeps a List-label change for Discard when %s, since resending it conflicts again",
    async (_case, catalog, fields, moreLabels, summary) => {
      const item = listLabelConflict({ fields: [...fields] });
      const mutation = item.mutation as unknown as { labels: { id: string; name: string }[] };
      mutation.labels = [...mutation.labels, ...moreLabels];
      const shown = await review(item, catalog);
      expect(shown.text).toContain(`${summary} ${retained}`);
      expect(shown.retry).toBe(false);
    }
  );
});

describe("PlannerSyncConflictDialog checklist changes", () => {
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

  const item = (index: number, title: string) => ({
    id: `88888888-8888-4888-8888-88888888888${index}`,
    taskId: `99999999-9999-4999-8999-99999999999${index}`,
    title,
    completed: false,
    version: 1
  });
  const first = item(1, "Passport");
  const second = item(2, "Tickets");
  const added = {
    itemId: "88888888-8888-4888-8888-888888888889",
    taskId: "99999999-9999-4999-8999-999999999999",
    title: "Charger"
  };

  /**
   * A conflicted add of Charger, by default between Passport and Tickets, against `server`'s
   * parent.
   */
  function addConflict(
    server: Parameters<typeof syncTask>[0],
    anchors: { afterId: string | null; beforeId: string | null } = {
      afterId: first.id,
      beforeId: second.id
    }
  ): PlannerReplicaConflict {
    return {
      ...conflict,
      mutation: mutationFixture({
        ...mutationBase,
        kind: "checklist-add",
        items: [added],
        ...anchors,
        childListId: null,
        affectedTaskIds: [added.taskId]
      }),
      fields: ["checklist"],
      localTask: syncTask({ id: conflict.taskId, checklistItems: [first, second] }),
      serverTask: syncTask({ id: conflict.taskId, revision: "5", ...server })
    };
  }

  /** The Review text and whether Retry is offered, for one conflict on its own. */
  async function review(item: PlannerReplicaConflict) {
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[item]}
          onOpenChange={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly
        />
      )
    );
    const buttons = [...document.querySelectorAll("button")].map(({ textContent }) => textContent);
    return {
      text: document.body.textContent ?? "",
      retry: buttons.includes("Try my change again")
    };
  }

  const retained = "Your attempted change is retained below.";

  it.each([
    [
      "the checklist changed and a neighbour remains",
      { checklistItems: [second, item(3, "Cash")] },
      "The checklist changed on another device.",
      true
    ],
    [
      // Retry places the item as a first sync of the change would, so Review says where.
      "both of the item's neighbours are gone",
      { checklistItems: [item(3, "Cash")] },
      "The checklist changed on another device, and the items next to it are gone. Retry adds it at the end of the checklist.",
      true
    ],
    [
      "the checklist already has the item",
      {
        checklistItems: [
          first,
          {
            id: added.itemId,
            taskId: added.taskId,
            title: "Charger",
            completed: false,
            version: 1
          },
          second
        ]
      },
      "The checklist already has this item.",
      true
    ],
    [
      // Retry never adds fewer items than the owner did, so a rule the parent now breaks stays
      // for Discard, with the rule's own message.
      "the parent became recurring",
      { checklistItems: [first, second], recurrenceStatus: "active" as const },
      "A recurring task cannot contain checklist tasks.",
      false
    ],
    [
      "the parent became a checklist task",
      { checklistItems: [first, second], parentTaskId: "77777777-7777-4777-8777-777777777777" },
      "A checklist task cannot contain another checklist.",
      false
    ]
  ])("adding an item when %s", async (_case, server, summary, retry) => {
    const shown = await review(addConflict(server));
    expect(shown.text).toContain(`${summary} ${retained}`);
    expect(shown.retry).toBe(retry);
  });

  it("does not say the end when an item added first lost the item after it", async () => {
    // Added before Passport, at the start; Retry keeps it at the start.
    const shown = await review(
      addConflict({ checklistItems: [item(3, "Cash")] }, { afterId: null, beforeId: first.id })
    );
    expect(shown.text).toContain(`The checklist changed on another device. ${retained}`);
    expect(shown.text).not.toContain("at the end");
    expect(shown.retry).toBe(true);
  });

  it("keeps an add that would pass the 100-item limit for Discard", async () => {
    const full = Array.from({ length: 100 }, (_, index) => ({
      id: `88888888-8888-4888-8888-${String(index).padStart(12, "0")}`,
      taskId: `99999999-9999-4999-8999-${String(index).padStart(12, "0")}`,
      title: `Item ${index}`,
      completed: false,
      version: 1
    }));
    const shown = await review(addConflict({ checklistItems: full }));
    expect(shown.text).toContain(`A task can contain at most 100 checklist items. ${retained}`);
    expect(shown.retry).toBe(false);
  });

  const cash = item(3, "Cash");

  /** A conflicted move of Cash, by default between Passport and Tickets, against `server`. */
  function moveConflict(
    server: Parameters<typeof syncTask>[0],
    anchors: { afterId: string | null; beforeId: string | null } = {
      afterId: first.id,
      beforeId: second.id
    }
  ): PlannerReplicaConflict {
    return {
      ...conflict,
      mutation: mutationFixture({
        ...mutationBase,
        kind: "checklist-reorder",
        childTaskId: cash.taskId,
        ...anchors,
        previousAfterId: second.id,
        previousBeforeId: null,
        affectedTaskIds: []
      }),
      fields: ["checklist"],
      localTask: syncTask({ id: conflict.taskId, checklistItems: [first, cash, second] }),
      serverTask: syncTask({ id: conflict.taskId, revision: "5", ...server })
    };
  }

  it.each([
    [
      "the checklist changed and a neighbour remains",
      { checklistItems: [second, cash] },
      "The checklist changed on another device.",
      true
    ],
    [
      // Retry places the item as a first sync of the move would, so Review says where.
      "both of the item's neighbours are gone",
      { checklistItems: [cash, item(4, "Keys")] },
      "The checklist changed on another device, and the items next to it are gone. Retry moves it to the end of the checklist.",
      true
    ],
    [
      // The server applies a move that has nothing to move as done, so Retry resolves.
      "the item left the checklist",
      { checklistItems: [first, second] },
      "This item is no longer on the checklist, so there is nothing to move.",
      true
    ],
    [
      "another device made the same move",
      { checklistItems: [first, cash, second] },
      "This item already follows “Passport” on the checklist.",
      true
    ],
    [
      // The after-anchor wins, so Review names it rather than claiming the whole place.
      "the item follows its after-neighbour, with another item before Tickets",
      { checklistItems: [first, cash, item(4, "Keys"), second] },
      "This item already follows “Passport” on the checklist.",
      true
    ],
    [
      // The server checks no checklist rule for a move, so Retry stays available.
      "the parent became recurring",
      { checklistItems: [first, second, cash], recurrenceStatus: "active" as const },
      "The checklist changed on another device.",
      true
    ]
  ])("moving an item when %s", async (_case, server, summary, retry) => {
    const shown = await review(moveConflict(server));
    expect(shown.text).toContain(`${summary} ${retained}`);
    expect(shown.retry).toBe(retry);
  });

  it.each([
    [
      "comes before its before-neighbour once its after-neighbour is gone",
      { checklistItems: [cash, second] },
      { afterId: item(4, "Keys").id, beforeId: second.id },
      "This item already comes before “Tickets” on the checklist."
    ],
    [
      "is first, where it was moved",
      { checklistItems: [cash, second] },
      { afterId: null, beforeId: first.id },
      "This item is already first on the checklist."
    ],
    [
      "is last once both of its neighbours are gone",
      { checklistItems: [second, cash] },
      { afterId: first.id, beforeId: item(4, "Keys").id },
      "This item is already last on the checklist."
    ]
  ])(
    "says which neighbour placed a moved item that %s",
    async (_case, server, anchors, summary) => {
      const shown = await review(moveConflict(server, anchors));
      expect(shown.text).toContain(`${summary} ${retained}`);
      expect(shown.retry).toBe(true);
    }
  );

  it("does not say the end when an item moved first lost the item after it", async () => {
    // Moved before Passport, to the start; Retry keeps it at the start.
    const shown = await review(
      moveConflict({ checklistItems: [second, cash] }, { afterId: null, beforeId: first.id })
    );
    expect(shown.text).toContain(`The checklist changed on another device. ${retained}`);
    expect(shown.text).not.toContain("to the end");
    expect(shown.retry).toBe(true);
  });

  /** A conflicted removal of Cash, against `server`'s parent. */
  function removeConflict(server: Parameters<typeof syncTask>[0]): PlannerReplicaConflict {
    return {
      ...conflict,
      mutation: mutationFixture({
        ...mutationBase,
        kind: "checklist-remove",
        childTaskId: cash.taskId,
        affectedTaskIds: [cash.taskId]
      }),
      fields: ["checklist"],
      localTask: syncTask({ id: conflict.taskId, checklistItems: [first, second] }),
      serverTask: syncTask({ id: conflict.taskId, revision: "5", ...server })
    };
  }

  it.each([
    [
      "the checklist changed",
      { checklistItems: [first, cash, second, item(4, "Keys")] },
      "The checklist changed on another device. Retry removes the item and moves it to Trash.",
      true
    ],
    [
      // The server applies a removal of an item that is already gone as done, so Retry resolves.
      "the item already left the checklist",
      { checklistItems: [first, second] },
      "This item is no longer on the checklist, so there is nothing to remove.",
      true
    ],
    [
      // The server checks no checklist rule for a removal, so Retry stays available.
      "the parent became recurring",
      { checklistItems: [first, cash, second], recurrenceStatus: "active" as const },
      "The checklist changed on another device. Retry removes the item and moves it to Trash.",
      true
    ]
  ])("removing an item when %s", async (_case, server, summary, retry) => {
    const shown = await review(removeConflict(server));
    expect(shown.text).toContain(`${summary} ${retained}`);
    expect(shown.retry).toBe(retry);
  });

  /** A conflicted Undo of Cash's removal, between Passport and Tickets, for `reason`. */
  function restoreConflict(reason: "changed-field" | "deleted"): PlannerReplicaConflict {
    return {
      ...conflict,
      reason,
      mutation: mutationFixture({
        ...mutationBase,
        kind: "checklist-restore",
        childTaskId: cash.taskId,
        itemId: cash.id,
        itemVersion: cash.version,
        title: cash.title,
        completed: cash.completed,
        afterId: first.id,
        beforeId: second.id,
        affectedTaskIds: [cash.taskId]
      }),
      fields: ["checklist"],
      localTask: syncTask({ id: conflict.taskId, checklistItems: [first, cash, second] }),
      serverTask: syncTask({ id: conflict.taskId, revision: "5", checklistItems: [first, second] })
    };
  }

  // Discard only (`CONFLICT_DISCARD_ONLY_KINDS`): no rebuild puts the item back as it was.
  it.each([
    [
      "the child was deleted forever",
      "deleted" as const,
      "This item was deleted forever on another device, so Undo can't put it back."
    ],
    [
      "the child or the checklist changed",
      "changed-field" as const,
      "This item or its checklist changed on another device, so Undo can't put it back."
    ]
  ])("undoing a removal when %s offers only Discard", async (_case, reason, summary) => {
    const shown = await review(restoreConflict(reason));
    expect(shown.text).toContain(`${summary} ${retained}`);
    expect(shown.retry).toBe(false);
  });

  /** A conflicted split of a 60-minute task into 45 and 15, against `server`. */
  function splitConflict(
    server: Parameters<typeof syncTask>[0] | null,
    reason: PlannerReplicaConflict["reason"] = "changed-field"
  ): PlannerReplicaConflict {
    return {
      ...conflict,
      reason,
      mutation: mutationFixture({
        ...mutationBase,
        kind: "split-duration",
        createdTaskId: "55555555-5555-4555-8555-555555555555",
        originalPlannedMinutes: 45,
        createdPlannedMinutes: 15,
        expectedPlannedMinutes: 60,
        created: {
          title: "My retained title",
          notes: null,
          priority: "none",
          plannedDate: null,
          backlogWeekStart: null,
          plannedStartMinutes: null,
          positionKey: "0000000000000000000000000000000000002000",
          organizationSortKey: 0,
          listId: null,
          dueDate: null,
          dueTime: null,
          labels: []
        },
        affectedTaskIds: ["55555555-5555-4555-8555-555555555555"]
      }),
      fields: server ? ["plannedMinutes"] : [],
      localTask: syncTask({ id: conflict.taskId, plannedMinutes: 45 }),
      serverTask:
        server === null
          ? null
          : syncTask({ id: conflict.taskId, revision: "5", plannedMinutes: 60, ...server })
    };
  }

  // Discard only (`CONFLICT_DISCARD_ONLY_KINDS`): the durations were chosen from the estimate
  // the owner saw, so no second split keeps their choice.
  it.each([
    [
      "the estimate changed",
      { plannedMinutes: 90 },
      "This task's planned time changed on another device, so the split no longer fits it."
    ],
    [
      "the task was completed",
      { completedAt: "2026-08-08T10:00:00.000Z" },
      "A completed task cannot be split."
    ],
    [
      // A rule comes before the estimate, as the server checks it.
      "the task was completed and re-estimated",
      { completedAt: "2026-08-08T10:00:00.000Z", plannedMinutes: 90 },
      "A completed task cannot be split."
    ],
    [
      "the task became recurring and was re-estimated",
      { recurrenceStatus: "active" as const, plannedMinutes: 90 },
      "Recurring tasks cannot be split."
    ],
    [
      "the task became recurring",
      { recurrenceStatus: "active" as const },
      "Recurring tasks cannot be split."
    ],
    [
      "the task joined a checklist",
      { parentTaskId: "66666666-6666-4666-8666-666666666666" },
      "Checklist tasks cannot be split."
    ],
    [
      "the estimate is unchanged",
      {},
      "This task changed on another device, so the split can't be applied."
    ]
  ])("splitting a task when %s offers only Discard", async (_case, server, summary) => {
    const shown = await review(splitConflict(server));
    expect(shown.text).toContain(`${summary} ${retained}`);
    expect(shown.retry).toBe(false);
  });

  it("splitting a task removed on another device offers only Discard", async () => {
    const shown = await review(splitConflict(null, "deleted"));
    expect(shown.text).toContain(`This task was removed on another device. ${retained}`);
    expect(shown.retry).toBe(false);
  });

  /** A conflicted group of two tasks as "Trip", whose sources changed in `fields`. */
  function groupConflict(fields: string[]): PlannerReplicaConflict {
    const sources = [
      "55555555-5555-4555-8555-555555555555",
      "66666666-6666-4666-8666-666666666666"
    ];
    return {
      ...conflict,
      taskTitle: "Trip",
      mutation: mutationFixture({
        ...mutationBase,
        kind: "group-as-checklist",
        baseRevision: null,
        title: "Trip",
        parent: {
          listId: null,
          plannedDate: "2026-08-08",
          backlogWeekStart: null,
          positionKey: "0000000000000000000000000000000000001000",
          organizationSortKey: 0
        },
        sources: sources.map((taskId, index) => ({
          taskId,
          baseRevision: "3",
          itemId: `7777777${index}-7777-4777-8777-777777777777`,
          title: `Source ${index + 1}`,
          completed: false,
          listId: null,
          plannedDate: "2026-08-08",
          backlogWeekStart: null
        })),
        affectedTaskIds: sources
      }),
      fields,
      localTask: null,
      serverTask: null
    };
  }

  const [firstSource, secondSource] = [
    "55555555-5555-4555-8555-555555555555",
    "66666666-6666-4666-8666-666666666666"
  ];
  const errands = "88888888-8888-4888-8888-888888888888";
  const home = "99999999-9999-4999-8999-999999999999";
  // The owner grouped on Saturday, August 8, 2026, which is also their today; Planner's weeks
  // start on Monday, August 3.
  const grouped = "2026-08-08";
  type Placement = {
    listId: string | null;
    plannedDate: string | null;
    backlogWeekStart: string | null;
  };
  const at = (
    plannedDate: string | null,
    listId: string | null = null,
    backlogWeekStart: string | null = null
  ): Placement => ({
    listId,
    plannedDate,
    backlogWeekStart
  });

  /** `groupConflict`, with the sources where the owner grouped them (`[first, second]`). */
  function groupedConflict(fields: readonly string[], from: readonly [Placement, Placement]) {
    const item = groupConflict([...fields]);
    const mutation = item.mutation as unknown as { sources: Placement[] };
    mutation.sources = mutation.sources.map((source, index) => ({ ...source, ...from[index]! }));
    return item;
  }

  /**
   * Review's text and buttons for one group conflict, with the sources where this device shows
   * them (`[first, second]`), or without the device's view; `today` is the owner's today, or
   * null for none.
   */
  async function reviewGroup(
    item: PlannerReplicaConflict,
    placements?: readonly [Placement | undefined, Placement | undefined],
    today: string | null = grouped
  ) {
    const byId =
      placements &&
      new Map([
        [firstSource, placements[0]],
        [secondSource, placements[1]]
      ]);
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[item]}
          onOpenChange={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly
          currentTask={byId && ((taskId) => byId.get(taskId))}
          today={today ?? undefined}
          referenceCatalog={{
            archivedLists: new Map(),
            activeLabelIds: new Set(),
            listNames: new Map([
              [errands, "Errands"],
              [home, "Home"]
            ])
          }}
        />
      )
    );
    return {
      text: document.body.textContent ?? "",
      buttons: [...document.querySelectorAll("button")].map(({ textContent }) => textContent)
    };
  }

  const onDay = "A selected task was planned for another day or week on another device.";
  const inList = "A selected task moved to another List on another device.";
  const both = "A selected task moved on another device.";

  // Group again is keyed to the kind: a group's conflict never carries a server task. It names
  // where it puts the checklist when that differs from what the owner saw, with Planner's day
  // labels, and every task it takes out of where another device moved it.
  it.each([
    [
      "both were planned for tomorrow",
      ["placement"],
      [at(grouped), at(grouped)],
      [at("2026-08-09"), at("2026-08-09")],
      `${onDay} Group again puts the checklist without a List, planned for tomorrow.`
    ],
    [
      "both were planned for a later day this year",
      ["placement"],
      [at(grouped), at(grouped)],
      [at("2026-08-12"), at("2026-08-12")],
      `${onDay} Group again puts the checklist without a List, planned for Wednesday, August 12.`
    ],
    [
      "both were planned for a day next year",
      ["placement"],
      [at(grouped), at(grouped)],
      [at("2027-01-04"), at("2027-01-04")],
      `${onDay} Group again puts the checklist without a List, planned for Monday, January 4, 2027.`
    ],
    [
      "both moved to a List",
      ["listId"],
      [at(grouped), at(grouped)],
      [at(grouped, errands), at(grouped, errands)],
      `${inList} Group again puts the checklist in “Errands”, planned for today.`
    ],
    [
      "both moved to a List this device has no name for",
      ["listId"],
      [at(grouped), at(grouped)],
      [at(grouped, secondSource), at(grouped, secondSource)],
      `${inList} Group again puts the checklist in the List they share, planned for today.`
    ],
    [
      "both moved to a List's backlog for this week",
      ["listId", "placement"],
      [at(grouped), at(grouped)],
      [at(null, errands, "2026-08-03"), at(null, errands, "2026-08-03")],
      `${both} Group again puts the checklist in “Errands”, in this week’s backlog.`
    ],
    [
      "both moved to next week's backlog",
      ["placement"],
      [at(grouped), at(grouped)],
      [at(null, null, "2026-08-10"), at(null, null, "2026-08-10")],
      `${onDay} Group again puts the checklist without a List, in next week’s backlog.`
    ],
    [
      "both moved to a later week's backlog",
      ["placement"],
      [at(grouped), at(grouped)],
      [at(null, null, "2026-08-17"), at(null, null, "2026-08-17")],
      `${onDay} Group again puts the checklist without a List, in the backlog for the week of August 17.`
    ],
    [
      "both moved to Braindump",
      ["placement"],
      [at(grouped), at(grouped)],
      [at(null), at(null)],
      `${onDay} Group again puts the checklist without a List, in Braindump.`
    ],
    [
      "tasks in different Lists, one moved to another List",
      ["listId"],
      [at(grouped, errands), at(grouped)],
      [at(grouped, errands), at(grouped, home)],
      `${inList} Group again puts the checklist without a List, planned for today, and takes “Source 2” out of “Home”.`
    ],
    [
      "tasks on different days, one planned for another day",
      ["placement"],
      [at(grouped), at("2026-08-09")],
      [at(grouped), at("2026-08-12")],
      `${onDay} Group again puts the checklist without a List, in Braindump, and takes “Source 2” off Wednesday, August 12.`
    ],
    [
      "tasks apart, each moved somewhere new",
      ["listId", "placement"],
      [at(grouped, errands), at("2026-08-09")],
      [at(null, home, "2026-08-10"), at("2026-08-12", errands)],
      `${both} Group again puts the checklist without a List, in Braindump, and takes “Source 1” out of “Home” and out of next week’s backlog, “Source 2” out of “Errands” and off Wednesday, August 12.`
    ],
    [
      "tasks in different Lists, one moved out of its List",
      ["listId"],
      [at(grouped, errands), at(grouped, home)],
      [at(grouped, errands), at(grouped)],
      `${inList} Group again groups the same tasks as they are now.`
    ],
    [
      "both are back where they were",
      ["placement"],
      [at(grouped), at(grouped)],
      [at(grouped), at(grouped)],
      `${onDay} Group again groups the same tasks as they are now.`
    ]
  ] as const)(
    "grouping tasks when %s offers Group again",
    async (_case, fields, from, placements, summary) => {
      const shown = await reviewGroup(groupedConflict(fields, from), placements);
      expect(shown.text).toContain(`${summary} ${retained}`);
      expect(shown.buttons).toContain("Group again");
      expect(shown.buttons).not.toContain("Try my change again");
    }
  );

  it("gives the full date without the owner's today", async () => {
    const shown = await reviewGroup(
      groupConflict(["placement"]),
      [at("2026-08-09"), at("2026-08-09")],
      null
    );
    expect(shown.text).toContain(
      `${onDay} Group again puts the checklist without a List, planned for Sunday, August 9, 2026. ${retained}`
    );
  });

  // Grouping tasks that no longer share their day or List would pull them out of where another
  // device put them, and Group again never groups fewer tasks than the owner chose.
  it.each([
    [
      "one was planned for another day",
      ["placement"],
      [at(grouped), at(grouped)],
      [at(grouped), at("2026-08-09")],
      `${onDay} These tasks are no longer on the same day, so they can't be grouped again.`
    ],
    [
      "one was taken out of Braindump",
      ["placement"],
      [at(null), at(null)],
      [at(null), at("2026-08-09")],
      `${onDay} These tasks are no longer all in Braindump, so they can't be grouped again.`
    ],
    [
      "one was taken out of a week's backlog",
      ["placement"],
      [at(null, null, "2026-08-03"), at(null, null, "2026-08-03")],
      [at(null, null, "2026-08-03"), at(grouped)],
      `${onDay} These tasks are no longer in the same week’s backlog, so they can't be grouped again.`
    ],
    [
      "one moved to a List",
      ["listId"],
      [at(grouped), at(grouped)],
      [at(grouped), at(grouped, errands)],
      `${inList} These tasks are no longer all without a List, so they can't be grouped again.`
    ],
    [
      "one moved to another List",
      ["listId"],
      [at(grouped, errands), at(grouped, errands)],
      [at(grouped, errands), at(grouped, home)],
      `${inList} These tasks are no longer in the same List, so they can't be grouped again.`
    ],
    [
      "one moved to a List on another day",
      ["listId", "placement"],
      [at(grouped), at(grouped)],
      [at(grouped), at("2026-08-09", errands)],
      `${both} These tasks are no longer on the same day or all without a List, so they can't be grouped again.`
    ],
    [
      "this device does not show one",
      ["placement"],
      [at(grouped), at(grouped)],
      [at(grouped), undefined],
      `${onDay} This device no longer shows every selected task, so they can't be grouped again.`
    ],
    [
      "a task was deleted",
      ["task"],
      [at(grouped), at(grouped)],
      [at(grouped), at(grouped)],
      "A selected task was deleted or moved to Trash on another device, so the group can't include every task."
    ],
    [
      "a task moved and was deleted",
      ["listId", "task"],
      [at(grouped), at(grouped)],
      [at(grouped, errands), at(grouped, errands)],
      "A selected task was deleted or moved to Trash on another device, so the group can't include every task."
    ],
    [
      "a task joined a checklist",
      ["placement", "parentTaskId"],
      [at(grouped), at(grouped)],
      [at(grouped), at(grouped)],
      "A selected task changed on another device. A checklist task cannot be grouped into another checklist."
    ],
    [
      "a task gained items",
      ["checklist"],
      [at(grouped), at(grouped)],
      [at(grouped), at(grouped)],
      "A selected task changed on another device. A task with checklist items cannot become a checklist task."
    ],
    [
      "a task became recurring",
      ["listId", "recurrence"],
      [at(grouped), at(grouped)],
      [at(grouped, errands), at(grouped, errands)],
      "A selected task changed on another device. Recurring tasks cannot be converted into checklist tasks."
    ],
    [
      "another field changed with the List",
      ["listId", "notes"],
      [at(grouped), at(grouped)],
      [at(grouped, errands), at(grouped, errands)],
      "A selected task changed on another device."
    ],
    [
      "no field is named",
      [],
      [at(grouped), at(grouped)],
      [at(grouped), at(grouped)],
      "A selected task changed on another device."
    ]
  ] as const)(
    "grouping tasks when %s offers only Discard",
    async (_case, fields, from, placements, summary) => {
      const shown = await reviewGroup(groupedConflict(fields, from), placements);
      expect(shown.text).toContain(`${summary} ${retained}`);
      expect(shown.buttons).not.toContain("Group again");
      expect(shown.buttons).not.toContain("Try my change again");
      expect(shown.buttons).toContain("Discard local change");
    }
  );

  it("offers no Group again without this device's view of the tasks", async () => {
    const shown = await reviewGroup(groupConflict(["placement"]));
    expect(shown.text).toContain(`${onDay} ${retained}`);
    expect(shown.buttons).not.toContain("Group again");
  });
});

describe("PlannerSyncConflictDialog List changes (ADR 0055, Track B)", () => {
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

  const [work, home, launch, docs, deep, deepest] = [1, 2, 3, 4, 5, 6].map(
    (suffix) => `a0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
  ) as [string, string, string, string, string, string];
  const retained = "Your attempted change is retained below.";

  /** A projected List entity, as `readProjectedEntities("list")` returns it. */
  function projected(id: string, name: string, overrides: Record<string, unknown> = {}) {
    return {
      id,
      revision: "7",
      pending: false,
      entity: {
        id,
        name,
        icon: null,
        colorToken: "teal",
        parentListId: null,
        sortKey: 1024,
        archivedAt: null,
        hasCustomIcon: false,
        version: 2,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        ...overrides
      }
    };
  }

  const savedCatalog = {
    schemaVersion: 1,
    savedAt: "2026-12-13T10:00:00.000Z",
    lists: [],
    globalLabels: [],
    listLabels: []
  } as unknown as Parameters<typeof conflictReferenceCatalog>[0];

  function catalogWith(...lists: ReturnType<typeof projected>[]) {
    return conflictReferenceCatalog(savedCatalog, lists);
  }

  function listConflict(
    change: Record<string, unknown>,
    values: Partial<PlannerReplicaConflict> = {}
  ): PlannerReplicaConflict {
    return {
      ...conflict,
      taskId: work,
      entityKey: `list:${work}`,
      mutation: mutationFixture({
        schemaVersion: 1,
        mutationId: conflict.mutationId,
        clientId: "44444444-4444-4444-8444-444444444444",
        clientSequence: "1",
        entityKind: "list",
        entityId: work,
        baseRevision: "3",
        ...change
      }),
      reason: "changed-field",
      fields: [],
      taskTitle: "Work",
      localTask: null,
      serverTask: null,
      ...values
    };
  }

  const rename = {
    kind: "list-update",
    values: { name: "Office" },
    expected: { name: "Work" }
  };
  const moveInto = (parentListId: string | null, previousParentListId: string | null = null) => ({
    kind: "list-move",
    parentListId,
    previousParentListId,
    afterId: null,
    beforeId: null,
    sortKey: 1024,
    previousSortKey: 1024
  });

  /** The Review text, the attempted change, and whether Retry is offered, for one conflict. */
  async function review(
    item: PlannerReplicaConflict,
    referenceCatalog: ConflictReferenceCatalog | null,
    canRetryReadOnly = true
  ) {
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[item]}
          onOpenChange={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          canRetryReadOnly={canRetryReadOnly}
          referenceCatalog={referenceCatalog}
        />
      )
    );
    const buttons = [...document.querySelectorAll("button")].map(({ textContent }) => textContent);
    return {
      text: document.body.textContent ?? "",
      retry: buttons.includes("Try my change again"),
      discard: buttons.includes("Discard local change")
    };
  }

  it("says which List detail changed and offers Retry only with the Lists this device shows", async () => {
    const renamed = listConflict(
      {
        ...rename,
        values: { name: "Office", colorToken: null },
        expected: { name: "Work", colorToken: "teal" }
      },
      { fields: ["name", "colorToken"], taskTitle: "Office" }
    );
    const shown = await review(renamed, catalogWith(projected(work, "Studio")));
    expect(shown.text).toContain(
      `This List's name and color changed on another device. ${retained}`
    );
    expect(shown.text).toContain("Rename to “Office” · Remove color");
    expect(shown.text).not.toContain("task");
    expect(shown).toMatchObject({ retry: true, discard: true });

    // Without the projected Lists, the rebuild cannot run, so Review offers none.
    expect((await review(renamed, conflictReferenceCatalog(savedCatalog))).retry).toBe(false);
    expect((await review(renamed, null)).retry).toBe(false);
  });

  it("offers Retry that clears a change the List already shows", async () => {
    const shown = await review(
      listConflict(rename, { fields: ["name"] }),
      catalogWith(projected(work, "Office"))
    );
    expect(shown.text).toContain(`This List already shows your change. ${retained}`);
    expect(shown.retry).toBe(true);
  });

  it("names a move into an archived List and offers Retry only once it is restored", async () => {
    const move = listConflict(moveInto(home), { fields: ["parentListId"] });
    const archived = await review(
      move,
      catalogWith(
        projected(work, "Work"),
        projected(home, "Home", { archivedAt: "2026-12-12T00:00:00.000Z" })
      )
    );
    expect(archived.text).toContain(
      `This change moved the List into “Home”, which was archived on another device. Restore that List to try the change again. ${retained}`
    );
    expect(archived).toMatchObject({ retry: false, discard: true });
    expect(archived.text).toContain("Move List into another List");

    const restored = await review(
      move,
      catalogWith(projected(work, "Work"), projected(home, "Home"))
    );
    expect(restored.text).toContain(`This List moved on another device. ${retained}`);
    expect(restored.retry).toBe(true);
  });

  it("keeps a move that would nest too deeply or into a removed List for Discard", async () => {
    const chain = [
      projected(work, "Work"),
      projected(home, "Home"),
      projected(launch, "Launch", { parentListId: home }),
      projected(docs, "Docs", { parentListId: launch }),
      projected(deep, "Deep", { parentListId: docs }),
      projected(deepest, "Deepest", { parentListId: deep })
    ];
    const nested = await review(listConflict(moveInto(deepest)), catalogWith(...chain));
    expect(nested.text).toContain(
      `Moving the List there now would put it inside itself or nest Lists more than four levels deep. ${retained}`
    );
    expect(nested.retry).toBe(false);
    // Deepest is the fourth nested level, so Work under it would be a fifth; under Deep it fits.
    expect((await review(listConflict(moveInto(deep)), catalogWith(...chain))).retry).toBe(true);

    const gone = await review(listConflict(moveInto(home)), catalogWith(projected(work, "Work")));
    expect(gone.text).toContain(
      `This change moved the List into a List that was removed on another device. ${retained}`
    );
    expect(gone.retry).toBe(false);
  });

  it("says a removed List was removed, never a task, and offers only Discard", async () => {
    for (const reason of ["deleted", "not-found"] as const) {
      const shown = await review(
        listConflict(rename, {
          reason,
          status: reason === "deleted" ? "conflict" : "rejected"
        }),
        catalogWith(projected(home, "Home"))
      );
      expect(shown.text).toContain(`This List was removed on another device. ${retained}`);
      expect(shown.text).not.toContain("This task was removed");
      expect(shown).toMatchObject({ retry: false, discard: true });
    }
    // A conflict that outlived its List in the projection reads the same.
    const unsynced = await review(
      listConflict(rename, { fields: ["name"] }),
      catalogWith({ ...projected(work, "Work"), revision: null as unknown as string })
    );
    expect(unsynced.text).toContain(
      `This List has not synced yet, so the change can be tried again only once it has. ${retained}`
    );
    expect(unsynced.retry).toBe(false);
    const outlived = await review(listConflict(rename, { fields: ["name"] }), catalogWith());
    expect(outlived.text).toContain(`This List was removed on another device. ${retained}`);
    expect(outlived.retry).toBe(false);
  });

  it("never offers Retry for a create, and says why it cannot be created", async () => {
    const create = {
      kind: "list-create",
      baseRevision: null,
      list: { name: "Errands", icon: null, colorToken: null, parentListId: null, sortKey: 1024 }
    };
    const taken = await review(
      listConflict(create, { reason: "already-exists", taskTitle: "Errands" }),
      catalogWith(projected(work, "Work"))
    );
    expect(taken.text).toContain(
      `This List was removed on another device, or its identity is already in use, so it cannot be created again. ${retained}`
    );
    expect(taken.text).toContain("Create List “Errands”");
    expect(taken).toMatchObject({ retry: false, discard: true });

    const invalid = await review(
      listConflict(create, { status: "rejected", reason: "invalid" }),
      catalogWith(projected(work, "Work"))
    );
    expect(invalid.text).toContain(
      `The List it belongs in was removed, or this List would be nested more than four levels deep. ${retained}`
    );
    expect(invalid.retry).toBe(false);

    const archivedParent = await review(
      listConflict(create, { reason: "changed-field", fields: ["parentListId"] }),
      catalogWith(projected(work, "Work"))
    );
    expect(archivedParent.text).toContain(
      `The List it belongs in was archived on another device. ${retained}`
    );
    expect(archivedParent.retry).toBe(false);

    const readOnly = await review(
      listConflict(create, { status: "rejected", reason: "read-only" }),
      catalogWith(projected(work, "Work"))
    );
    expect(readOnly.retry).toBe(false);
  });

  it("offers Retry for a read-only rejection only with writable access", async () => {
    const readOnly = listConflict(
      { kind: "list-set-archived", archived: true, previousArchived: false },
      { status: "rejected", reason: "read-only" }
    );
    const catalog = catalogWith(projected(work, "Work"));
    const blocked = await review(readOnly, catalog, false);
    expect(blocked.text).toContain(
      "Your access changed before this device could upload the change."
    );
    expect(blocked.retry).toBe(false);
    expect((await review(readOnly, catalog, true)).retry).toBe(true);

    const invalidMove = await review(
      listConflict(moveInto(home), { status: "rejected", reason: "invalid" }),
      catalog
    );
    expect(invalidMove.text).toContain(
      `The List could not move there: the destination was removed, or the move would nest Lists more than four levels deep. ${retained}`
    );
    expect(invalidMove.retry).toBe(false);
  });

  it.each([
    [{ kind: "list-set-archived", archived: true, previousArchived: false }, "Archive List"],
    [{ kind: "list-set-archived", archived: false, previousArchived: true }, "Restore List"],
    [moveInto(null), "Reorder List"],
    [moveInto(null, home), "Move List to the top level"],
    [{ kind: "list-update", values: { icon: "cart" }, expected: { icon: null } }, "Change icon"],
    [
      { kind: "list-update", values: { colorToken: "rose" }, expected: { colorToken: null } },
      "Change color"
    ]
  ])("names the attempted List change %#", async (change, label) => {
    const shown = await review(
      listConflict(change, { fields: ["name"] }),
      catalogWith(projected(work, "Work"), projected(home, "Home"))
    );
    expect(shown.text).toContain(label);
  });

  it("reads the projected Lists into the reference catalog", () => {
    const catalog = catalogWith(
      projected(work, "Work", { parentListId: home, archivedAt: "2026-12-12T00:00:00.000Z" })
    );
    expect(catalog?.lists?.get(work)).toEqual({
      id: work,
      name: "Work",
      icon: null,
      colorToken: "teal",
      parentListId: home,
      sortKey: 1024,
      createdAt: "2026-12-01T00:00:00.000Z",
      archived: true,
      revision: "7"
    });
    expect(conflictReferenceCatalog(savedCatalog)?.lists).toBeNull();
    expect(conflictReferenceCatalog(null, [projected(work, "Work")])).toBeNull();
  });
});

describe("PlannerSyncConflictDialog Restore from Trash (ADR 0055, Track B step B4)", () => {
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

  const retained = "Your attempted change is retained below.";
  const trashed = syncTask({ id: conflict.taskId, title: "Retired plan", revision: "4" });

  function restoreConflict(
    status: PlannerReplicaConflict["status"],
    reason: PlannerReplicaConflict["reason"],
    serverTask: PlannerReplicaConflict["serverTask"] = null
  ): PlannerReplicaConflict {
    return {
      ...conflict,
      status,
      reason,
      fields: reason === "changed-field" ? ["lifecycle"] : [],
      mutation: mutationFixture({ ...mutationBase, kind: "restore", task: trashed }),
      taskTitle: "Retired plan",
      localTask: trashed,
      serverTask
    };
  }

  async function review(
    item: PlannerReplicaConflict,
    {
      writable = true,
      onRetry = vi.fn(),
      onOpenChange = vi.fn(),
      referenceCatalog = null,
      currentTask
    }: {
      writable?: boolean;
      onRetry?: (conflict: PlannerReplicaConflict) => Promise<void>;
      onOpenChange?: (open: boolean) => void;
      referenceCatalog?: ConflictReferenceCatalog | null;
      currentTask?: (taskId: string) => GroupSourcePlacement | undefined;
    } = {}
  ) {
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[item]}
          onOpenChange={onOpenChange}
          onDiscard={vi.fn()}
          onRetry={onRetry}
          canRetryReadOnly={writable}
          referenceCatalog={referenceCatalog}
          currentTask={currentTask}
        />
      )
    );
    const buttons = [...document.querySelectorAll("button")].map(({ textContent }) => textContent);
    return {
      text: document.body.textContent ?? "",
      buttons
    };
  }

  const deletedForever =
    "This task was deleted forever on another device, so it can't be restored.";

  // Restore as new task (B4b2): its `CONFLICT_RETRY_REBUILDERS` entry re-creates the task.
  it("offers Restore as new task for a task deleted forever, beside Discard", async () => {
    const shown = await review(restoreConflict("conflict", "deleted"));
    expect(shown.text).toContain(
      `${deletedForever} Restore as new task makes a copy of it. ${retained}`
    );
    expect(shown.text).toContain("Restore “Retired plan” from Trash");
    expect(shown.buttons).toContain("Restore as new task");
    expect(shown.buttons).toContain("Discard local change");
    expect(shown.buttons).not.toContain("Try my change again");
  });

  it("names what the copy leaves out", async () => {
    const detailed = syncTask({
      id: conflict.taskId,
      title: "Retired plan",
      revision: "4",
      attachmentPreview: {
        id: "00000000-0000-4000-8000-0000000000e1",
        filename: "brief.pdf",
        contentType: "application/pdf"
      },
      checklistProgress: { completed: 1, total: 2 },
      origin: { kind: "google_calendar", externalHref: null }
    });
    const shown = await review({
      ...restoreConflict("conflict", "deleted"),
      mutation: mutationFixture({ ...mutationBase, kind: "restore", task: detailed }),
      localTask: detailed
    });
    expect(shown.text).toContain(
      `${deletedForever} Restore as new task makes a copy without its files, checklist items or source link. ${retained}`
    );
  });

  it("names the archived List and the one archived label among several it leaves out", async () => {
    const listId = "00000000-0000-4000-8000-0000000000b1";
    const labelIds = ["c1", "c2", "c3"].map((end) => `00000000-0000-4000-8000-0000000000${end}`);
    const detailed = syncTask({
      id: conflict.taskId,
      title: "Retired plan",
      revision: "4",
      listId,
      labels: [
        { id: labelIds[0]!, name: "Focus" },
        { id: labelIds[1]!, name: "Someday" },
        { id: labelIds[2]!, name: "Errands" }
      ]
    });
    const record = <Entity,>(id: string, entity: Entity) => ({
      id,
      entity,
      revision: "2",
      pending: false
    });
    const label = (id: string, name: string, archivedAt: string | null = null) =>
      record(id, {
        id,
        listId: null,
        name,
        normalizedName: name.toLowerCase(),
        icon: null,
        colorToken: "teal" as const,
        sortKey: null,
        archivedAt,
        hasCustomIcon: false,
        version: 1,
        createdAt: "2026-07-01T00:00:00.000Z",
        updatedAt: "2026-07-01T00:00:00.000Z"
      });
    const catalog = conflictReferenceCatalog(
      {
        schemaVersion: 1,
        savedAt: "2026-07-01T00:00:00.000Z",
        lists: [],
        globalLabels: [],
        listLabels: []
      },
      [
        record(listId, {
          id: listId,
          name: "Work",
          icon: null,
          colorToken: null,
          parentListId: null,
          sortKey: 1024,
          archivedAt: "2026-07-01T00:00:00.000Z",
          hasCustomIcon: false,
          version: 1,
          createdAt: "2026-07-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z"
        })
      ],
      [
        label(labelIds[0]!, "Focus"),
        label(labelIds[1]!, "Someday", "2026-07-01T00:00:00.000Z"),
        label(labelIds[2]!, "Errands")
      ]
    );
    const shown = await review(
      {
        ...restoreConflict("conflict", "deleted"),
        mutation: mutationFixture({ ...mutationBase, kind: "restore", task: detailed }),
        localTask: detailed
      },
      { referenceCatalog: catalog }
    );
    expect(shown.text).toContain(
      `${deletedForever} Restore as new task makes a copy without its archived List “Work” or archived label “Someday”. ${retained}`
    );
  });

  it("says the task is back when it was restored elsewhere before the copy", async () => {
    const item = restoreConflict("conflict", "deleted");
    await review(item, {
      onRetry: vi.fn(async () => {}),
      currentTask: (taskId) =>
        taskId === conflict.taskId
          ? { listId: null, plannedDate: "2026-07-28", backlogWeekStart: null }
          : undefined
    });
    const restore = [...document.querySelectorAll("button")].find(
      ({ textContent }) => textContent === "Restore as new task"
    )!;
    await act(async () => restore.click());
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      "“Retired plan” is already back in your tasks."
    );
  });

  it("offers no copy without write access, and does not mention one", async () => {
    const shown = await review(restoreConflict("conflict", "deleted"), { writable: false });
    expect(shown.text).toContain(`${deletedForever} ${retained}`);
    expect(shown.text).not.toContain("Restore as new task");
    expect(shown.buttons).toContain("Discard local change");
  });

  it("stays open and announces where the task went once the copy is queued", async () => {
    const item = restoreConflict("conflict", "deleted");
    const onRetry = vi.fn(async () => {});
    const onOpenChange = vi.fn();
    await review(item, { onRetry, onOpenChange });
    const restore = [...document.querySelectorAll("button")].find(
      ({ textContent }) => textContent === "Restore as new task"
    )!;
    await act(async () => restore.click());
    expect(onRetry).toHaveBeenCalledWith(item);
    expect(onOpenChange).not.toHaveBeenCalled();
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toBe("Restored “Retired plan” as a new task.");
    expect(document.activeElement).toBe(status);
  });

  // Every other answer stays for Discard: a rebuild would send the same restore again.
  it.each([
    // Only a closed recurring occurrence answers a restore with `changed-field`, and this device
    // never queues one, so it keeps the general wording.
    [
      "the server answers changed-field",
      restoreConflict("conflict", "changed-field", syncTask({ id: conflict.taskId })),
      "The same task field changed elsewhere before this device synchronized."
    ],
    [
      "access changed",
      restoreConflict("rejected", "read-only"),
      "Your access changed before this device could upload the change."
    ]
  ])("offers only Discard when %s", async (_case, item, summary) => {
    const shown = await review(item);
    expect(shown.text).toContain(summary);
    expect(shown.text).toContain("Restore “Retired plan” from Trash");
    expect(shown.buttons).toContain("Discard local change");
    expect(shown.buttons).not.toContain("Restore as new task");
    expect(shown.buttons).not.toContain("Try my change again");
  });
});
