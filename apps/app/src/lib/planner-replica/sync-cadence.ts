/**
 * When the visible app asks the sync leader to sync (ADR 0057 decision A). This is the only
 * place the cadence lives, so adaptive cadence (Track F) changes this module alone.
 *
 * - focus, visibility regained, `online`, and `offline` sync at once;
 * - while a tab is visible, it asks every {@link plannerSyncIntervalMs}: 15 seconds for two
 *   minutes after a pull applied a change this device did not make, 60 seconds after ten
 *   minutes without input in any tab, and 30 seconds otherwise;
 * - nothing polls while every tab is hidden.
 *
 * Every visible tab ticks, and only the leader syncs: a tick within
 * {@link PLANNER_SYNC_INTERVAL_COALESCE_RATIO} of an interval after the leader's last sync is
 * dropped, so several visible windows still cost one poll per interval. Every tab keeps the
 * same {@link PlannerSyncCadence} state, because each one shares its input and the leader
 * shares the remote changes it applies, so the tabs and the leader agree on the interval.
 *
 * Backoff and `Retry-After` (in `replica.ts`) override every interval.
 */

/** The steady interval while a tab is visible, and the whole cadence when adaptive is off. */
export const PLANNER_SYNC_INTERVAL_MS = 30_000;
/** The interval while another device or an MCP client is actively editing. */
export const PLANNER_SYNC_ACTIVE_INTERVAL_MS = 15_000;
/** The interval after {@link PLANNER_SYNC_IDLE_AFTER_MS} without input in any tab. */
export const PLANNER_SYNC_IDLE_INTERVAL_MS = 60_000;
/** How long the active interval lasts after a pull applied a change from elsewhere. */
export const PLANNER_SYNC_REMOTE_ACTIVITY_MS = 2 * 60_000;
/** How long without input in any tab before the idle interval applies. */
export const PLANNER_SYNC_IDLE_AFTER_MS = 10 * 60_000;
/** A tab shares its input with the other tabs at most this often. */
export const PLANNER_SYNC_INPUT_SHARE_MS = 30_000;
export const PLANNER_SYNC_INTERVAL_COALESCE_RATIO = 0.8;
/**
 * The rollback switch for adaptive cadence (ADR 0057, rollout step 2). Turning it off restores
 * the fixed 30-second interval in every tab and the leader.
 */
export const PLANNER_SYNC_ADAPTIVE_CADENCE = true;

export type PlannerSyncReason = "trigger" | "interval";

/** Whether an interval tick should sync, given when the leader last started a sync. */
export function plannerIntervalSyncDue(
  lastSyncStartedAtMs: number,
  nowMs: number,
  intervalMs = PLANNER_SYNC_INTERVAL_MS
): boolean {
  return nowMs - lastSyncStartedAtMs >= intervalMs * PLANNER_SYNC_INTERVAL_COALESCE_RATIO;
}

export type PlannerSyncCadenceState = {
  nowMs: number;
  /** When a pull last applied a change this device did not make. */
  lastRemoteChangeAtMs: number;
  /** When any tab last saw input. */
  lastInputAtMs: number;
  /**
   * Whether work is still queued for the server: changes waiting to upload, and later any other
   * queue the leader drains (ADR 0056 attachment uploads). Queued work never idles.
   */
  pendingWork?: boolean;
  adaptive?: boolean;
};

/** The visible interval for one moment of the cadence state (ADR 0057 decision A.3). */
export function plannerSyncIntervalMs({
  nowMs,
  lastRemoteChangeAtMs,
  lastInputAtMs,
  pendingWork = false,
  adaptive = PLANNER_SYNC_ADAPTIVE_CADENCE
}: PlannerSyncCadenceState): number {
  if (!adaptive) return PLANNER_SYNC_INTERVAL_MS;
  // Changes from elsewhere keep arriving while someone edits there, even if nobody types here.
  if (nowMs - lastRemoteChangeAtMs < PLANNER_SYNC_REMOTE_ACTIVITY_MS) {
    return PLANNER_SYNC_ACTIVE_INTERVAL_MS;
  }
  if (!pendingWork && nowMs - lastInputAtMs >= PLANNER_SYNC_IDLE_AFTER_MS) {
    return PLANNER_SYNC_IDLE_INTERVAL_MS;
  }
  return PLANNER_SYNC_INTERVAL_MS;
}

/**
 * What tabs tell each other about the cadence, over the replica's coordination channel. It
 * carries no time, task, or owner data: each tab stamps a message with its own clock when it
 * arrives, so tabs never compare clocks.
 */
export type PlannerSyncCadenceMessage = {
  kind: "sync-cadence";
  requestSync: false;
  event: "input" | "remote-change";
};

function isCadenceMessage(message: unknown): message is PlannerSyncCadenceMessage {
  if (!message || typeof message !== "object") return false;
  const candidate = message as Partial<PlannerSyncCadenceMessage>;
  return (
    candidate.kind === "sync-cadence" &&
    (candidate.event === "input" || candidate.event === "remote-change")
  );
}

export type PlannerSyncCadenceOptions = {
  /** Monotonic milliseconds; the replica's clock. */
  now: () => number;
  /** Shares a cadence event with the other tabs of this owner. */
  post?: (message: PlannerSyncCadenceMessage) => void;
  /** Whether work is queued for the server; while it is, the cadence does not idle. */
  pendingWork?: () => boolean;
  adaptive?: boolean;
};

/**
 * One tab's view of the cadence. The leader uses it to drop interval ticks that are not due, and
 * every tab uses it to pace its own ticks. It holds two timestamps and nothing else.
 */
export class PlannerSyncCadence {
  private lastRemoteChangeAt = Number.NEGATIVE_INFINITY;
  /** Opening a tab is input: a new tab starts at the steady interval. */
  private lastInputAt: number;
  private lastInputSharedAt = Number.NEGATIVE_INFINITY;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: PlannerSyncCadenceOptions) {
    this.lastInputAt = options.now();
  }

  /** The visible interval right now. */
  intervalMs(): number {
    return plannerSyncIntervalMs({
      nowMs: this.options.now(),
      lastRemoteChangeAtMs: this.lastRemoteChangeAt,
      lastInputAtMs: this.lastInputAt,
      pendingWork: this.options.pendingWork?.() ?? false,
      adaptive: this.options.adaptive
    });
  }

  /** This tab's monotonic clock, which the schedule paces its ticks with. */
  now(): number {
    return this.options.now();
  }

  /** Whether an interval tick should sync, given when this tab last started a sync. */
  intervalSyncDue(lastSyncStartedAtMs: number): boolean {
    return plannerIntervalSyncDue(lastSyncStartedAtMs, this.options.now(), this.intervalMs());
  }

  /** Input in this tab. Cheap enough for every pointer move; shared at most every 30 seconds. */
  noteInput(): void {
    const now = this.options.now();
    this.recordInput(now);
    if (now - this.lastInputSharedAt < PLANNER_SYNC_INPUT_SHARE_MS) return;
    this.lastInputSharedAt = now;
    this.share("input");
  }

  /** The leader applied a change this device did not make. */
  noteRemoteChange(): void {
    this.recordRemoteChange(this.options.now());
    this.share("remote-change");
  }

  /** Applies another tab's cadence event; returns false for any other message. */
  receive(message: unknown): boolean {
    if (!isCadenceMessage(message)) return false;
    const now = this.options.now();
    if (message.event === "input") this.recordInput(now);
    else this.recordRemoteChange(now);
    return true;
  }

  /** Called when the interval may have become shorter, so a waiting tick can come sooner. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private recordInput(now: number) {
    // Only input after an idle stretch can shorten the interval; skip the work on every move.
    if (now - this.lastInputAt < PLANNER_SYNC_IDLE_AFTER_MS) {
      this.lastInputAt = Math.max(this.lastInputAt, now);
      return;
    }
    const before = this.intervalMs();
    this.lastInputAt = now;
    if (this.intervalMs() < before) this.emit();
  }

  private recordRemoteChange(now: number) {
    const before = this.intervalMs();
    this.lastRemoteChangeAt = Math.max(this.lastRemoteChangeAt, now);
    if (this.intervalMs() < before) this.emit();
  }

  /** A closed channel must never fail a sync or an input handler; peers catch up later. */
  private share(event: PlannerSyncCadenceMessage["event"]) {
    try {
      this.options.post?.({ kind: "sync-cadence", requestSync: false, event });
    } catch {
      // The replica is closing; its schedule stops with it.
    }
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}

/** Revisions this device's uploads were applied at, from one sync response's results. */
export function uploadedRevisions(
  results: readonly { status: string; revision?: string | null }[]
): string[] {
  return results.flatMap((result) =>
    (result.status === "applied" || result.status === "duplicate") && result.revision
      ? [result.revision]
      : []
  );
}

/** A pulled task change, as far as the cadence needs it. */
export type PlannerPulledTaskChange =
  | { kind: "upsert"; revision: string; task: { id: string; version: number } }
  | { kind: "delete"; revision: string; taskId: string };

function isTaskChange(change: { kind: string }): change is PlannerPulledTaskChange {
  return change.kind === "upsert" || change.kind === "delete";
}

/**
 * The task changes of one pull page that may have come from elsewhere: those at a revision none
 * of this sync's uploads was applied at. A snapshot page (requested from cursor null or "0")
 * rebuilds the replica and says nothing about editing elsewhere, so it has none.
 *
 * Entity changes (Lists, labels, saved views, preferences, Trash) never count. Online commands
 * for them do not write their results into the replica, so this device's own edit could not be
 * told apart from one made elsewhere; a task trashed elsewhere still arrives as a task change.
 */
export function remoteChangeCandidates(
  requestCursor: string | null,
  changes: readonly { kind: string; revision: string }[],
  ownRevisions: ReadonlySet<string>
): PlannerPulledTaskChange[] {
  if (requestCursor === null || requestCursor === "0") return [];
  return changes.filter(
    (change): change is PlannerPulledTaskChange =>
      isTaskChange(change) && !ownRevisions.has(change.revision)
  );
}

/** The task a candidate change is about. */
export function pulledTaskId(change: PlannerPulledTaskChange): string {
  return change.kind === "upsert" ? change.task.id : change.taskId;
}

/**
 * Whether a pull applied a change this device did not make. `storedVersions` holds, for each
 * candidate's task, the version of the server row the replica held before this page: `null` for
 * a row the server has not confirmed yet, and no entry when the replica has no row. An online
 * command whose result carries the task's new version writes it into that row first, so its echo
 * is no newer and is not remote. A label rename, recolour, or delete does not return the versions
 * of the tasks it bumps, so its echo still counts (docs/offline-planner-replica.md, "Accepted
 * gaps").
 */
export function pullAppliedRemoteChange(
  candidates: readonly PlannerPulledTaskChange[],
  storedVersions: ReadonlyMap<string, number | null>
): boolean {
  return candidates.some((change) => {
    const stored = storedVersions.get(pulledTaskId(change));
    // A task deleted elsewhere was known to the server here; one this device never had is not news.
    if (change.kind === "delete") return stored !== undefined && stored !== null;
    return stored === undefined || stored === null || change.task.version > stored;
  });
}

export type PlannerSyncScheduleEnvironment = {
  window: Pick<Window, "addEventListener" | "removeEventListener" | "setTimeout" | "clearTimeout">;
  document: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
};

/** Input that shows someone is using this tab. Listened to passively, in the capture phase. */
const INPUT_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
const INPUT_LISTENER_OPTIONS: AddEventListenerOptions = { capture: true, passive: true };

/**
 * Installs the foreground sync triggers for one tab and returns their cleanup. `requestSync`
 * forwards to the sync leader, which may be another tab. Without a cadence the tab ticks every
 * {@link PLANNER_SYNC_INTERVAL_MS}.
 */
export function startPlannerSyncSchedule(
  requestSync: (reason: PlannerSyncReason) => void,
  environment: PlannerSyncScheduleEnvironment = { window, document },
  cadence: PlannerSyncCadence | null = null
): () => void {
  const { window: target, document: page } = environment;
  const now = () => cadence?.now() ?? globalThis.performance?.now() ?? Date.now();
  const intervalMs = () => cadence?.intervalMs() ?? PLANNER_SYNC_INTERVAL_MS;
  const noteInput = () => cadence?.noteInput();
  const trigger = () => requestSync("trigger");
  const focusTrigger = () => {
    noteInput();
    requestSync("trigger");
  };
  const visibleTrigger = () => {
    if (page.visibilityState !== "visible") return;
    noteInput();
    requestSync("trigger");
  };

  let timer: number | null = null;
  let lastTickAt = now();
  const arm = () => {
    if (timer !== null) target.clearTimeout(timer);
    // A shorter interval brings the next tick forward; it never fires before the last one.
    timer = target.setTimeout(tick, Math.max(0, lastTickAt + intervalMs() - now()));
  };
  function tick() {
    timer = null;
    lastTickAt = now();
    if (page.visibilityState === "visible") requestSync("interval");
    arm();
  }

  target.addEventListener("online", trigger);
  target.addEventListener("offline", trigger);
  target.addEventListener("focus", focusTrigger);
  page.addEventListener("visibilitychange", visibleTrigger);
  for (const type of INPUT_EVENTS) {
    target.addEventListener(type, noteInput, INPUT_LISTENER_OPTIONS);
  }
  const unsubscribe = cadence?.subscribe(arm);
  arm();
  return () => {
    target.removeEventListener("online", trigger);
    target.removeEventListener("offline", trigger);
    target.removeEventListener("focus", focusTrigger);
    page.removeEventListener("visibilitychange", visibleTrigger);
    for (const type of INPUT_EVENTS) {
      target.removeEventListener(type, noteInput, INPUT_LISTENER_OPTIONS);
    }
    unsubscribe?.();
    if (timer !== null) target.clearTimeout(timer);
    timer = null;
  };
}
