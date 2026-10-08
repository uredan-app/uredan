import { describe, expect, it } from "vitest";

import { getPlannerSyncNotification, safeStorageDescription } from "./planner-sync-notice";

describe("planner sync notification", () => {
  it("sanitizes schema internals and requests a persistent retry action", () => {
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 3,
        conflictCount: 0,
        storageError: '[{"origin":"number","code":"not_multiple_of"}]'
      })
    ).toMatchObject({
      tone: "error",
      message: "3 changes could not sync yet",
      description: expect.not.stringContaining("not_multiple_of"),
      action: "retry",
      persistent: true
    });
  });

  it("returns no notification when sync is idle", () => {
    expect(
      getPlannerSyncNotification({
        phase: "idle",
        pendingCount: 0,
        conflictCount: 0
      })
    ).toBeNull();
  });

  it("offers queue review for a failed upload while leaving storage recovery on Retry", () => {
    expect(
      getPlannerSyncNotification({ phase: "error", pendingCount: 2, conflictCount: 0 })
    ).toMatchObject({ action: "review" });
    expect(
      getPlannerSyncNotification({ phase: "error", pendingCount: 0, conflictCount: 0 })
    ).toMatchObject({ action: "retry" });
  });

  it("keeps the error notice from covering its open recovery dialog", () => {
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 2,
        conflictCount: 0,
        reviewOpen: true
      })
    ).toBeNull();
  });

  it("keeps healthy background synchronization silent", () => {
    expect(
      getPlannerSyncNotification({
        phase: "syncing",
        pendingCount: 4,
        conflictCount: 0
      })
    ).toBeNull();
    expect(
      getPlannerSyncNotification({
        phase: "syncing",
        pendingCount: 0,
        conflictCount: 0
      })
    ).toBeNull();
  });

  it("retains offline durability guidance", () => {
    expect(
      getPlannerSyncNotification({
        phase: "offline",
        pendingCount: 2,
        conflictCount: 0
      })
    ).toMatchObject({
      tone: "info",
      message: "Offline · 2 changes saved on this device.",
      persistent: true
    });
  });

  it("keeps plain storage guidance while hiding structured validation payloads", () => {
    expect(safeStorageDescription("Browser storage is unavailable.")).toBe(
      "Browser storage is unavailable."
    );
    expect(safeStorageDescription('[{"origin":"number"}]')).not.toContain("origin");
  });
});
