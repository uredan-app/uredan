// @vitest-environment happy-dom

/**
 * Route Quick Add's presentation of a refused capture delete (ADR 0034, 2026-11-08 amendment).
 * The offline Quick Add hook is mocked, so its delete rejects with the replica's refusal message;
 * this checks only that the message reaches Quick Add's alert, outside the Quick Add panel, with
 * no Undo offered. The refusal itself is covered through the real replica in
 * `planner-replica-checklist-replay.test.ts`.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfflineCaptureStatusProps } from "@uredan/ui";

import { PlannerQueueRecoveryError } from "@/lib/planner-queue-recovery-error";

const REFUSAL =
  "Another queued change uses this capture or a task made from it. Delete it after it syncs.";

const injected = vi.hoisted(() => ({
  status: null as OfflineCaptureStatusProps | null,
  deleteCapture: (async () => undefined) as (itemId: string) => Promise<void>
}));

vi.mock("@/hooks/use-offline-quick-add", () => ({
  useOfflineQuickAdd: () => ({
    initialized: true,
    online: false,
    draining: false,
    items: [
      {
        id: "capture-1",
        title: "Capture",
        createdAt: "2026-12-12T10:00:00.000Z",
        status: "waiting"
      }
    ],
    storageError: null,
    capture: vi.fn(),
    drain: vi.fn(async () => undefined),
    startDrain: vi.fn(),
    refresh: vi.fn(async () => undefined),
    retry: vi.fn(async () => undefined),
    deleteCapture: (itemId: string) => injected.deleteCapture(itemId),
    undoDelete: vi.fn(async () => undefined),
    copy: vi.fn(async () => ""),
    copyAll: vi.fn(async () => "")
  })
}));
vi.mock("@/hooks/use-planner-tab-replica", () => {
  // Route Quick Add reads the snapshot's advertisement and its queued files; a stable one that
  // advertises nothing and holds no queued change.
  const snapshot = { syncFeatures: null, queuedChanges: [], conflicts: [] };
  return {
    usePlannerTabReplica: () => ({
      initialize: async () => undefined,
      loadTaskMetadataCatalog: async () => null,
      getSnapshot: () => snapshot,
      subscribe: () => () => undefined
    })
  };
});
vi.mock("@/hooks/use-task-creation-drafts", () => ({
  useTaskCreationDrafts: () => ({
    quickAddDraft: { value: { title: "" }, operation: null },
    setQuickAddDraft: vi.fn(),
    setQuickAddOperation: vi.fn(),
    storageError: null
  })
}));
vi.mock("@/components/authenticated-product-shell", () => ({
  useProductShellQuickAdd: () => undefined
}));
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  OfflineCaptureStatus: (props: OfflineCaptureStatusProps) => {
    injected.status = props;
    return null;
  }
}));

const { RouteQuickAdd } = await import("./route-quick-add");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  injected.status = null;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("route Quick Add deleting a device-local capture", () => {
  it("shows a rejected delete's message in its alert and offers no Undo", async () => {
    const deleteCapture = vi.fn(async () => {
      throw new PlannerQueueRecoveryError(REFUSAL);
    });
    injected.deleteCapture = deleteCapture;
    await act(async () => {
      root.render(
        <RouteQuickAdd
          offlineReplicaOwnerId="owner-one"
          offlineReplicaSessionBinding={"a".repeat(64)}
          canWrite
          mode="live"
          today="2026-12-12"
        />
      );
    });
    expect(injected.status?.items).toHaveLength(1);

    await act(async () => {
      injected.status!.onDelete!("capture-1");
    });

    expect(deleteCapture).toHaveBeenCalledWith("capture-1");
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(REFUSAL);
    // The alert wraps rather than truncating, so the whole reason stays readable on a phone.
    expect(alert?.className).not.toMatch(/\btruncate\b|line-clamp/);
    expect(container.textContent).not.toContain("Deleted device-local capture");
  });
});
