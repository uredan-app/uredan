/**
 * The Background Sync drain (ADR 0057 B). When Chromium fires the `uredan-outbox` tag, the service
 * worker uploads the active owner's queued changes through the same sync engine a tab uses, then
 * stops. It never shows a notification, never uploads attachments, and never runs while a tab
 * leads: an open tab already drains the queue, so the worker only covers the time after the
 * last tab closed.
 *
 * Every guard ends the run without side effects. A transient failure, a run that used up its
 * budget, and a run that found a tab leading ask the browser to fire the tag again.
 */
import { uploadableOutboxRecords } from "./entity-dependencies";
import { createPlannerReplica, type PlannerReplicaSyncBudget } from "./replica";
import {
  ACTIVE_REPLICA_META_KEY,
  DEFAULT_REPLICA_DATABASE_NAME,
  ReplicaDatabase,
  replicaChannelName,
  SESSION_ACTIVATION_META_KEY,
  syncLockName,
  TASK_PROJECTION_VERSION
} from "./storage";
import { PlannerSyncTransientError } from "./sync-errors";
import { syncLeaderLockName, syncLeaderSessionKey } from "./sync-leader";

/** Sync requests one drain may send (ADR 0057 B: five batches). */
export const PLANNER_BACKGROUND_DRAIN_MAX_REQUESTS = 5;
/** How long one drain may keep starting requests (ADR 0057 B: 30 seconds). */
export const PLANNER_BACKGROUND_DRAIN_DEADLINE_MS = 30_000;
/**
 * How long a request may run when it starts near the deadline. Every request aborts at the later
 * of the deadline and this long after it started, so a hung request holds the owner's sync lock
 * for at most 40 seconds in all.
 */
export const PLANNER_BACKGROUND_DRAIN_REQUEST_TIMEOUT_MS = 10_000;

/**
 * What one drain did. `retry` and `busy` ask the browser to fire the tag again; every other
 * outcome resolves, because running again would not change it.
 */
export type PlannerBackgroundDrainOutcome =
  /** The queue holds nothing uploadable: every change reached the server. */
  | "drained"
  /** Nothing to do: no active live session, or nothing queued. */
  | "idle"
  /**
   * A tab leads or syncs, or started to during this run, so it drains the queue itself. The
   * browser fires the tag again later, in case that tab closes first.
   */
  | "busy"
  /** What is left needs the owner: a conflict, or a change waiting on one. */
  | "needs-owner"
  /**
   * The session cannot sync from here: it is ending or switching, unverified, rejected by the
   * server, or stored by another build. The next tab decides.
   */
  | "stopped"
  /** A transient failure, a request that timed out, or a spent budget. */
  | "retry";

export type PlannerBackgroundDrainEnvironment = {
  /** The worker's `fetch`; requests go to this origin with its cookies. */
  fetch: typeof globalThis.fetch;
  /** The worker's Web Locks; without them the drain cannot coordinate with tabs and does not run. */
  locks: LockManager | null;
  databaseName?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof globalThis.IDBKeyRange;
  /** Monotonic milliseconds. */
  now?: () => number;
  /** Replaces `PLANNER_BACKGROUND_DRAIN_REQUEST_TIMEOUT_MS`; tests shorten it. */
  requestTimeoutMs?: number;
  /** Opens the replica's coordination channel, to tell open tabs to reread what the drain wrote. */
  openChannel?: (name: string) => Pick<BroadcastChannel, "postMessage" | "close"> | null;
};

type DrainTarget = { ownerId: string; sessionBinding: string };

function defaultNow(): number {
  return globalThis.performance?.now() ?? Date.now();
}

function defaultOpenChannel(name: string) {
  return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(name);
}

/** Reads the active session and decides whether it may drain, without writing anything. */
async function drainTarget(
  databaseName: string,
  environment: PlannerBackgroundDrainEnvironment
): Promise<DrainTarget | "idle" | "needs-owner" | "stopped"> {
  const database = new ReplicaDatabase(
    databaseName,
    environment.indexedDB,
    environment.IDBKeyRange
  );
  try {
    await database.open();
    return await database.transaction(
      "r",
      [database.meta, database.outbox, database.conflicts],
      async (): Promise<DrainTarget | "idle" | "needs-owner" | "stopped"> => {
        const [active, activation] = await Promise.all([
          database.meta.get(ACTIVE_REPLICA_META_KEY),
          database.meta.get(SESSION_ACTIVATION_META_KEY)
        ]);
        const ownerId = active?.activeOwnerId;
        const sessionBinding = active?.activeSessionBinding;
        // Signed out, or a mock session: nothing here syncs with a server.
        if (!ownerId || !sessionBinding) return "idle";
        if (activation?.activationState) return "stopped";
        const meta = await database.meta.get(ownerId);
        if (!meta || meta.sessionEnding || meta.sessionBinding !== sessionBinding) return "stopped";
        // Another build's projection: a tab of the matching build migrates it first.
        if ((meta.taskProjectionVersion ?? 0) !== TASK_PROJECTION_VERSION) return "stopped";
        // ADR 0056 attachment uploads stay with the tab leader; they never drain from here.
        const queued = await database.outbox.where("ownerId").equals(ownerId).toArray();
        if (queued.length === 0) return "idle";
        // Only a change the sync would upload counts: one waiting on a conflict needs the owner,
        // one waiting for its file to upload needs a tab, and a run for either alone would only
        // pull.
        const conflicts = await database.conflicts.where("ownerId").equals(ownerId).toArray();
        return uploadableOutboxRecords(queued, conflicts).length > 0
          ? { ownerId, sessionBinding }
          : "needs-owner";
      }
    );
  } catch {
    // An unreadable or newer-version database is a tab's to open.
    return "stopped";
  } finally {
    database.close();
  }
}

/**
 * Whether a tab leads or is about to: its leader lock is held or requested. `query()` looks
 * without taking the lock, so a tab asking to lead never waits on the drain; without it the drain
 * takes the lock for a moment instead.
 */
async function tabLeads(locks: LockManager, name: string): Promise<boolean> {
  if (typeof locks.query === "function") {
    const { held = [], pending = [] } = await locks.query();
    return [...held, ...pending].some((lock) => lock.name === name);
  }
  return !(await locks.request(name, { ifAvailable: true }, async (lock) => lock !== null));
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Asks the server once whether this browser's cookie still belongs to the stored owner and
 * session. The drain's replica trusts this answer and does not activate the session again, so a
 * rejection or a switched session never touches what the tabs stored.
 */
async function verifySession(
  fetcher: typeof globalThis.fetch,
  { ownerId, sessionBinding }: DrainTarget,
  timeoutMs: number
): Promise<"verified" | "retry" | "stopped"> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetcher("/api/sync/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scopeToken: sessionBinding }),
        signal: controller.signal
      });
    } catch {
      return "retry";
    }
    if (!response.ok) return retryableStatus(response.status) ? "retry" : "stopped";
    try {
      const payload = (await response.json()) as { ownerId?: unknown };
      return payload.ownerId === ownerId ? "verified" : "stopped";
    } catch {
      return "retry";
    }
  } finally {
    clearTimeout(timeout);
  }
}

/** Uploads the active owner's queued changes once, within the drain budget. */
export async function drainPlannerOutbox(
  environment: PlannerBackgroundDrainEnvironment
): Promise<PlannerBackgroundDrainOutcome> {
  const now = environment.now ?? defaultNow;
  const startedAt = now();
  const { locks } = environment;
  if (!locks) return "stopped";
  // A replica still in a legacy namespace has no active session here: the next tab migrates it.
  const databaseName = environment.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const target = await drainTarget(databaseName, environment);
  if (typeof target === "string") return target;

  const coordinationKey = `${databaseName}:${target.ownerId}`;
  const leaderLock = syncLeaderLockName(
    coordinationKey,
    await syncLeaderSessionKey(target.sessionBinding)
  );
  if (await tabLeads(locks, leaderLock)) return "busy";
  // ADR 0057 B step 1: take the owner's sync lock without waiting, and hold it for the whole run.
  // A tab syncing now keeps the queue; a tab that opens during the run waits for it, and the run
  // stops at its next page once that tab leads.
  return await locks.request(
    syncLockName(coordinationKey),
    { ifAvailable: true },
    async (lock): Promise<PlannerBackgroundDrainOutcome> =>
      lock
        ? await drainHoldingSyncLock(environment, {
            databaseName,
            target,
            leaderLock,
            locks,
            startedAt,
            now
          })
        : "busy"
  );
}

async function drainHoldingSyncLock(
  environment: PlannerBackgroundDrainEnvironment,
  run: {
    databaseName: string;
    target: DrainTarget;
    leaderLock: string;
    locks: LockManager;
    startedAt: number;
    now: () => number;
  }
): Promise<PlannerBackgroundDrainOutcome> {
  const { databaseName, target } = run;
  const requestTimeoutMs =
    environment.requestTimeoutMs ?? PLANNER_BACKGROUND_DRAIN_REQUEST_TIMEOUT_MS;
  const verified = await verifySession(environment.fetch, target, requestTimeoutMs);
  if (verified !== "verified") return verified;

  // The deadline counts from the start of the run, so the session check uses up part of it.
  const budget: PlannerReplicaSyncBudget = {
    maxRequests: PLANNER_BACKGROUND_DRAIN_MAX_REQUESTS,
    deadlineMs: Math.max(0, PLANNER_BACKGROUND_DRAIN_DEADLINE_MS - (run.now() - run.startedAt)),
    minRequestMs: requestTimeoutMs,
    // ADR 0057 B: never pull without pending work, and let a tab that now leads take over.
    uploadsOnly: true,
    shouldYield: () => tabLeads(run.locks, run.leaderLock)
  };
  const replica = createPlannerReplica({
    ownerId: target.ownerId,
    mode: "live",
    databaseName,
    indexedDB: environment.indexedDB,
    IDBKeyRange: environment.IDBKeyRange,
    fetch: environment.fetch,
    syncScopeToken: target.sessionBinding,
    // Verified above: no second activation, and never a projection migration (ADR 0057 B).
    backgroundDrain: true,
    // This run holds the owner's sync lock; the replica must not wait for it again.
    syncLockHeld: true,
    // One attempt per request: the browser's own retry replaces in-call retries.
    retryDelaysMs: [0],
    syncLeadership: false,
    monotonicNow: run.now,
    syncBudget: budget,
    // The drain never resolves a conflict, so the worker leaves out Review's Retry rebuilders.
    retryConflict: null,
    // The drain only uploads what is queued, as stored, so the worker leaves out the entity
    // mutation schemas.
    parseEntityMutation: null
  });
  let wrote = false;
  try {
    try {
      await replica.initialize();
    } catch {
      // The session changed or ended, or another build's projection is stored: a tab decides.
      return "stopped";
    }
    const attempt = await replica
      .attemptBudgetedSync()
      .catch((error: unknown) => ({ status: "failed" as const, error }));
    switch (attempt.status) {
      case "failed":
        // Pages before the failure may have committed.
        wrote = true;
        return attempt.error instanceof PlannerSyncTransientError ? "retry" : "stopped";
      case "incomplete":
        wrote = true;
        return attempt.reason === "yielded" ? "busy" : "retry";
      case "synced": {
        wrote = true;
        const { pendingCount, conflicts } = replica.getSnapshot();
        return pendingCount > 0 || conflicts.length > 0 ? "needs-owner" : "drained";
      }
      case "offline":
      case "deferred":
        return "retry";
      default:
        return "stopped";
    }
  } finally {
    replica.close();
    // A worker has no window, so its replica opens no channel: tell open tabs to reread.
    if (wrote) {
      const channel = (environment.openChannel ?? defaultOpenChannel)(
        replicaChannelName(databaseName, target.ownerId)
      );
      channel?.postMessage({ kind: "changed", requestSync: false });
      channel?.close();
    }
  }
}
