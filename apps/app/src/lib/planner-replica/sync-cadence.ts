/**
 * When the visible app asks the sync leader to sync (ADR 0057 decision A). This is the only
 * place the cadence lives, so adaptive cadence (Track F) changes this module alone.
 *
 * - focus, visibility regained, `online`, and `offline` sync at once;
 * - while a tab is visible, it asks every {@link PLANNER_SYNC_INTERVAL_MS};
 * - nothing polls while every tab is hidden.
 *
 * Every visible tab ticks, and only the leader syncs: a tick within
 * {@link PLANNER_SYNC_INTERVAL_COALESCE_RATIO} of an interval after the leader's last sync is
 * dropped, so several visible windows still cost one poll per interval.
 */
export const PLANNER_SYNC_INTERVAL_MS = 30_000;
export const PLANNER_SYNC_INTERVAL_COALESCE_RATIO = 0.8;

export type PlannerSyncReason = "trigger" | "interval";

/** Whether an interval tick should sync, given when the leader last started a sync. */
export function plannerIntervalSyncDue(
  lastSyncStartedAtMs: number,
  nowMs: number,
  intervalMs = PLANNER_SYNC_INTERVAL_MS
): boolean {
  return nowMs - lastSyncStartedAtMs >= intervalMs * PLANNER_SYNC_INTERVAL_COALESCE_RATIO;
}

export type PlannerSyncScheduleEnvironment = {
  window: Pick<
    Window,
    "addEventListener" | "removeEventListener" | "setInterval" | "clearInterval"
  >;
  document: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
};

/**
 * Installs the foreground sync triggers for one tab and returns their cleanup. `requestSync`
 * forwards to the sync leader, which may be another tab.
 */
export function startPlannerSyncSchedule(
  requestSync: (reason: PlannerSyncReason) => void,
  environment: PlannerSyncScheduleEnvironment = { window, document },
  intervalMs = PLANNER_SYNC_INTERVAL_MS
): () => void {
  const { window: target, document: page } = environment;
  const trigger = () => requestSync("trigger");
  const visibleTrigger = () => {
    if (page.visibilityState === "visible") requestSync("trigger");
  };
  const tick = () => {
    if (page.visibilityState === "visible") requestSync("interval");
  };
  target.addEventListener("online", trigger);
  target.addEventListener("offline", trigger);
  target.addEventListener("focus", trigger);
  page.addEventListener("visibilitychange", visibleTrigger);
  const intervalId = target.setInterval(tick, intervalMs);
  return () => {
    target.removeEventListener("online", trigger);
    target.removeEventListener("offline", trigger);
    target.removeEventListener("focus", trigger);
    page.removeEventListener("visibilitychange", visibleTrigger);
    target.clearInterval(intervalId);
  };
}
