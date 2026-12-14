// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import type { ProjectedEntityRecord } from "@/lib/planner-replica/entity-projection";
import { SYNC_SINGLETON_ENTITY_ID } from "@/lib/planner-sync-protocol";
import {
  useProjectedPlannerPreferences,
  type ProjectedPlannerPreferences
} from "./use-projected-planner-preferences";

/** Planner preferences from the replica (ADR 0055, Track B step B6). */

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const instant = "2026-12-14T08:00:00.000Z";

function record(dailyCapacityMinutes: number): ProjectedEntityRecord<"planner-preferences"> {
  return {
    id: SYNC_SINGLETON_ENTITY_ID,
    revision: "3",
    pending: false,
    entity: {
      dailyCapacityMinutes,
      workingHoursStartMinutes: 480,
      workingHoursEndMinutes: null,
      planningIncrementMinutes: 15
    }
  };
}

type Snapshot = Pick<
  PlannerReplicaSnapshot,
  "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
>;

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    phase: "offline",
    lastSyncedAt: instant,
    entityStoresStale: false,
    syncFeatures: { entityKinds: ["planner-preferences"], mutationKinds: [] },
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

async function mount(
  read: () => Promise<ProjectedEntityRecord<"planner-preferences">[] | null>,
  state: Snapshot = snapshot(),
  initiallySettled = true
) {
  const replica = {
    readProjectedEntities: vi.fn(read)
  } as unknown as Pick<PlannerReplica, "readProjectedEntities">;
  const values: ProjectedPlannerPreferences[] = [];
  function Probe({ state, settled }: { state: Snapshot; settled: boolean }) {
    values.push(useProjectedPlannerPreferences(replica, state, settled));
    return null;
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const render = async (next: Snapshot, settled = true) => {
    await act(async () => {
      root!.render(<Probe state={next} settled={settled} />);
    });
  };
  await render(state, initiallySettled);
  return { replica, values, render };
}

describe("useProjectedPlannerPreferences", () => {
  it("reads the replica's values with defaults, and keeps them across a sync that finds the same", async () => {
    const { replica, values, render } = await mount(async () => [record(300)]);
    expect(values[0]).toEqual({ preferences: null, reading: true });
    const first = values.at(-1)!;
    expect(first).toEqual({
      preferences: {
        dailyCapacityMinutes: 300,
        workingHours: { startMinutes: 480, endMinutes: 1020 },
        planningIncrementMinutes: 15
      },
      reading: false
    });
    expect(replica.readProjectedEntities).toHaveBeenCalledWith("planner-preferences");
    const renders = values.length;
    await render(snapshot({ phase: "syncing" }));
    await render(snapshot({ phase: "idle", lastSyncedAt: "2026-12-14T09:00:00.000Z" }));
    expect(replica.readProjectedEntities).toHaveBeenCalledTimes(3);
    expect(values.at(-1)!.preferences).toBe(first.preferences);
    // Each snapshot renders once; a read that finds the same values adds no render.
    expect(values.length).toBe(renders + 2);
  });

  it("shows new values after a sync brings them", async () => {
    let capacity = 300;
    const { values, render } = await mount(async () => [record(capacity)]);
    capacity = 240;
    await render(snapshot({ phase: "idle" }));
    expect(values.at(-1)!.preferences?.dailyCapacityMinutes).toBe(240);
  });

  it("answers nothing, and reads nothing, while the server does not advertise the kind", async () => {
    const { replica, values } = await mount(
      async () => [record(300)],
      snapshot({ syncFeatures: { entityKinds: ["list"], mutationKinds: [] } })
    );
    expect(values.at(-1)).toEqual({ preferences: null, reading: false });
    expect(replica.readProjectedEntities).not.toHaveBeenCalled();
  });

  it("counts as reading until the replica's start settles, before its advertisement is known", async () => {
    const { replica, values, render } = await mount(
      async () => [record(300)],
      snapshot({ syncFeatures: null }),
      false
    );
    expect(values.at(-1)).toEqual({ preferences: null, reading: true });
    expect(replica.readProjectedEntities).not.toHaveBeenCalled();
    // Started, and the stored advertisement names the kind: the read answers.
    await render(snapshot());
    expect(values.at(-1)?.preferences?.dailyCapacityMinutes).toBe(300);
  });

  it("answers nothing, without waiting, once started with no advertisement, or with no replica", async () => {
    const { values } = await mount(async () => [record(300)], snapshot({ syncFeatures: null }));
    expect(values.at(-1)).toEqual({ preferences: null, reading: false });
  });

  it("stops reading once the replica cannot answer, or its read fails", async () => {
    const { values } = await mount(async () => null);
    expect(values.at(-1)).toEqual({ preferences: null, reading: false });
    const failing = await mount(async () => {
      throw new Error("closed");
    });
    expect(failing.values.at(-1)).toEqual({ preferences: null, reading: false });
  });
});
