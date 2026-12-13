// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import type { ProjectedEntityRecord } from "@/lib/planner-replica/entity-projection";
import type { CatalogLabel } from "@/lib/task-commands/label-catalog";
import { useProjectedLabels } from "./use-projected-labels";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const instant = "2026-12-13T08:00:00.000Z";
const [HOME, URGENT] = [1, 2].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string];

function record(
  id: string,
  name: string,
  sortKey: number | null,
  pending = false
): ProjectedEntityRecord<"label"> {
  return {
    id,
    revision: "3",
    pending,
    entity: {
      id,
      listId: null,
      name,
      normalizedName: name.toLocaleLowerCase("en-US"),
      icon: null,
      colorToken: "stone",
      sortKey,
      archivedAt: null,
      hasCustomIcon: false,
      version: 1,
      createdAt: instant,
      updatedAt: instant
    }
  } as ProjectedEntityRecord<"label">;
}

type Snapshot = Pick<
  PlannerReplicaSnapshot,
  "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
>;

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    phase: "idle",
    lastSyncedAt: instant,
    entityStoresStale: false,
    syncFeatures: { entityKinds: ["label"], mutationKinds: ["label-create"] },
    queuedChanges: [],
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

async function mount(read: () => Promise<ProjectedEntityRecord<"label">[] | null>) {
  const replica = {
    readProjectedEntities: vi.fn(read)
  } as unknown as Pick<PlannerReplica, "readProjectedEntities">;
  const values: (CatalogLabel[] | null)[] = [];
  function Probe({ state }: { state: Snapshot }) {
    values.push(useProjectedLabels(replica, state).labels);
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

describe("useProjectedLabels", () => {
  it("reads the replica's labels in the server's order: keyed first, then by name", async () => {
    const { replica, values } = await mount(async () => [
      record(URGENT, "Urgent", null),
      record(HOME, "Home", 1024)
    ]);
    expect(replica.readProjectedEntities).toHaveBeenLastCalledWith("label");
    expect(values.at(-1)?.map(({ name }) => name)).toEqual(["Home", "Urgent"]);
  });

  it("reads again when this device queues a label change, and not for a List change", async () => {
    let name = "Home";
    const { replica, values, render } = await mount(async () => [
      record(HOME, name, null, name !== "Home")
    ]);
    const change = (entityKind: string, mutationId: string) =>
      ({ mutationId, mutation: { entityKind } }) as unknown as Snapshot["queuedChanges"][number];
    await render(snapshot({ queuedChanges: [change("list", "m1")] }));
    expect(replica.readProjectedEntities).toHaveBeenCalledTimes(1);
    name = "House";
    await render(snapshot({ queuedChanges: [change("list", "m1"), change("label", "m2")] }));
    expect(replica.readProjectedEntities).toHaveBeenCalledTimes(2);
    expect(values.at(-1)?.[0]).toMatchObject({ name: "House", pending: true });
  });

  it("answers nothing before the server advertises labels, or when the replica cannot", async () => {
    const { values, render } = await mount(async () => null);
    expect(values.at(-1)).toBeNull();
    await render(snapshot({ syncFeatures: { entityKinds: ["list"], mutationKinds: [] } }));
    expect(values.at(-1)).toBeNull();
  });
});
