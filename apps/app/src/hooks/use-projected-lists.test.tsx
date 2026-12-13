// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import type { ProjectedEntityRecord } from "@/lib/planner-replica/entity-projection";
import type { CatalogList } from "@/lib/task-commands/catalog";
import { useProjectedLists } from "./use-projected-lists";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const instant = "2026-12-13T08:00:00.000Z";
const WORK = "a0000000-0000-4000-8000-000000000001";

function record(name: string, pending = false): ProjectedEntityRecord<"list"> {
  return {
    id: WORK,
    revision: "3",
    pending,
    entity: {
      id: WORK,
      name,
      icon: null,
      colorToken: null,
      parentListId: null,
      sortKey: 1024,
      archivedAt: null,
      hasCustomIcon: false,
      version: 1,
      createdAt: instant,
      updatedAt: instant
    }
  } as ProjectedEntityRecord<"list">;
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
    syncFeatures: { entityKinds: ["list"], mutationKinds: ["list-create"] },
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

async function mount(read: () => Promise<ProjectedEntityRecord<"list">[] | null>) {
  const replica = {
    readProjectedEntities: vi.fn(read)
  } as unknown as Pick<PlannerReplica, "readProjectedEntities">;
  const values: (CatalogList[] | null)[] = [];
  let show!: (lists: CatalogList[]) => void;
  function Probe({ state }: { state: Snapshot }) {
    const projected = useProjectedLists(replica, state);
    values.push(projected.lists);
    show = projected.show;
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
  return { replica, values, render, show: (lists: CatalogList[]) => act(() => show(lists)) };
}

describe("useProjectedLists", () => {
  it("reads the replica's Lists, and keeps the same value when a sync finds the same Lists", async () => {
    const { replica, values, render } = await mount(async () => [record("Work")]);
    const first = values.at(-1);
    expect(first?.map(({ name, revision }) => ({ name, revision }))).toEqual([
      { name: "Work", revision: "3" }
    ]);
    await render(snapshot({ phase: "syncing" }));
    expect(replica.readProjectedEntities).toHaveBeenLastCalledWith("list");
    expect(values.at(-1)).toBe(first);
  });

  it("reads again when this device queues a List change", async () => {
    let name = "Work";
    const { replica, values, render } = await mount(async () => [record(name, name !== "Work")]);
    name = "Office";
    await render(
      snapshot({
        queuedChanges: [
          {
            mutationId: "m1",
            mutation: { entityKind: "list" }
          } as unknown as Snapshot["queuedChanges"][number]
        ]
      })
    );
    expect(replica.readProjectedEntities).toHaveBeenCalledTimes(2);
    expect(values.at(-1)?.[0]).toMatchObject({ name: "Office", pending: true });
  });

  it("does not read for a queued change of another kind", async () => {
    const { replica, render } = await mount(async () => [record("Work")]);
    await render(
      snapshot({
        queuedChanges: [
          {
            mutationId: "m1",
            mutation: { kind: "complete" }
          } as unknown as Snapshot["queuedChanges"][number]
        ]
      })
    );
    expect(replica.readProjectedEntities).toHaveBeenCalledTimes(1);
  });

  it("answers nothing before the server advertises Lists, or when the replica cannot", async () => {
    const { values, render } = await mount(async () => null);
    expect(values.at(-1)).toBeNull();
    await render(snapshot({ syncFeatures: { entityKinds: [], mutationKinds: [] } }));
    expect(values.at(-1)).toBeNull();
  });

  it("shows the Lists a command read after saving", async () => {
    const { values, show } = await mount(async () => [record("Work")]);
    const lists = [{ ...values.at(-1)![0]!, name: "Office", pending: true }];
    show(lists);
    expect(values.at(-1)).toBe(lists);
  });
});
