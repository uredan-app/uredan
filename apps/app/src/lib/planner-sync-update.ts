/**
 * Whether the code running in this tab is older than the sync server it talks
 * to. This describes the loaded JavaScript, not the shared browser replica, so
 * it lives in memory: a reload loads current code and starts at "current".
 *
 * - `available`: sync works, but the server is newer or sent values this build
 *   can only show in a simplified form. Reloading is optional.
 * - `required`: sync cannot continue until this tab reloads. The durable outbox
 *   is kept, so reloading never loses queued changes.
 */
export type PlannerSyncUpdateState = "current" | "available" | "required";

const severity: Record<PlannerSyncUpdateState, number> = {
  current: 0,
  available: 1,
  required: 2
};

let state: PlannerSyncUpdateState = "current";
const listeners = new Set<() => void>();

function publish(next: PlannerSyncUpdateState) {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
}

export function getPlannerSyncUpdateState(): PlannerSyncUpdateState {
  return state;
}

/** Server rendering never knows about a tab's loaded code. */
export function getServerPlannerSyncUpdateState(): PlannerSyncUpdateState {
  return "current";
}

export function subscribePlannerSyncUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Escalates only; a later compatible response cannot hide a known newer server. */
export function reportPlannerSyncUpdate(next: Exclude<PlannerSyncUpdateState, "current">) {
  if (severity[next] > severity[state]) publish(next);
}

/**
 * A completed sync proves this build can still talk to the server, for example
 * after the server rolled back. The optional reload hint remains.
 */
export function settlePlannerSyncUpdateRequired() {
  if (state === "required") publish("available");
}

export function resetPlannerSyncUpdateStateForTests() {
  publish("current");
}
