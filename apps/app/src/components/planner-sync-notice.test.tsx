import { describe, expect, it } from "vitest";

import { getPlannerSyncNotification, safeStorageDescription } from "./planner-sync-notice";

const DURABILITY_WARNING =
  "Some changes have waited more than 3 days on this device. Go online and open Uredan so they can sync before the browser clears unsynced data.";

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

  it("counts files waiting on this device apart from other changes offline (ADR 0056)", () => {
    const offline = (pendingCount: number, pendingFileCount?: number) =>
      getPlannerSyncNotification({
        phase: "offline",
        pendingCount,
        ...(pendingFileCount === undefined ? {} : { pendingFileCount }),
        conflictCount: 0
      })?.message;
    expect(offline(5, 2)).toBe("Offline · 3 changes and 2 files saved on this device.");
    expect(offline(2, 1)).toBe("Offline · 1 change and 1 file saved on this device.");
    expect(offline(2, 2)).toBe("Offline · 2 files saved on this device.");
    expect(offline(1, 1)).toBe("Offline · 1 file saved on this device.");
    expect(offline(2, 0)).toBe("Offline · 2 changes saved on this device.");
    expect(offline(2)).toBe("Offline · 2 changes saved on this device.");
    // A count from a newer snapshot than the pending count never claims more files than changes.
    expect(offline(1, 3)).toBe("Offline · 1 file saved on this device.");
    expect(offline(0, 1)).toBe("Offline · Your saved tasks are available on this device.");
  });

  it("keeps plain storage guidance while hiding structured validation payloads", () => {
    expect(safeStorageDescription("Browser storage is unavailable.")).toBe(
      "Browser storage is unavailable."
    );
    expect(safeStorageDescription('[{"origin":"number"}]')).not.toContain("origin");
  });

  it("replaces a generic sync failure with a calm reload when this code is too old", () => {
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 2,
        conflictCount: 0,
        updateState: "required"
      })
    ).toEqual({
      tone: "info",
      message: "Update available",
      description: "Reload to finish syncing. 2 changes are saved on this device.",
      action: "reload",
      persistent: true
    });
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 0,
        conflictCount: 0,
        updateState: "required"
      })
    ).toMatchObject({ description: "Reload to keep this planner in sync.", action: "reload" });
  });

  it("keeps conflicts and unsafe storage ahead of the reload notice", () => {
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 1,
        conflictCount: 1,
        updateState: "required"
      })
    ).toMatchObject({ action: "review" });
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 0,
        conflictCount: 0,
        storageError: "Browser storage is unavailable.",
        updateState: "required"
      })
    ).toMatchObject({ tone: "error", action: "retry" });
  });

  it("offers an optional reload only while sync is otherwise healthy", () => {
    expect(
      getPlannerSyncNotification({
        phase: "idle",
        pendingCount: 0,
        conflictCount: 0,
        updateState: "available"
      })
    ).toMatchObject({
      tone: "info",
      message: "Update available",
      description: "Reload when convenient to use the latest version of Uredan.",
      action: "reload"
    });
    // A transient failure and offline guidance keep their existing treatment.
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 1,
        conflictCount: 0,
        updateState: "available"
      })
    ).toMatchObject({ tone: "error", action: "review" });
    expect(
      getPlannerSyncNotification({
        phase: "offline",
        pendingCount: 1,
        conflictCount: 0,
        updateState: "available"
      })
    ).toMatchObject({ message: "Offline · 1 change saved on this device." });
  });

  it("warns about old unsynced changes ahead of routine offline and update notices", () => {
    const durabilityWarning = DURABILITY_WARNING;
    expect(
      getPlannerSyncNotification({
        phase: "offline",
        pendingCount: 2,
        conflictCount: 0,
        durabilityWarning
      })
    ).toEqual({
      tone: "warning",
      message: "Changes waiting to sync",
      description: durabilityWarning,
      persistent: true
    });
    expect(
      getPlannerSyncNotification({
        phase: "idle",
        pendingCount: 1,
        conflictCount: 0,
        durabilityWarning,
        updateState: "available"
      })
    ).toMatchObject({ tone: "warning", message: "Changes waiting to sync", action: "retry" });
  });

  it("keeps conflicts, failures, and required reloads ahead of the durability warning", () => {
    const durabilityWarning = DURABILITY_WARNING;
    expect(
      getPlannerSyncNotification({
        phase: "offline",
        pendingCount: 1,
        conflictCount: 1,
        durabilityWarning
      })
    ).toMatchObject({ tone: "error", action: "review" });
    // A failing sync keeps its error and action, and says why it matters.
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 2,
        conflictCount: 0,
        durabilityWarning
      })
    ).toMatchObject({
      tone: "error",
      message: "2 changes could not sync yet",
      description: durabilityWarning,
      action: "review"
    });
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 2,
        conflictCount: 0,
        storageError: "Browser storage is unavailable.",
        durabilityWarning
      })
    ).toMatchObject({ description: "Browser storage is unavailable.", action: "retry" });
    expect(
      getPlannerSyncNotification({
        phase: "error",
        pendingCount: 2,
        conflictCount: 0,
        durabilityWarning,
        updateState: "required"
      })
    ).toMatchObject({ message: "Update available", action: "reload" });
    expect(
      getPlannerSyncNotification({
        phase: "offline",
        pendingCount: 2,
        conflictCount: 0,
        durabilityWarning,
        reviewOpen: true
      })
    ).toBeNull();
  });
});
