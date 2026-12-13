// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { useLabelCacheServed } from "./use-label-cache-served";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const instant = "2026-12-13T08:00:00.000Z";

type Snapshot = Pick<
  PlannerReplicaSnapshot,
  "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures"
>;

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    phase: "idle",
    lastSyncedAt: instant,
    entityStoresStale: false,
    syncFeatures: { entityKinds: ["label"], mutationKinds: ["set-list-labels"] },
    ...overrides
  } as Snapshot;
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

/** Renders the hook and records each value a render returned. */
async function mount(read: () => Promise<unknown[] | null>, initial: Snapshot = snapshot()) {
  const replica = {
    readProjectedEntities: vi.fn(read)
  } as unknown as Pick<PlannerReplica, "readProjectedEntities">;
  const values: boolean[] = [];
  function Probe({ state }: { state: Snapshot }) {
    values.push(useLabelCacheServed(replica, state));
    return null;
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const render = async (state: Snapshot) => {
    await act(async () => {
      root!.render(<Probe state={state} />);
    });
  };
  await render(initial);
  return { replica, values, render };
}

describe("useLabelCacheServed", () => {
  it("answers whether the replica serves the label cache, even when it holds no labels", async () => {
    const { replica, values } = await mount(async () => []);
    expect(replica.readProjectedEntities).toHaveBeenCalledWith("label");
    expect(values.at(-1)).toBe(true);
  });

  it("answers false while the replica cannot answer for labels, or the read fails", async () => {
    expect((await mount(async () => null)).values.at(-1)).toBe(false);
    act(() => root?.unmount());
    expect(
      (
        await mount(async () => {
          throw new Error("closed");
        })
      ).values.at(-1)
    ).toBe(false);
  });

  it("reads again when a sync starts or ends, so a cache served later counts", async () => {
    let served = false;
    const { replica, values, render } = await mount(async () => (served ? [] : null));
    expect(values.at(-1)).toBe(false);
    served = true;
    await render(snapshot({ phase: "syncing" }));
    expect(replica.readProjectedEntities).toHaveBeenCalledTimes(2);
    expect(values.at(-1)).toBe(true);
  });

  it("reads nothing, and answers false, until the server advertises both the kind and set-list-labels", async () => {
    for (const syncFeatures of [
      null,
      { entityKinds: [], mutationKinds: ["set-list-labels"] },
      { entityKinds: ["label"], mutationKinds: [] }
    ] as Snapshot["syncFeatures"][]) {
      const { replica, values } = await mount(async () => [], snapshot({ syncFeatures }));
      expect(replica.readProjectedEntities).not.toHaveBeenCalled();
      expect(values.at(-1)).toBe(false);
      act(() => root?.unmount());
    }
  });

  it("answers false at once when the advertisement is withdrawn", async () => {
    const { values, render } = await mount(async () => []);
    expect(values.at(-1)).toBe(true);
    await render(snapshot({ syncFeatures: { entityKinds: [], mutationKinds: [] } }));
    expect(values.at(-1)).toBe(false);
  });
});
