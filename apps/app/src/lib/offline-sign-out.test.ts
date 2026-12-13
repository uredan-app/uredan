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

  it("names the files on this device that have not synced, when there are any", () => {
    const one = { ...ready, captureCount: 1, fileCount: 1 };
    const many = { ...ready, captureCount: 3, needsAttentionCount: 1, fileCount: 2 };

    expect(offlineCaptureSignOutWarning(one).description).toBe(
      "1 device-local capture has not synced. Signing out anyway discards this capture, 1 file, and any other unsynced planner changes on this device."
    );
    expect(offlineCaptureSignOutWarning(many).description).toBe(
      "3 device-local captures have not synced. 1 needs attention. Signing out anyway discards these captures, 2 files, and any other unsynced planner changes on this device."
    );
    // With no files, the text is as before; files alone do not change when the warning opens.
    expect(offlineCaptureSignOutWarning({ ...one, fileCount: 0 }).description).toBe(
      "1 device-local capture has not synced. Signing out anyway discards this capture and any other unsynced planner changes on this device."
    );
    expect(requiresOfflineCaptureSignOutWarning({ ...ready, fileCount: 2 })).toBe(false);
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
