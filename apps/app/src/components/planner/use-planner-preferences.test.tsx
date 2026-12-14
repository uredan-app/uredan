// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectedPlannerPreferences } from "@/hooks/use-projected-planner-preferences";

import { usePlannerPreferences } from "./use-planner-preferences";

/**
 * Planner's preferences (ADR 0055, Track B step B6): the replica's values while it holds them,
 * the server otherwise, and the load notice only when neither can answer.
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
  reading: false
};
const replicaReading: ProjectedPlannerPreferences = { preferences: null, reading: true };
const replicaCannotAnswer: ProjectedPlannerPreferences = { preferences: null, reading: false };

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
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

async function mount(projected: ProjectedPlannerPreferences | undefined, timeline = true) {
  const onLoadError = vi.fn();
  const values: Result[] = [];
  function Probe({ state }: { state: ProjectedPlannerPreferences | undefined }) {
    values.push(
      usePlannerPreferences({
        mode: "live",
        onLoadError,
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
  return { onLoadError, values, render };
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

  it("sends nothing and reports nothing while the replica may still answer, or once it does", async () => {
    const { onLoadError, values, render } = await mount(replicaReading);
    expect(fetcher).not.toHaveBeenCalled();
    expect(onLoadError).not.toHaveBeenCalled();
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(360);
    await render(replicaValues);
    expect(fetcher).not.toHaveBeenCalled();
    expect(onLoadError).not.toHaveBeenCalled();
    expect(values.at(-1)?.dailyCapacityMinutes).toBe(300);
  });

  it("reads the server once the replica cannot answer, and reports its failures once", async () => {
    const { onLoadError, values, render } = await mount(replicaReading);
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
    await render(replicaReading);
    await render(replicaCannotAnswer);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(onLoadError).toHaveBeenCalledTimes(2);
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

  it("reports a failed server read at once when there is no replica", async () => {
    const { onLoadError } = await mount(undefined, false);
    expect(onLoadError).toHaveBeenCalledExactlyOnceWith(CAPACITY_NOTICE);
  });
});
