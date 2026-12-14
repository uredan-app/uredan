// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaConflict } from "@/lib/planner-replica";

import {
  conflictReferenceCatalog,
  PlannerSyncConflictDialog,
  type ConflictReferenceCatalog
} from "./planner-sync-conflict-dialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * Review for saved-view changes (ADR 0055, Track B step B3): saved-view wording, and Retry
 * offered exactly where the rebuild (`planSavedViewRetry`) queues.
 */

const [focus, due, later] = [1, 2, 3].map(
  (suffix) => `c0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];
const mutationId = "22222222-2222-4222-8222-222222222222";
const retained = "Your attempted change is retained below.";
const definition = { base: "all", filters: [], sort: "due_asc" };

/** A projected saved-view entity, as `readProjectedEntities("saved-view")` returns it. */
function projectedView(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    revision: "7",
    pending: false,
    entity: {
      id,
      name,
      definition,
      sortKey: 1024,
      archivedAt: null,
      version: 2,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      ...overrides
    }
  };
}

const savedCatalog = {
  schemaVersion: 1,
  savedAt: "2026-12-14T10:00:00.000Z",
  lists: [],
  globalLabels: [],
  listLabels: []
} as unknown as Parameters<typeof conflictReferenceCatalog>[0];

function catalogWith(views: ReturnType<typeof projectedView>[]) {
  return conflictReferenceCatalog(savedCatalog, null, null, views);
}

function viewConflict(
  change: Record<string, unknown>,
  values: Partial<PlannerReplicaConflict> = {}
): PlannerReplicaConflict {
  return {
    ownerId: "11111111-1111-4111-8111-111111111111",
    mutationId,
    taskId: focus,
    entityKey: `saved-view:${focus}`,
    mutation: {
      schemaVersion: 1,
      mutationId,
      clientId: "44444444-4444-4444-8444-444444444444",
      clientSequence: "1",
      entityKind: "saved-view",
      entityId: focus,
      baseRevision: "3",
      ...change
    } as unknown as PlannerReplicaConflict["mutation"],
    status: "conflict",
    reason: "changed-field",
    fields: [],
    taskTitle: "Focus",
    localTask: null,
    serverTask: null,
    createdAt: "2026-12-14T12:00:00.000Z",
    ...values
  };
}

const rename = {
  kind: "saved-view-update",
  values: { name: "Deep" },
  expected: { name: "Focus" }
};

describe("PlannerSyncConflictDialog saved-view changes (ADR 0055, Track B step B3)", () => {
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
    referenceCatalog: ConflictReferenceCatalog | null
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

  it("says which detail changed and offers Retry only with the views this device shows", async () => {
    const changed = viewConflict(
      {
        kind: "saved-view-update",
        values: { name: "Deep", definition: { ...definition, sort: "title_asc" } },
        expected: { name: "Focus", definition }
      },
      { fields: ["name", "definition"], taskTitle: "Deep" }
    );
    const shown = await review(changed, catalogWith([projectedView(focus, "Studio")]));
    expect(shown.text).toContain(
      `This saved view's name and filters changed on another device. ${retained}`
    );
    expect(shown.text).toContain("Rename to “Deep” · Change filters");
    expect(shown.text).not.toContain("task");
    expect(shown).toMatchObject({ retry: true, discard: true });

    expect((await review(changed, conflictReferenceCatalog(savedCatalog))).retry).toBe(false);
    expect((await review(changed, null)).retry).toBe(false);
  });

  it("offers Retry that clears a change the view already shows", async () => {
    const shown = await review(
      viewConflict(rename, { fields: ["name"] }),
      catalogWith([projectedView(focus, "Deep")])
    );
    expect(shown.text).toContain(`This saved view already shows your change. ${retained}`);
    expect(shown.retry).toBe(true);
  });

  it("keeps a rename to a name another view has, archived included, for Discard", async () => {
    const taken = await review(
      viewConflict(rename, { fields: ["name"] }),
      catalogWith([
        projectedView(focus, "Focus"),
        projectedView(due, "DEEP", { archivedAt: "2026-12-10T00:00:00.000Z" })
      ])
    );
    expect(taken.text).toContain(`Another saved view is already named “Deep”. ${retained}`);
    expect(taken).toMatchObject({ retry: false, discard: true });

    const refused = await review(
      viewConflict(rename, { reason: "already-exists" }),
      catalogWith([projectedView(focus, "Focus")])
    );
    expect(refused.text).toContain(`Another saved view is already named “Deep”. ${retained}`);
    expect(refused.retry).toBe(false);
  });

  it("says a removed or unsynced view cannot be retried", async () => {
    for (const reason of ["deleted", "not-found"] as const) {
      const shown = await review(
        viewConflict(rename, {
          reason,
          status: reason === "deleted" ? "conflict" : "rejected"
        }),
        catalogWith([projectedView(due, "Due soon")])
      );
      expect(shown.text).toContain(`This saved view was removed on another device. ${retained}`);
      expect(shown).toMatchObject({ retry: false, discard: true });
    }
    const unsynced = await review(
      viewConflict(rename, { fields: ["name"] }),
      catalogWith([{ ...projectedView(focus, "Focus"), revision: null as unknown as string }])
    );
    expect(unsynced.text).toContain(
      `This saved view has not synced yet, so the change can be tried again only once it has. ${retained}`
    );
    expect(unsynced.retry).toBe(false);
  });

  it("says a refused definition names a List or label that no longer exists", async () => {
    const refused = await review(
      viewConflict(
        {
          kind: "saved-view-update",
          values: { definition: { ...definition, filters: [{ field: "list", ids: [later] }] } },
          expected: { definition }
        },
        { status: "rejected", reason: "invalid", fields: ["definition"] }
      ),
      catalogWith([projectedView(focus, "Focus")])
    );
    expect(refused.text).toContain(
      `Its filters name a List or label that no longer exists. ${retained}`
    );
    expect(refused).toMatchObject({ retry: false, discard: true });
  });

  it("names a reorder, an archive, and a restore, and offers Retry where they still apply", async () => {
    const moved = await review(
      viewConflict(
        {
          kind: "saved-view-move",
          afterId: due,
          beforeId: null,
          sortKey: 3072,
          previousSortKey: 1024
        },
        { fields: ["sortKey"] }
      ),
      catalogWith([
        projectedView(focus, "Focus"),
        projectedView(due, "Due soon", { sortKey: 2048 })
      ])
    );
    expect(moved.text).toContain(`This saved view moved on another device. ${retained}`);
    expect(moved.text).toContain("Reorder saved view");
    expect(moved.retry).toBe(true);

    for (const archived of [true, false]) {
      const shown = await review(
        viewConflict(
          { kind: "saved-view-set-archived", archived, previousArchived: !archived },
          { fields: ["archivedAt"] }
        ),
        catalogWith([projectedView(focus, "Focus")])
      );
      expect(shown.text).toContain(archived ? "Archive saved view" : "Restore saved view");
      expect(shown.text).toContain(
        archived
          ? `This saved view changed on another device. ${retained}`
          : `This saved view already shows your change. ${retained}`
      );
      expect(shown.retry).toBe(true);
    }
  });

  it("never offers Retry for a create, and says why it cannot be created", async () => {
    const create = {
      kind: "saved-view-create",
      baseRevision: null,
      view: { name: "Work focus", definition, sortKey: 4096 }
    };
    const catalog = catalogWith([projectedView(due, "Due soon")]);
    const taken = await review(
      viewConflict(create, { reason: "already-exists", taskTitle: "Work focus" }),
      catalog
    );
    // No view this device shows has the name, so the view's identity is taken (B3b).
    expect(taken.text).toContain(
      `This saved view's identity is already in use, so it cannot be created again. ${retained}`
    );
    expect(taken.text).toContain("Save view “Work focus”");
    expect(taken).toMatchObject({ retry: false, discard: true });
    // Without the views this device shows, Review cannot tell which.
    expect(
      (
        await review(
          viewConflict(create, { reason: "already-exists", taskTitle: "Work focus" }),
          conflictReferenceCatalog(savedCatalog)
        )
      ).text
    ).toContain(
      `This saved view's name is already in use, or its identity is, so it cannot be created again. ${retained}`
    );

    const refused = await review(
      viewConflict(create, { status: "rejected", reason: "invalid" }),
      catalog
    );
    expect(refused.text).toContain(
      `It names a List or label that no longer exists, or you already have 100 saved views. ${retained}`
    );
    expect(refused.retry).toBe(false);
  });
});
