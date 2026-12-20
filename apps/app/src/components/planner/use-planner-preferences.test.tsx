// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PLANNER_PREFERENCES_REPLICA_WAIT_MS,
  useProjectedPlannerPreferences,
  type ProjectedPlannerPreferences
} from "@/hooks/use-projected-planner-preferences";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { SYNC_SINGLETON_ENTITY_ID } from "@/lib/planner-sync-protocol";

import { usePlannerPreferences } from "./use-planner-preferences";

/**
 * Planner's preferences (ADR 0055, Track B step B6): the replica's values while it holds them,
 * the server otherwise, at most a second of waiting for the replica, and the load notice only
 * while neither can answer.
 */

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const CAPACITY_NOTICE =
  "Daily capacity could not be loaded. Planner is showing the default 6 hours.";
const PLANNING_NOTICE =
  "Planning preferences could not be loaded. Plan is using 09:00–17:00 and 5-minute increments.";

const replicaValues: ProjectedPlannerPreferences = {
  preferences: {
    dailyCapacityMinutes: 300,
    workingHours: { startMinutes: 480, endMinutes: 960 },
    planningIncrementMinutes: 15
  },
  waiting: false,
  started: true
};
const replicaWaiting: ProjectedPlannerPreferences = {
  preferences: null,
  waiting: true,
  started: false
};
/** The replica's start settled, and it cannot answer. */
const replicaCannotAnswer: ProjectedPlannerPreferences = {
  preferences: null,
  waiting: false,
  started: true
};
/** The wait ran out before the replica's start settled. */
const replicaWaitRanOut: ProjectedPlannerPreferences = {
  preferences: null,
  waiting: false,
  started: false
};

type Result = ReturnType<typeof usePlannerPreferences>;

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let fetcher: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetcher = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  vi.stubGlobal("fetch", fetcher);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

async function mount(projected: ProjectedPlannerPreferences | undefined, timeline = true) {
  const onLoadError = vi.fn();
  const onLoadErrorWithdrawn = vi.fn();
  const values: Result[] = [];
  function Probe({ state }: { state: ProjectedPlannerPreferences | undefined }) {
    values.push(
      usePlannerPreferences({
        mode: "live",
        onLoadError,
        onLoadErrorWithdrawn,
        plannerMode: timeline ? "timeline" : "tasks",
        timelinePanelOpen: false,
        projected: state
      })
    );
    return null;
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const render = async (state: ProjectedPlannerPreferences | undefined) => {
    await act(async () => {
      root!.render(<Probe state={state} />);
    });
    await act(async () => undefined);
  };
  await render(projected);
  return { onLoadError, onLoadErrorWithdrawn, values, render };
}

function urls(): string[] {
  return fetcher.mock.calls.map(([input]) => String(input));
}

describe("usePlannerPreferences", () => {
  it("uses the replica's values offline and asks the server for nothing", async () => {
    const { onLoadError, values } = await mount(replicaValues);
    expect(values.at(-1)).toEqual({
      dailyCapacityMinutes: 300,
      planningIncrementMinutes: 15,
      workingHours: { startMinutes: 480, endMinutes: 960 }
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(onLoadError).not.toHaveBeenCalled();
  });

  it("sends nothing and reports nothing while it waits for the replica, or once it answers", async () => {
    const { onLoadError, values, render } = await mount(replicaWaiting);
    expect(fetcher).not.toHaveBeenCalled();
    expect(onLoadError).not.toHaveBeenCalled();
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(360);
    await render(replicaValues);
    expect(fetcher).not.toHaveBeenCalled();
    expect(onLoadError).not.toHaveBeenCalled();
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(300);
  });

  it("reads the server once the replica cannot answer, and reports its failures once", async () => {
    const { onLoadError, onLoadErrorWithdrawn, values, render } = await mount(replicaWaiting);
    expect(fetcher).not.toHaveBeenCalled();
    await render(replicaCannotAnswer);
    expect(urls().toSorted()).toEqual([
      "/api/preferences/daily-capacity",
      "/api/preferences/planning-increment",
      "/api/preferences/working-hours"
    ]);
    expect(onLoadError.mock.calls.map(([message]) => message).toSorted()).toEqual(
      [CAPACITY_NOTICE, PLANNING_NOTICE].toSorted()
    );
    expect(values.at(-1)).toEqual({
      dailyCapacityMinutes: 360,
      planningIncrementMinutes: 5,
      workingHours: { startMinutes: 540, endMinutes: 1020 }
    });
    // A later read that still cannot answer neither asks again nor reports again.
    await render(replicaWaiting);
    await render(replicaCannotAnswer);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(onLoadError).toHaveBeenCalledTimes(2);
    expect(onLoadErrorWithdrawn).not.toHaveBeenCalled();
  });

  it("withdraws a reported failure once the replica answers after all, and uses its values", async () => {
    const { onLoadError, onLoadErrorWithdrawn, values, render } = await mount(replicaCannotAnswer);
    expect(onLoadError).toHaveBeenCalledTimes(2);
    await render(replicaValues);
    expect(onLoadErrorWithdrawn.mock.calls.map(([message]) => message).toSorted()).toEqual(
      [CAPACITY_NOTICE, PLANNING_NOTICE].toSorted()
    );
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(300);
    // Once withdrawn, nothing is withdrawn again.
    await render(replicaValues);
    expect(onLoadErrorWithdrawn).toHaveBeenCalledTimes(2);
  });

  it("reads the server as before when the replica does not hold the preferences", async () => {
    fetcher.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      const payload = url.endsWith("daily-capacity")
        ? { dailyCapacityMinutes: 420 }
        : url.endsWith("working-hours")
          ? { workingHours: { startMinutes: 600, endMinutes: 1080 } }
          : { planningIncrementMinutes: 30 };
      return new Response(JSON.stringify(payload), {
        headers: { "content-type": "application/json" }
      });
    });
    for (const projected of [undefined, replicaCannotAnswer]) {
      fetcher.mockClear();
      const { onLoadError, values } = await mount(projected);
      expect(urls().toSorted()).toEqual([
        "/api/preferences/daily-capacity",
        "/api/preferences/planning-increment",
        "/api/preferences/working-hours"
      ]);
      expect(values.at(-1)).toEqual({
        dailyCapacityMinutes: 420,
        planningIncrementMinutes: 30,
        workingHours: { startMinutes: 600, endMinutes: 1080 }
      });
      expect(onLoadError).not.toHaveBeenCalled();
      act(() => root?.unmount());
      container?.remove();
    }
  });

  it("keeps a value the server answered before the replica's start settled, until a sync changes it", async () => {
    // The server answers the capacity; the planning read fails.
    fetcher.mockImplementation(async (input: RequestInfo | URL) => {
      if (!String(input).endsWith("daily-capacity")) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ dailyCapacityMinutes: 420 }), {
        headers: { "content-type": "application/json" }
      });
    });
    const { onLoadError, onLoadErrorWithdrawn, values, render } = await mount(replicaWaitRanOut);
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(420);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(PLANNING_NOTICE);
    // The replica answers late, from its last sync: the server's capacity stays, in every render,
    // and the replica's planning values replace the failed read's defaults.
    const lateFrom = values.length;
    await render(replicaValues);
    await render({ ...replicaValues });
    expect(values.slice(lateFrom).map((value) => value.dailyCapacityMinutes)).toEqual(
      values.slice(lateFrom).map(() => 420)
    );
    expect(values.at(-1)).toEqual({
      dailyCapacityMinutes: 420,
      planningIncrementMinutes: 15,
      workingHours: { startMinutes: 480, endMinutes: 960 }
    });
    expect(onLoadErrorWithdrawn).toHaveBeenCalledExactlyOnceWith(PLANNING_NOTICE);
    // A sync brings a different capacity: it is newer, and shows.
    const synced = (dailyCapacityMinutes: number): ProjectedPlannerPreferences => ({
      preferences: { ...replicaValues.preferences!, dailyCapacityMinutes },
      waiting: false,
      started: true
    });
    await render(synced(240));
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(240);
    // From then on the replica's value shows, even one equal to what it showed first.
    await render(synced(300));
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(300);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("takes the replica's values over a server answer given after its start settled", async () => {
    fetcher.mockImplementation(
      async () =>
        new Response(JSON.stringify({ dailyCapacityMinutes: 420 }), {
          headers: { "content-type": "application/json" }
        })
    );
    // Started, without the preferences yet: what it shows later comes from a sync.
    const { values, render } = await mount(replicaCannotAnswer, false);
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(420);
    await render(replicaValues);
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(300);
  });

  it("reports a failed server read at once when there is no replica", async () => {
    const { onLoadError } = await mount(undefined, false);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(CAPACITY_NOTICE);
  });
});

describe("Planner's preferences with the replica's start", () => {
  type Snapshot = Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  >;
  const started = (entityKinds: string[]): Snapshot =>
    ({
      phase: "offline",
      lastSyncedAt: "2026-12-14T08:00:00.000Z",
      entityStoresStale: false,
      syncFeatures: { entityKinds, mutationKinds: [] },
      queuedChanges: []
    }) as Snapshot;
  const starting = { ...started([]), syncFeatures: null } as Snapshot;

  /** Both hooks, as Planner composes them, over a replica holding a 300-minute capacity. */
  async function mountComposed() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const replica = {
      readProjectedEntities: vi.fn(async () => [
        {
          id: SYNC_SINGLETON_ENTITY_ID,
          revision: "3",
          pending: false,
          entity: {
            dailyCapacityMinutes: 300,
            workingHoursStartMinutes: null,
            workingHoursEndMinutes: null,
            planningIncrementMinutes: null
          }
        }
      ])
    } as unknown as Pick<PlannerReplica, "readProjectedEntities">;
    const onLoadError = vi.fn();
    const onLoadErrorWithdrawn = vi.fn();
    const requestedAt: number[] = [];
    fetcher.mockImplementation(async () => {
      requestedAt.push(Date.now());
      throw new TypeError("Failed to fetch");
    });
    const values: Result[] = [];
    function Probe({ snapshot, settled }: { snapshot: Snapshot; settled: boolean }) {
      const projected = useProjectedPlannerPreferences(replica, snapshot, settled);
      values.push(
        usePlannerPreferences({
          mode: "live",
          onLoadError,
          onLoadErrorWithdrawn,
          plannerMode: "tasks",
          timelinePanelOpen: false,
          projected
        })
      );
      return null;
    }
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const mountedAt = Date.now();
    const render = async (snapshot: Snapshot, settled: boolean) => {
      await act(async () => {
        root!.render(<Probe snapshot={snapshot} settled={settled} />);
      });
      await act(async () => undefined);
    };
    const advance = async (ms: number) => {
      await act(async () => {
        vi.advanceTimersByTime(ms);
      });
      await act(async () => undefined);
    };
    await render(starting, false);
    return {
      onLoadError,
      onLoadErrorWithdrawn,
      values,
      render,
      advance,
      replica,
      requestedAt,
      mountedAt
    };
  }

  it("a start that never settles: the request goes out after the limit, and its failure shows today's notice", async () => {
    const { onLoadError, advance, requestedAt, mountedAt } = await mountComposed();
    // The limit is one second, as the UX brief accepts: written out, so changing it fails here.
    expect(PLANNER_PREFERENCES_REPLICA_WAIT_MS).toBe(1_000);
    await advance(999);
    expect(fetcher).not.toHaveBeenCalled();
    expect(onLoadError).not.toHaveBeenCalled();
    await advance(1);
    expect(urls()).toEqual(["/api/preferences/daily-capacity"]);
    expect(requestedAt[0]! - mountedAt).toBe(1_000);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(CAPACITY_NOTICE);
  });

  it("a start that settles after the server answered: the server's value stays until a sync changes the replica's", async () => {
    const { values, render, advance, replica } = await mountComposed();
    fetcher.mockImplementation(
      async () =>
        new Response(JSON.stringify({ dailyCapacityMinutes: 420 }), {
          headers: { "content-type": "application/json" }
        })
    );
    await advance(1_000);
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(420);
    // The replica's start settles with the 300 minutes of its last sync: never shown.
    const lateFrom = values.length;
    await render(started(["planner-preferences"]), true);
    await advance(1_000);
    expect(values.slice(lateFrom).map((value) => value.dailyCapacityMinutes)).toEqual(
      values.slice(lateFrom).map(() => 420)
    );
    // Its next sync brings 240 minutes: that shows.
    vi.mocked(replica.readProjectedEntities).mockResolvedValue([
      {
        id: SYNC_SINGLETON_ENTITY_ID,
        revision: "4",
        pending: false,
        entity: {
          dailyCapacityMinutes: 240,
          workingHoursStartMinutes: null,
          workingHoursEndMinutes: null,
          planningIncrementMinutes: null
        }
      }
    ] as never);
    await render(
      { ...started(["planner-preferences"]), lastSyncedAt: "2026-12-14T08:05:00.000Z" },
      true
    );
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(240);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("the kind off with a normal start: the request goes out as the start settles, before the limit", async () => {
    const { onLoadError, render, advance, requestedAt, mountedAt } = await mountComposed();
    await advance(40);
    expect(fetcher).not.toHaveBeenCalled();
    await render(started([]), true);
    expect(urls()).toEqual(["/api/preferences/daily-capacity"]);
    expect(requestedAt[0]! - mountedAt).toBe(40);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(CAPACITY_NOTICE);
  });

  it("a start that settles after the limit with the row: its values win and the notice is withdrawn", async () => {
    const { onLoadError, onLoadErrorWithdrawn, values, render, advance } = await mountComposed();
    await advance(PLANNER_PREFERENCES_REPLICA_WAIT_MS);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(CAPACITY_NOTICE);
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(360);
    await render(started(["planner-preferences"]), true);
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(300);
    expect(onLoadErrorWithdrawn).toHaveBeenCalledExactlyOnceWith(CAPACITY_NOTICE);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("a normal start with the row: no request, no notice", async () => {
    const { onLoadError, values, render, advance } = await mountComposed();
    await advance(40);
    await render(started(["planner-preferences"]), true);
    await advance(PLANNER_PREFERENCES_REPLICA_WAIT_MS);
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(300);
    expect(fetcher).not.toHaveBeenCalled();
    expect(onLoadError).not.toHaveBeenCalled();
  });
});
