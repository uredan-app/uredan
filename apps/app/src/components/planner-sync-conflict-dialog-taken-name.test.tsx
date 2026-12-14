// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaConflict, PlannerReplicaQueuedChange } from "@/lib/planner-replica";
import {
  TakenNameResolutionError,
  type TakenNameDecision
} from "@/lib/planner-sync-protocol/entity-name-collision";

import {
  conflictReferenceCatalog,
  PlannerSyncConflictDialog,
  type ConflictReferenceCatalog
} from "./planner-sync-conflict-dialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * Review's Use existing and Rename for a label or saved-view create the server refused because
 * its name is taken (ADR 0055, Track B step B3b): which create offers them, the wording, the
 * waiting changes Use existing sets aside, and Rename's field.
 */

const existing = "b0000000-0000-4000-8000-000000000001";
const created = "b0000000-0000-4000-8000-000000000002";
const work = "a0000000-0000-4000-8000-000000000001";
const taskId = "d0000000-0000-4000-8000-00000000000d";
const mutationId = "22222222-2222-4222-8222-222222222222";
const instant = "2026-12-01T00:00:00.000Z";

function projectedLabel(id: string, name: string, overrides: Record<string, unknown> = {}) {
  const { revision = "7", ...entity } = overrides;
  return {
    id,
    revision: revision as string | null,
    pending: revision === null,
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
      createdAt: instant,
      updatedAt: instant,
      ...entity
    }
  };
}

function projectedView(id: string, name: string) {
  return {
    id,
    revision: "7",
    pending: false,
    entity: {
      id,
      name,
      definition: { filters: [] },
      sortKey: 1024,
      archivedAt: null,
      version: 2,
      createdAt: instant,
      updatedAt: instant
    }
  };
}

const savedCatalog = {
  schemaVersion: 1,
  savedAt: "2026-12-13T10:00:00.000Z",
  lists: [{ id: work, name: "Work", archivedAt: null }],
  globalLabels: [],
  listLabels: []
} as unknown as Parameters<typeof conflictReferenceCatalog>[0];

function labelCatalog(labels: ReturnType<typeof projectedLabel>[]) {
  return conflictReferenceCatalog(savedCatalog, null, labels);
}

function refusedLabel(listId: string | null = null): PlannerReplicaConflict {
  return {
    ownerId: "11111111-1111-4111-8111-111111111111",
    mutationId,
    taskId: created,
    entityKey: `label:${created}`,
    mutation: {
      schemaVersion: 1,
      mutationId,
      clientId: "44444444-4444-4444-8444-444444444444",
      clientSequence: "4",
      entityKind: "label",
      entityId: created,
      baseRevision: null,
      kind: "label-create",
      label: { listId, name: "calls", icon: null, colorToken: "rose" }
    } as unknown as PlannerReplicaConflict["mutation"],
    status: "conflict",
    reason: "already-exists",
    fields: [],
    taskTitle: "calls",
    localTask: null,
    serverTask: null,
    createdAt: "2026-12-13T12:00:00.000Z"
  };
}

function refusedView(): PlannerReplicaConflict {
  const conflict = refusedLabel();
  return {
    ...conflict,
    entityKey: `saved-view:${created}`,
    taskTitle: "focus",
    mutation: {
      ...(conflict.mutation as unknown as Record<string, unknown>),
      entityKind: "saved-view",
      kind: "saved-view-create",
      label: undefined,
      view: { name: "focus", definition: { filters: [] }, sortKey: 2048 }
    } as unknown as PlannerReplicaConflict["mutation"]
  };
}

/** The changes waiting for the refused label: a task's labels, and the label's own rename. */
const waiting: PlannerReplicaQueuedChange[] = [
  {
    mutationId: "33333333-3333-4333-8333-333333333331",
    taskId,
    taskTitle: "Call the plumber",
    mutation: {
      kind: "set-labels",
      taskId,
      labels: [{ id: created, name: "calls" }],
      previousLabelIds: []
    } as unknown as PlannerReplicaQueuedChange["mutation"],
    failed: false,
    heldBy: mutationId
  },
  {
    mutationId: "33333333-3333-4333-8333-333333333332",
    taskId: created,
    taskTitle: "Phone",
    mutation: {
      kind: "label-update",
      entityKind: "label",
      entityId: created,
      values: { name: "Phone" },
      expected: { name: "calls" }
    } as unknown as PlannerReplicaQueuedChange["mutation"],
    failed: false,
    heldBy: mutationId
  }
];

describe("PlannerSyncConflictDialog Use existing and Rename (ADR 0055, Track B step B3b)", () => {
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

  async function review(
    conflict: PlannerReplicaConflict,
    referenceCatalog: ConflictReferenceCatalog | null,
    {
      onResolveTakenName = vi.fn(async () => undefined) as (
        conflict: PlannerReplicaConflict,
        decision: TakenNameDecision
      ) => Promise<void>,
      canRetryReadOnly = true,
      withResolver = true
    } = {}
  ) {
    await act(async () =>
      root.render(
        <PlannerSyncConflictDialog
          open
          conflicts={[conflict]}
          queuedChanges={waiting}
          onOpenChange={vi.fn()}
          onDiscard={vi.fn()}
          onRetry={vi.fn()}
          onResolveTakenName={withResolver ? onResolveTakenName : undefined}
          canRetryReadOnly={canRetryReadOnly}
          referenceCatalog={referenceCatalog}
        />
      )
    );
    return { onResolveTakenName };
  }

  const text = () => document.body.textContent ?? "";
  const buttonNamed = (name: string) =>
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name);
  const buttons = () =>
    [...document.querySelectorAll("button")]
      .map(({ textContent }) => textContent)
      .filter(
        (name) =>
          ["Rename", "Discard local change"].includes(name ?? "") ||
          name?.startsWith("Use existing")
      );

  it("offers Use existing, Rename, and Discard for an active label on the server with the name", async () => {
    const { onResolveTakenName } = await review(
      refusedLabel(),
      labelCatalog([projectedLabel(existing, "Calls")])
    );
    expect(text()).toContain(
      "A label named “Calls” already exists. Use it for the changes waiting below, or rename this one."
    );
    expect(buttons()).toEqual(["Discard local change", "Rename", "Use existing “Calls”"]);
    // Use existing sets aside the new label's own rename, and says so before.
    const items = [...document.querySelectorAll("li")].map(({ textContent }) => textContent);
    expect(items).toEqual([
      expect.not.stringContaining("Set aside if you use"),
      expect.stringContaining("Set aside if you use “Calls”")
    ]);

    await act(async () => buttonNamed("Use existing “Calls”")!.click());
    expect(onResolveTakenName).toHaveBeenCalledWith(expect.objectContaining({ mutationId }), {
      action: "use-existing",
      existingId: existing
    });
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toBe("Waiting changes now use “Calls”.");
    expect(document.activeElement).toBe(status);
  });

  it("offers only Rename and Discard for an archived label, a label in another scope, or one not synced yet", async () => {
    await review(
      refusedLabel(),
      labelCatalog([projectedLabel(existing, "Calls", { archivedAt: instant })])
    );
    expect(text()).toContain(
      "A label named “Calls” is archived. Rename this one, or restore “Calls” from Archived items in Tasks instead."
    );
    expect(buttons()).toEqual(["Discard local change", "Rename"]);
    expect(text()).not.toContain("Set aside if you use");

    await review(
      refusedLabel(),
      labelCatalog([projectedLabel(existing, "Calls", { listId: work })])
    );
    expect(text()).toContain(
      "The List “Work” already has a label named “Calls”. Label names are unique across your labels, so rename this one."
    );
    expect(buttons()).toEqual(["Discard local change", "Rename"]);

    await review(refusedLabel(work), labelCatalog([projectedLabel(existing, "Calls")]));
    expect(text()).toContain("A label named “Calls” already exists outside this List.");
    expect(buttons()).toEqual(["Discard local change", "Rename"]);

    await review(
      refusedLabel(),
      labelCatalog([projectedLabel(existing, "Calls", { revision: null })])
    );
    expect(text()).toContain(
      "A label named “Calls” is waiting to sync on this device. Rename this one."
    );
    expect(buttons()).toEqual(["Discard local change", "Rename"]);
  });

  it("offers Discard only for a taken identity, without the labels, read-only, or without the action", async () => {
    await review(refusedLabel(), labelCatalog([projectedLabel(existing, "Errands")]));
    expect(text()).toContain(
      "This label's identity is already in use, so it cannot be created again."
    );
    expect(buttons()).toEqual(["Discard local change"]);

    await review(refusedLabel(), conflictReferenceCatalog(savedCatalog));
    expect(buttons()).toEqual(["Discard local change"]);

    const usable = labelCatalog([projectedLabel(existing, "Calls")]);
    await review(refusedLabel(), usable, { canRetryReadOnly: false });
    expect(buttons()).toEqual(["Discard local change"]);
    expect(text()).not.toContain("Set aside if you use");

    await review(refusedLabel(), usable, { withResolver: false });
    expect(buttons()).toEqual(["Discard local change"]);
  });

  it("names a saved view with the name", async () => {
    await review(
      refusedView(),
      conflictReferenceCatalog(savedCatalog, null, null, [projectedView(existing, "Focus")])
    );
    expect(text()).toContain(
      "A saved view named “Focus” already exists. Use it, or rename this one."
    );
    expect(buttons()).toEqual(["Discard local change", "Rename", "Use existing “Focus”"]);
  });

  it("renames in a field that refuses a taken or empty name where it is typed", async () => {
    const { onResolveTakenName } = await review(
      refusedLabel(),
      labelCatalog([projectedLabel(existing, "Calls")])
    );
    await act(async () => buttonNamed("Rename")!.click());
    const field = document.querySelector<HTMLInputElement>("input")!;
    expect(document.querySelector(`label[for="${field.id}"]`)?.textContent).toBe("New name");
    expect(field.value).toBe("calls");
    expect(document.activeElement).toBe(field);
    expect(buttonNamed("Rename")).toBeUndefined();

    const form = field.closest("form")!;
    await act(async () => form.requestSubmit());
    const refusal = document.querySelector('[role="alert"]')!;
    expect(refusal.textContent).toBe("A label with that name already exists.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe(refusal.id);
    expect(document.activeElement).toBe(field);
    expect(onResolveTakenName).not.toHaveBeenCalled();

    const type = async (value: string) =>
      act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("  ");
    await act(async () => form.requestSubmit());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "A label name must have 1 to 100 characters."
    );

    await type(" Clients ");
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    await act(async () => form.requestSubmit());
    expect(onResolveTakenName).toHaveBeenCalledWith(expect.objectContaining({ mutationId }), {
      action: "rename",
      name: "Clients"
    });
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Renamed to “Clients”.");
    expect(document.querySelector("input")).toBeNull();
  });

  it("keeps the field open with the device's refusal, and Cancel returns focus to Rename", async () => {
    const onResolveTakenName = vi.fn(async () => {
      throw new TakenNameResolutionError("A label with that name already exists.", "name");
    });
    await review(refusedLabel(), labelCatalog([projectedLabel(existing, "Calls")]), {
      onResolveTakenName
    });
    await act(async () => buttonNamed("Rename")!.click());
    const field = document.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(field, "Clients");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => field.closest("form")!.requestSubmit());
    expect(onResolveTakenName).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "A label with that name already exists."
    );
    expect(document.activeElement).toBe(field);

    await act(async () => buttonNamed("Cancel")!.click());
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(buttonNamed("Rename"));
  });

  it("shows any other refusal in the dialog's error line", async () => {
    const onResolveTakenName = vi.fn(async () => {
      throw new TakenNameResolutionError("Another tab is still syncing. Try again in a moment.");
    });
    await review(refusedLabel(), labelCatalog([projectedLabel(existing, "Calls")]), {
      onResolveTakenName
    });
    await act(async () => buttonNamed("Use existing “Calls”")!.click());
    expect(text()).toContain("Another tab is still syncing. Try again in a moment.");
    expect(document.querySelector('[role="status"]')).toBeNull();
  });
});
