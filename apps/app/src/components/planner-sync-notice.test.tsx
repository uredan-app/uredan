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

  it("keeps plain storage guidance while hiding structured validation payloads", () => {
    expect(safeStorageDescription("Browser storage is unavailable.")).toBe(
      "Browser storage is unavailable."
    );
    expect(safeStorageDescription('[{"origin":"number"}]')).not.toContain("origin");
  });
});
