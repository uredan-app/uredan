// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import type { StatusCatalogRecord } from "@/lib/task-commands/status";
import { useCachedStatusWorkflows } from "./use-cached-status-workflows";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const GLOBAL = "00000000-0000-4000-8000-0000000000a1";
const instant = "2026-12-12T08:00:00.000Z";

function workflow(name: string): StatusCatalogRecord {
  return {
    id: GLOBAL,
    entity: {
      id: GLOBAL,
      listId: null,
      inherited: false,
      enabled: true,
      assignByDefault: true,
      version: 1,
      statuses: [
        {
          id: "00000000-0000-4000-8000-0000000000b1",
          name,
          colorToken: "stone",
          category: "not_started",
          isDefault: true,
          position: 0
        }
      ],
      createdAt: instant,
      updatedAt: instant
    }
  } as StatusCatalogRecord;
}

type Snapshot = Pick<
  PlannerReplicaSnapshot,
  "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures"
>;

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    phase: "idle",
    lastSyncedAt: instant,
    entityStoresStale: false,
    syncFeatures: { entityKinds: ["status-catalog"], mutationKinds: ["set-status"] },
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
async function mount(read: () => Promise<StatusCatalogRecord[] | null>) {
  const replica = {
    readProjectedEntities: vi.fn(read)
  } as unknown as Pick<PlannerReplica, "readProjectedEntities">;
  const values: (readonly StatusCatalogRecord[] | null)[] = [];
  function Probe({ state }: { state: Snapshot }) {
    values.push(useCachedStatusWorkflows(replica, state));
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
  await render(snapshot());
  return { replica, values, render };
}

describe("useCachedStatusWorkflows", () => {
  it("keeps the previous value, and renders no more, when a sync reads the same workflows", async () => {
    const { replica, values, render } = await mount(async () => [workflow("New")]);
    const first = values.at(-1);
    expect(first).toEqual([workflow("New")]);

    const before = values.length;
    await render(snapshot({ phase: "syncing" }));
    await render(snapshot({ phase: "idle", lastSyncedAt: "2026-12-12T08:05:00.000Z" }));

    expect(replica.readProjectedEntities).toHaveBeenCalledTimes(3);
    // One render for each new snapshot, none for a read that found the same workflows.
    expect(values.length - before).toBe(2);
    expect(values.at(-1)).toBe(first);
  });

  it("returns the new workflows when a sync changes them", async () => {
    let name = "New";
    const { values, render } = await mount(async () => [workflow(name)]);
    name = "Fresh";
    await render(snapshot({ phase: "syncing" }));
    expect(values.at(-1)).toEqual([workflow("Fresh")]);
  });

  it("answers nothing before the server advertises the kind", async () => {
    const { values, render } = await mount(async () => [workflow("New")]);
    await render(snapshot({ syncFeatures: { entityKinds: [], mutationKinds: [] } }));
    expect(values.at(-1)).toBeNull();
  });
});
