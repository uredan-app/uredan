// @vitest-environment happy-dom

import { act, startTransition, use, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAvailableWork, type AvailableWorkDestinationOption } from "./use-available-work";
import { useAzureDevOpsAvailableWork } from "./use-azure-devops-available-work";
import { useLinearAvailableWork } from "./use-linear-available-work";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const owner = "c0000000-0000-4000-8000-000000000001";
const destination = { kind: "planner_date", plannedDate: "2026-07-27" } as const;
const destinations: readonly AvailableWorkDestinationOption[] = [];
const onTaskCreated = () => undefined;
const onCaptureResult = () => undefined;
/** Never settles, so a transition that reads it stays pending. */
const pending = new Promise<never>(() => undefined);
/** Far above the few renders a settled Planner needs, and low enough to stop a loop quickly. */
const RENDER_LIMIT = 60;

let root: Root | null = null;
let renders = 0;
let clearCalls = { github: 0, linear: 0, azure: 0 };
let controls: {
  holdLowPriorityUpdate: () => void;
  setStatus: (status: string) => void;
  rerender: () => void;
};
let shown: {
  linearItems: readonly unknown[];
  azureItems: readonly unknown[];
};

/**
 * The three work-source hooks with the indicator effects Planner and Tasks run while the Braindump
 * rail is shown and no work source is enabled (mock mode, or no connection), plus one state that
 * merges into its current value as Planner's calendar status does.
 */
function PlannerWorkSources() {
  renders += 1;
  if (renders > RENDER_LIMIT) throw new Error("Planner re-rendered without end.");
  const github = useAvailableWork({
    enabled: false,
    seenStateIdentity: owner,
    defaultDestination: destination,
    destinations,
    onTaskCreated
  });
  const linear = useLinearAvailableWork({
    enabled: false,
    ownerId: owner,
    defaultDestination: destination,
    destinations,
    onCaptureResult
  });
  const azure = useAzureDevOpsAvailableWork({
    enabled: false,
    ownerId: owner,
    defaultDestination: destination,
    destinations,
    onCaptureResult
  });
  const [activeWorkRailMode] = useState<"braindump" | "github" | "linear" | "azure_devops">(
    "braindump"
  );
  const [held, setHeld] = useState(false);
  const [, setStatusByDate] = useState<Record<string, string>>({});
  const [, setTick] = useState(0);
  if (held) use(pending);
  controls = {
    holdLowPriorityUpdate: () =>
      startTransition(() => {
        setHeld(true);
        setStatusByDate((current) => ({ ...current, "2026-07-27": "loading" }));
      }),
    setStatus: (status) => setStatusByDate((current) => ({ ...current, "2026-07-27": status })),
    rerender: () => setTick((current) => current + 1)
  };
  shown = { linearItems: linear.items, azureItems: azure.items };

  // The same effects as in Planner and Tasks.
  useEffect(() => {
    if (activeWorkRailMode !== "github") {
      clearCalls.github += 1;
      github.clearNewItemIndicators();
      return;
    }
    if (!github.loaded || github.loading || github.error) return;
    github.markRenderedItemsSeen(github.items);
  }, [
    activeWorkRailMode,
    github.clearNewItemIndicators,
    github.error,
    github.items,
    github.loaded,
    github.loading,
    github.markRenderedItemsSeen
  ]);
  useEffect(() => {
    if (activeWorkRailMode !== "linear") {
      clearCalls.linear += 1;
      linear.clearNewItemIndicators();
      return;
    }
    if (!linear.loaded || linear.loading || linear.error) return;
    linear.markRenderedItemsSeen(linear.items);
  }, [
    activeWorkRailMode,
    linear.clearNewItemIndicators,
    linear.error,
    linear.items,
    linear.loaded,
    linear.loading,
    linear.markRenderedItemsSeen
  ]);
  useEffect(() => {
    if (activeWorkRailMode !== "azure_devops") {
      clearCalls.azure += 1;
      azure.clearNewItemIndicators();
      return;
    }
    if (!azure.loaded || azure.loading || azure.error) return;
    azure.markRenderedItemsSeen(azure.items);
  }, [
    activeWorkRailMode,
    azure.clearNewItemIndicators,
    azure.error,
    azure.items,
    azure.loaded,
    azure.loading,
    azure.markRenderedItemsSeen
  ]);
  return null;
}

async function mount() {
  root = createRoot(document.createElement("div"));
  await act(async () => root?.render(<PlannerWorkSources />));
}

beforeEach(() => {
  renders = 0;
  clearCalls = { github: 0, linear: 0, azure: 0 };
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No request is expected."));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

describe("work-source indicator effects in Planner and Tasks", () => {
  it("keeps the items of a source with no page shown from one render to the next", async () => {
    await mount();
    const before = shown;
    await act(async () => controls.rerender());

    expect(shown.linearItems).toEqual([]);
    expect(shown.linearItems).toBe(before.linearItems);
    expect(shown.azureItems).toBe(before.azureItems);
  });

  it("re-renders nothing when there are no new-item indicators to clear", async () => {
    await mount();
    const settled = { renders, clearCalls: { ...clearCalls } };
    await act(async () => controls.rerender());

    expect(renders).toBe(settled.renders + 1);
    expect(clearCalls).toEqual(settled.clearCalls);
  });

  it("settles while a lower-priority update waits and a later update is replayed", async () => {
    // Planner hydrates at Idle priority, so the updates its effects make on mount wait at that
    // priority. Every more urgent render then replays the later updates of the same state, and
    // the calendar status merge returns a new object each time. An effect that ran on every
    // render and set state kept that going until React stopped with "Maximum update depth
    // exceeded" (#185) and Planner showed its error screen.
    await mount();
    const settled = { renders, clearCalls: { ...clearCalls } };
    await act(async () => controls.holdLowPriorityUpdate());
    await act(async () => controls.setStatus("error"));
    await act(async () => controls.rerender());

    expect(renders - settled.renders).toBeLessThan(10);
    expect(clearCalls).toEqual(settled.clearCalls);
  });
});
