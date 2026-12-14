// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaConflict } from "@/lib/planner-replica";
import { task as syncTask } from "@/lib/planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION } from "@/lib/planner-sync-protocol";

import {
  conflictReferenceCatalog,
  PlannerSyncConflictDialog,
  type ConflictReferenceCatalog
} from "./planner-sync-conflict-dialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * Review for label changes (ADR 0055, Track B step B2), global and List-scoped: label wording,
 * and Retry offered exactly where the rebuild (`planLabelRetry`) queues.
 */

const [deep, errands, home] = [1, 2, 3].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];
const work = "a0000000-0000-4000-8000-000000000001";
const mutationId = "22222222-2222-4222-8222-222222222222";
const retained = "Your attempted change is retained below.";

/** A projected label entity, as `readProjectedEntities("label")` returns it. */
function projectedLabel(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    revision: "7",
    pending: false,
    entity: {
      id,
      listId: null,
      name,
      normalizedName: name.toLowerCase(),
      icon: null,
      colorToken: "teal",
      sortKey: null,
      archivedAt: null,
      hasCustomIcon: false,
      version: 2,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      ...overrides
    }
  };
}

/** A projected List entity, as `readProjectedEntities("list")` returns it. */
function projectedList(name: string, overrides: Record<string, unknown> = {}) {
  return {
    id: work,
    revision: "7",
    pending: false,
    entity: {
      id: work,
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

function catalogWith(
  labels: ReturnType<typeof projectedLabel>[],
  lists: ReturnType<typeof projectedList>[] = [projectedList("Work")]
) {
  return conflictReferenceCatalog(savedCatalog, lists, labels);
}

function labelConflict(
  change: Record<string, unknown>,
  values: Partial<PlannerReplicaConflict> = {}
): PlannerReplicaConflict {
  return {
    ownerId: "11111111-1111-4111-8111-111111111111",
    mutationId,
    taskId: deep,
    entityKey: `label:${deep}`,
    mutation: {
      schemaVersion: 1,
      mutationId,
      clientId: "44444444-4444-4444-8444-444444444444",
      clientSequence: "1",
      entityKind: "label",
      entityId: deep,
      baseRevision: "3",
      ...change
    } as unknown as PlannerReplicaConflict["mutation"],
    status: "conflict",
    reason: "changed-field",
    fields: [],
    taskTitle: "Deep work",
    localTask: null,
    serverTask: null,
    createdAt: "2026-12-13T12:00:00.000Z",
    ...values
  };
}

const rename = {
  kind: "label-update",
  values: { name: "Focus" },
  expected: { name: "Deep work" }
};
const reorder = {
  kind: "label-move",
  afterId: errands,
  beforeId: null,
  sortKey: 2048,
  previousSortKey: null
};

describe("PlannerSyncConflictDialog label changes (ADR 0055, Track B step B2)", () => {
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

  /** The Review text, and whether Retry and Discard are offered, for one conflict. */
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

  it("says which label detail changed and offers Retry only with the labels this device shows", async () => {
    const renamed = labelConflict(
      {
        kind: "label-update",
        values: { name: "Focus", colorToken: "rose" },
        expected: { name: "Deep work", colorToken: "teal" }
      },
      { fields: ["name", "colorToken"], taskTitle: "Focus" }
    );
    const shown = await review(renamed, catalogWith([projectedLabel(deep, "Studio")]));
    expect(shown.text).toContain(
      `This label's name and color changed on another device. ${retained}`
    );
    expect(shown.text).toContain("Rename to “Focus” · Change color");
    expect(shown.text).not.toContain("task");
    expect(shown).toMatchObject({ retry: true, discard: true });

    // Without the projected labels, the rebuild cannot run, so Review offers none.
    expect((await review(renamed, conflictReferenceCatalog(savedCatalog))).retry).toBe(false);
    expect((await review(renamed, null)).retry).toBe(false);
  });

  it("offers Retry that clears a change the label already shows", async () => {
    const shown = await review(
      labelConflict(rename, { fields: ["name"] }),
      catalogWith([projectedLabel(deep, "Focus")])
    );
    expect(shown.text).toContain(`This label already shows your change. ${retained}`);
    expect(shown.retry).toBe(true);
  });

  it("keeps a rename to a name another label has for Discard", async () => {
    const taken = await review(
      labelConflict(rename, { fields: ["name"] }),
      catalogWith([projectedLabel(deep, "Deep work"), projectedLabel(errands, "focus")])
    );
    expect(taken.text).toContain(`Another label is already named “Focus”. ${retained}`);
    expect(taken).toMatchObject({ retry: false, discard: true });

    // The server said so even when this device does not show the other label yet.
    const refused = await review(
      labelConflict(rename, { reason: "already-exists" }),
      catalogWith([projectedLabel(deep, "Deep work")])
    );
    expect(refused.text).toContain(`Another label is already named “Focus”. ${retained}`);
    expect(refused.retry).toBe(false);
  });

  it("names a label whose List was archived and offers Retry only once it is restored", async () => {
    const inWork = [projectedLabel(deep, "Deep work", { listId: work })];
    const conflicted = labelConflict(rename, { fields: ["listId"] });
    const archived = await review(
      conflicted,
      catalogWith(inWork, [projectedList("Work", { archivedAt: "2026-12-12T00:00:00.000Z" })])
    );
    expect(archived.text).toContain(
      `This label's List “Work” was archived on another device. Restore that List to try the change again. ${retained}`
    );
    expect(archived).toMatchObject({ retry: false, discard: true });

    const restored = await review(conflicted, catalogWith(inWork));
    expect(restored.retry).toBe(true);

    const removed = await review(conflicted, catalogWith(inWork, []));
    expect(removed.text).toContain(`This label's List was removed on another device. ${retained}`);
    expect(removed.retry).toBe(false);
  });

  it("says a removed or unsynced label cannot be retried, never naming a task", async () => {
    for (const reason of ["deleted", "not-found"] as const) {
      const shown = await review(
        labelConflict(rename, {
          reason,
          status: reason === "deleted" ? "conflict" : "rejected"
        }),
        catalogWith([projectedLabel(home, "Home")])
      );
      expect(shown.text).toContain(`This label was removed on another device. ${retained}`);
      expect(shown.text).not.toContain("This task was removed");
      expect(shown).toMatchObject({ retry: false, discard: true });
    }
    const unsynced = await review(
      labelConflict(rename, { fields: ["name"] }),
      catalogWith([{ ...projectedLabel(deep, "Deep work"), revision: null as unknown as string }])
    );
    expect(unsynced.text).toContain(
      `This label has not synced yet, so the change can be tried again only once it has. ${retained}`
    );
    expect(unsynced.retry).toBe(false);
  });

  it("names a reorder and offers Retry where it still moves the label", async () => {
    const moved = await review(
      labelConflict(reorder, { fields: ["sortKey"] }),
      catalogWith([projectedLabel(deep, "Deep work"), projectedLabel(errands, "Errands")])
    );
    expect(moved.text).toContain(`This label moved on another device. ${retained}`);
    expect(moved.text).toContain("Reorder label");
    expect(moved.retry).toBe(true);
  });

  it("never offers Retry for a create, and says why it cannot be created", async () => {
    const create = (listId: string | null) => ({
      kind: "label-create",
      baseRevision: null,
      label: { listId, name: "Errands", icon: null, colorToken: "teal" }
    });
    const catalog = catalogWith([projectedLabel(home, "Home")]);
    const taken = await review(
      labelConflict(create(null), { reason: "already-exists", taskTitle: "Errands" }),
      catalog
    );
    // No label this device shows has the name, so the label's identity is taken (B3b).
    expect(taken.text).toContain(
      `This label's identity is already in use, so it cannot be created again. ${retained}`
    );
    expect(taken.text).toContain("Create label “Errands”");
    // Without the labels this device shows, Review cannot tell which.
    expect(
      (
        await review(
          labelConflict(create(null), { reason: "already-exists", taskTitle: "Errands" }),
          conflictReferenceCatalog(savedCatalog)
        )
      ).text
    ).toContain(
      `This label's name is already in use, or its identity is, so it cannot be created again. ${retained}`
    );
    expect(taken).toMatchObject({ retry: false, discard: true });

    const full = await review(
      labelConflict(create(null), { status: "rejected", reason: "invalid" }),
      catalog
    );
    expect(full.text).toContain(`You already have 500 labels. ${retained}`);
    expect(full.retry).toBe(false);

    const scoped = await review(
      labelConflict(create(work), { status: "rejected", reason: "invalid" }),
      catalog
    );
    expect(scoped.text).toContain(
      `The List it belongs in was removed, or it already has 500 labels. ${retained}`
    );

    const archivedList = await review(
      labelConflict(create(work), { reason: "changed-field", fields: ["listId"] }),
      catalog
    );
    expect(archivedList.text).toContain(
      `The List it belongs in was archived on another device. ${retained}`
    );
    expect(archivedList.retry).toBe(false);
  });

  it("offers Retry for a read-only rejection only with writable access", async () => {
    const readOnly = labelConflict(
      { kind: "label-set-archived", archived: true, previousArchived: false },
      { status: "rejected", reason: "read-only" }
    );
    const catalog = catalogWith([projectedLabel(deep, "Deep work")]);
    const blocked = await review(readOnly, catalog, false);
    expect(blocked.text).toContain(
      "Your access changed before this device could upload the change."
    );
    expect(blocked.retry).toBe(false);
    expect((await review(readOnly, catalog, true)).retry).toBe(true);
  });

  it.each([
    [{ kind: "label-set-archived", archived: true, previousArchived: false }, "Archive label"],
    [{ kind: "label-set-archived", archived: false, previousArchived: true }, "Restore label"],
    [{ kind: "label-update", values: { icon: "cart" }, expected: { icon: null } }, "Change icon"],
    [{ kind: "label-update", values: { icon: null }, expected: { icon: "cart" } }, "Remove icon"]
  ])("names the attempted label change %#", async (change, label) => {
    const shown = await review(
      labelConflict(change, { fields: ["name"] }),
      catalogWith([projectedLabel(deep, "Deep work")])
    );
    expect(shown.text).toContain(label);
  });

  it("keeps a label's Retry and a file's actions to their own changes in one Review", async () => {
    // A label rename Retry can rebuild, beside an upload the server could not keep (ADR 0056).
    const taskId = "33333333-3333-4333-8333-333333333333";
    const attachmentId = "55555555-5555-4555-8555-555555555555";
    const fileMutationId = "66666666-6666-4666-8666-666666666666";
    const bytes = new Blob(["receipt"], { type: "text/plain" });
    const renamed = labelConflict(rename, { fields: ["name"] });
    const upload: PlannerReplicaConflict = {
      ownerId: renamed.ownerId,
      mutationId: fileMutationId,
      taskId,
      mutation: {
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        kind: "add-attachment",
        mutationId: fileMutationId,
        clientId: "44444444-4444-4444-8444-444444444444",
        clientSequence: "2",
        taskId,
        baseRevision: "4",
        attachmentId,
        filename: "receipt.txt",
        contentType: "text/plain",
        sizeBytes: bytes.size,
        sha256: "0".repeat(64),
        pathname: null
      },
      status: "rejected",
      reason: "invalid",
      fields: ["attachments"],
      taskTitle: "Expenses",
      localTask: syncTask({ id: taskId, title: "Expenses" }),
      serverTask: syncTask({ id: taskId, title: "Expenses" }),
      createdAt: renamed.createdAt
    };
    const onRetry = vi.fn(async (_conflict: PlannerReplicaConflict) => undefined);
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[renamed, upload]}
          onOpenChange={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={onRetry}
          canRetryReadOnly
          referenceCatalog={catalogWith([projectedLabel(deep, "Studio")])}
          currentTask={(id) =>
            id === taskId
              ? { listId: null, plannedDate: "2026-12-13", backlogWeekStart: null }
              : undefined
          }
          attachmentReview={{
            files: new Map([[attachmentId, { blob: bytes, filename: "receipt.txt" }]]),
            taskFileCounts: new Map([[taskId, 3]])
          }}
        />
      )
    );
    const card = (title: string) =>
      [...document.querySelectorAll("section")].find(
        (section) => section.querySelector("h3")?.textContent === title
      )!;
    const actions = (title: string) =>
      [...card(title).querySelectorAll("button")].map(({ textContent }) => textContent);

    expect(actions("Deep work")).toEqual(["Discard local change", "Try my change again"]);
    expect(actions("Expenses")).toEqual(["Discard local change", "Save file", "Upload again"]);
    expect(card("Deep work").textContent).toContain(
      `This label's name changed on another device. ${retained}`
    );
    expect(card("Expenses").textContent).toContain("Upload again sends the file from this device");

    // Each Retry rebuilds its own change.
    const press = (title: string, label: string) =>
      [...card(title).querySelectorAll("button")].find(({ textContent }) => textContent === label)!;
    await act(async () => press("Deep work", "Try my change again").click());
    await act(async () => press("Expenses", "Upload again").click());
    expect(onRetry.mock.calls.map(([conflict]) => conflict.mutationId)).toEqual([
      mutationId,
      fileMutationId
    ]);
  });

  it("reads the projected labels into the reference catalog", () => {
    const catalog = catalogWith([
      projectedLabel(deep, "Deep work", {
        listId: work,
        sortKey: 2048,
        archivedAt: "2026-12-12T00:00:00.000Z"
      })
    ]);
    expect(catalog?.labels?.get(deep)).toEqual({
      id: deep,
      listId: work,
      name: "Deep work",
      normalizedName: "deep work",
      icon: null,
      colorToken: "teal",
      sortKey: 2048,
      archived: true,
      revision: "7"
    });
    expect(conflictReferenceCatalog(savedCatalog)?.labels).toBeNull();
  });
});
