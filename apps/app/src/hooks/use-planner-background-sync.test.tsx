// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaSnapshot } from "@/lib/planner-replica/storage";
import { usePlannerBackgroundSync } from "./use-planner-background-sync";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Snapshot = Pick<PlannerReplicaSnapshot, "initialized" | "pendingCount" | "phase">;

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  vi.restoreAllMocks();
});

function Probe({
  snapshot,
  request
}: {
  snapshot: Snapshot | null;
  request: () => Promise<unknown>;
}) {
  usePlannerBackgroundSync(snapshot, request);
  return null;
}

function mount(snapshot: Snapshot | null) {
  const request = vi.fn(async () => true);
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  const render = (next: Snapshot | null) =>
    act(() => root.render(<Probe snapshot={next} request={request} />));
  render(snapshot);
  return { request, render };
}

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const queued: Snapshot = { initialized: true, pendingCount: 1, phase: "idle" };

describe("usePlannerBackgroundSync (ADR 0057 B)", () => {
  it("registers again on every stuck phase, so a tag used while the tab was open comes back", () => {
    const { request, render } = mount({ ...queued, phase: "error" });
    expect(request).toHaveBeenCalledTimes(1);
    // The browser fired the tag while this tab led, so the drain found it busy. Going offline
    // must register again although changes were already stuck.
    render({ ...queued, phase: "offline" });
    expect(request).toHaveBeenCalledTimes(2);
    render({ ...queued, phase: "syncing" });
    render({ ...queued, phase: "idle" });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("registers when the page is hidden or unloaded with changes still queued", () => {
    const { request, render } = mount(queued);
    expect(request).not.toHaveBeenCalled();
    setVisibility("hidden");
    expect(request).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(request).toHaveBeenCalledTimes(2);
    setVisibility("visible");
    expect(request).toHaveBeenCalledTimes(2);

    render({ ...queued, pendingCount: 0 });
    setVisibility("hidden");
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does nothing before the replica opens", () => {
    const { request } = mount(null);
    setVisibility("hidden");
    expect(request).not.toHaveBeenCalled();
  });
});
