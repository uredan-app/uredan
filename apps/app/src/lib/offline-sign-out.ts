export type OfflineCaptureSignOutState = Readonly<{
  initialized: boolean;
  checkFailed: boolean;
  captureCount: number;
  needsAttentionCount: number;
  /**
   * Files on this device that have not reached the server (ADR 0056, "Sign-out"): queued, or
   * refused and waiting in Review. Signing out discards them with the captures.
   */
  fileCount?: number;
}>;

export function requiresOfflineCaptureSignOutWarning(state: OfflineCaptureSignOutState): boolean {
  return !state.initialized || state.checkFailed || state.captureCount > 0;
}

export function offlineCaptureSignOutWarning(
  state: OfflineCaptureSignOutState
): Readonly<{ title: string; description: string }> {
  if (state.checkFailed) {
    return {
      title: "Device-local captures may not have synced",
      description:
        "Uredan could not check this browser for unsynced captures. Signing out anyway discards this device’s local planner, including any unsynced changes."
    };
  }

  if (!state.initialized) {
    return {
      title: "Checking device-local captures",
      description:
        "Uredan is still checking this browser for unsynced captures. Wait a moment, or sign out knowing that this device’s unsynced planner changes will be discarded."
    };
  }

  const captureLabel = state.captureCount === 1 ? "capture has" : "captures have";
  const attention =
    state.needsAttentionCount > 0
      ? ` ${state.needsAttentionCount} ${
          state.needsAttentionCount === 1 ? "needs" : "need"
        } attention.`
      : "";
  const fileCount = Math.max(state.fileCount ?? 0, 0);
  const files = fileCount > 0 ? `, ${fileCount} ${fileCount === 1 ? "file" : "files"},` : "";
  return {
    title: "Device-local captures have not synced",
    description: `${state.captureCount} device-local ${captureLabel} not synced.${attention} Signing out anyway discards ${
      state.captureCount === 1 ? "this capture" : "these captures"
    }${files} and any other unsynced planner changes on this device.`
  };
}
