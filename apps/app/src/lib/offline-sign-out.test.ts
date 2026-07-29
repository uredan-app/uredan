import { describe, expect, it } from "vitest";

import {
  offlineCaptureSignOutWarning,
  requiresOfflineCaptureSignOutWarning,
  type OfflineCaptureSignOutState
} from "./offline-sign-out";

const ready: OfflineCaptureSignOutState = {
  initialized: true,
  checkFailed: false,
  captureCount: 0,
  needsAttentionCount: 0
};

describe("offline capture sign-out guard", () => {
  it("does not interrupt sign-out after an empty account-scoped queue is confirmed", () => {
    expect(requiresOfflineCaptureSignOutWarning(ready)).toBe(false);
  });

  it("warns for pending and failed device-local captures without including titles", () => {
    const state = {
      ...ready,
      captureCount: 3,
      needsAttentionCount: 1
    };

    expect(requiresOfflineCaptureSignOutWarning(state)).toBe(true);
    expect(offlineCaptureSignOutWarning(state)).toEqual({
      title: "Device-local captures have not synced",
      description:
        "3 device-local captures have not synced. 1 needs attention. Signing out anyway discards these captures and any other unsynced planner changes on this device."
    });
  });

  it("fails safe while the queue is still loading or browser storage cannot be checked", () => {
    expect(
      requiresOfflineCaptureSignOutWarning({
        ...ready,
        initialized: false
      })
    ).toBe(true);
    expect(
      offlineCaptureSignOutWarning({
        ...ready,
        initialized: false,
        checkFailed: true
      }).description
    ).toContain("could not check this browser");
  });
});
