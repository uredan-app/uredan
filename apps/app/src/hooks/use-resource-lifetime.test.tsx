// @vitest-environment happy-dom

import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createOfflineQuickAddStore } from "@/lib/offline-quick-add-store";
import { createPlannerReplica } from "@/lib/planner-replica";
import { useOfflineQuickAdd } from "./use-offline-quick-add";
import { useResourceLifetime } from "./use-resource-lifetime";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ownerId = "11111111-1111-4111-8111-111111111111";
const entitlement = {
  state: "active" as const,
  canWrite: true,
  writeEndsAt: null
};

let root: Root | null = null;

afterEach(async () => {
  if (!root) return;
  await act(async () => root?.unmount());
  root = null;
});

async function flushEffects(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("useResourceLifetime", () => {
  it("keeps the same resource through Strict Mode replay and closes it on unmount", async () => {
    const resource = { close: vi.fn() };

    function Harness() {
      useResourceLifetime(resource, (ownedResource) => ownedResource.close());
      return null;
    }

    root = createRoot(document.createElement("div"));
    await act(async () =>
      root?.render(
        <StrictMode>
          <Harness />
        </StrictMode>
      )
    );
    expect(resource.close).not.toHaveBeenCalled();

    await act(async () => root?.unmount());
    root = null;
    await flushEffects();

    expect(resource.close).toHaveBeenCalledTimes(1);
  });

  it("closes a replaced resource without closing its replacement", async () => {
    const first = { close: vi.fn() };
    const second = { close: vi.fn() };

    function Harness({ resource }: { resource: { close(): void } }) {
      useResourceLifetime(resource, (ownedResource) => ownedResource.close());
      return null;
    }

    root = createRoot(document.createElement("div"));
    await act(async () => root?.render(<Harness resource={first} />));
    await act(async () => root?.render(<Harness resource={second} />));
    await flushEffects();

    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).not.toHaveBeenCalled();
  });

  it("keeps the offline capture hook online during Strict Mode Effect replay", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    const replica = createPlannerReplica({
      ownerId,
      mode: "mock",
      databaseName: `strict-mode-offline-capture-${crypto.randomUUID()}`,
      indexedDB,
      IDBKeyRange,
      initialTasks: [],
      entitlement
    });
    const store = createOfflineQuickAddStore({
      replica,
      authenticatedOnlineBefore: true,
      lastKnownCanWrite: true,
      online: true
    });
    const dispose = vi.spyOn(store, "dispose");
    const onSyncedTask = vi.fn();

    function Harness() {
      const offlineCapture = useOfflineQuickAdd({
        replica,
        authenticatedOnlineBefore: true,
        canWrite: true,
        onSyncedTask,
        store
      });
      return (
        <output
          data-online={String(offlineCapture.online)}
          data-error={offlineCapture.lastError?.message ?? ""}
        />
      );
    }

    const container = document.createElement("div");
    root = createRoot(container);
    await act(async () =>
      root?.render(
        <StrictMode>
          <Harness />
        </StrictMode>
      )
    );
    await flushEffects();

    const output = container.querySelector("output");
    expect(output?.dataset.error).toBe("");
    expect(output?.dataset.online).toBe("true");
    expect(dispose).not.toHaveBeenCalled();

    await act(async () => root?.unmount());
    root = null;
    await flushEffects();
    expect(dispose).toHaveBeenCalledTimes(1);

    await replica.purge();
    replica.close();
  });
});
