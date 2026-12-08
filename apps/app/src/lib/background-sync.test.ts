import { describe, expect, it, vi } from "vitest";

import { plannerBackgroundSyncWanted, requestPlannerBackgroundSync } from "./background-sync";
import {
  PLANNER_BACKGROUND_SYNC_ENABLED,
  PLANNER_BACKGROUND_SYNC_TAG
} from "./background-sync-config";

function container(registration: Record<string, unknown> | undefined) {
  return { getRegistration: vi.fn(async () => registration as never) };
}

function syncCapable(register = vi.fn(async () => undefined)) {
  return { registration: { active: {}, sync: { register } }, register };
}

describe("Background Sync registration (ADR 0057 B)", () => {
  it("ships switched off, so the page never registers the tag", async () => {
    expect(PLANNER_BACKGROUND_SYNC_ENABLED).toBe(false);
    expect(PLANNER_BACKGROUND_SYNC_TAG).toBe("uredan-outbox");
    const { registration, register } = syncCapable();
    const serviceWorker = container(registration);
    expect(await requestPlannerBackgroundSync({ serviceWorker })).toBe(false);
    expect(serviceWorker.getRegistration).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers the one-shot tag where the browser supports it", async () => {
    const { registration, register } = syncCapable();
    expect(
      await requestPlannerBackgroundSync({ enabled: true, serviceWorker: container(registration) })
    ).toBe(true);
    expect(register).toHaveBeenCalledWith("uredan-outbox");
  });

  it("does nothing without support, a worker, or permission, and never throws", async () => {
    const denied = syncCapable(
      vi.fn(async () => {
        throw new DOMException("Background Sync is disabled.", "NotAllowedError");
      })
    );
    for (const serviceWorker of [
      null,
      container(undefined),
      // Firefox and Safari: a registration without `sync`.
      container({ active: {} }),
      // Installed but not yet active.
      container({ active: null, sync: { register: vi.fn() } }),
      container(denied.registration),
      { getRegistration: vi.fn(async () => Promise.reject(new Error("Blocked."))) }
    ]) {
      expect(await requestPlannerBackgroundSync({ enabled: true, serviceWorker })).toBe(false);
    }
    expect(denied.register).toHaveBeenCalledTimes(1);
  });

  it("asks only while queued changes are stuck offline or after a failed sync", () => {
    const stuck = { initialized: true, pendingCount: 2, phase: "offline" as const };
    expect(plannerBackgroundSyncWanted(stuck)).toBe(true);
    expect(plannerBackgroundSyncWanted({ ...stuck, phase: "error" })).toBe(true);
    expect(plannerBackgroundSyncWanted({ ...stuck, phase: "idle" })).toBe(false);
    expect(plannerBackgroundSyncWanted({ ...stuck, phase: "syncing" })).toBe(false);
    expect(plannerBackgroundSyncWanted({ ...stuck, pendingCount: 0 })).toBe(false);
    expect(plannerBackgroundSyncWanted({ ...stuck, initialized: false })).toBe(false);
  });
});
