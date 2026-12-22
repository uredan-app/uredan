// @vitest-environment happy-dom

import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import { useOfflineQuickAdd, type UseOfflineQuickAddResult } from "./use-offline-quick-add";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const unhandled = vi.fn();
let replica: PlannerReplica;
let root: Root;
let quickAdd: UseOfflineQuickAddResult;

function Harness() {
  quickAdd = useOfflineQuickAdd({
    replica,
    authenticatedOnlineBefore: true,
    canWrite: true,
    onSyncedTask: () => undefined
  });
  return null;
}

/** Lets settled promises run, and Node report the ones nobody handled. */
async function nextTurn(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  // A mock-mode replica needs no server; each case decides how its sync ends.
  replica = createPlannerReplica({
    ownerId: "11111111-1111-4111-8111-111111111111",
    mode: "mock",
    databaseName: `offline-quick-add-hook-${crypto.randomUUID()}`,
    indexedDB,
    IDBKeyRange,
    entitlement: { state: "active", canWrite: true, writeEndsAt: null }
  });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Harness />));
  await vi.waitFor(async () => {
    await nextTurn();
    expect(quickAdd.initialized).toBe(true);
    expect(quickAdd.draining).toBe(false);
  });
  process.on("unhandledRejection", unhandled);
});

afterEach(async () => {
  process.off("unhandledRejection", unhandled);
  unhandled.mockReset();
  await act(async () => root.unmount());
  await replica.purge();
  vi.restoreAllMocks();
});

describe("useOfflineQuickAdd", () => {
  it("keeps the failure of a started drain in lastError without an unhandled rejection", async () => {
    const sync = vi.spyOn(replica, "sync").mockRejectedValue(new Error("Sync is unavailable."));

    await act(async () => quickAdd.startDrain());
    await nextTurn();
    await nextTurn();

    expect(sync).toHaveBeenCalledOnce();
    expect(quickAdd.lastError?.message).toBe("Sync is unavailable.");
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("clears lastError when a later started drain succeeds", async () => {
    vi.spyOn(replica, "sync").mockRejectedValueOnce(new Error("Sync is unavailable."));
    await act(async () => quickAdd.startDrain());
    await nextTurn();
    expect(quickAdd.lastError).not.toBeNull();

    await act(async () => quickAdd.startDrain());

    await vi.waitFor(async () => {
      await nextTurn();
      expect(quickAdd.lastError).toBeNull();
    });
  });

  it("still rejects a drain its caller waits on", async () => {
    vi.spyOn(replica, "sync").mockRejectedValue(new Error("Sync is unavailable."));

    let failure: unknown;
    await act(async () => {
      failure = await quickAdd.drain().catch((error: unknown) => error);
    });

    expect(failure).toEqual(new Error("Sync is unavailable."));
    expect(quickAdd.lastError?.message).toBe("Sync is unavailable.");
  });
});
