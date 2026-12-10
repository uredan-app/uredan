/**
 * The Background Sync drain (ADR 0057 B). When Chromium fires the `uredan-outbox` tag, the service
 * worker uploads the active owner's queued changes through the same sync engine a tab uses, then
 * stops. It never shows a notification, never uploads attachments, and never runs while a tab
 * leads: an open tab already drains the queue, so the worker only covers the time after the
 * last tab closed.
 *
 * Every guard ends the run without side effects. Only a transient failure, or a run that used up
 * its budget, asks the browser to fire the tag again.
 */
import { createPlannerReplica, type PlannerReplicaSyncBudget } from "./replica";
import { isRetryablePlannerReplicaActivationError } from "./session";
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
 * What one drain did. Only `retry` asks the browser to fire the tag again; every other outcome
 * resolves, because running again would not change it.
 */
export type PlannerBackgroundDrainOutcome =
  /** The queue is empty: every change reached the server. */
  | "drained"
  /** Nothing to do: no active live session, or nothing queued. */
  | "idle"
  /** A tab leads or is syncing, so it drains the queue itself. */
  | "busy"
  /** What is left needs the owner: a conflict, or a change waiting on one. */
  | "needs-owner"
  /**
   * The session cannot sync from here: it is ending or switching, unverified, rejected by the
   * server, or stored by another build. The next tab decides.
   */
  | "stopped"
  /** A transient failure or the budget ran out; the browser fires the tag again later. */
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
): Promise<DrainTarget | "idle" | "stopped"> {
  const database = new ReplicaDatabase(
    databaseName,
    environment.indexedDB,
    environment.IDBKeyRange
  );
  try {
    await database.open();
    return await database.transaction(
      "r",
      [database.meta, database.outbox],
      async (): Promise<DrainTarget | "idle" | "stopped"> => {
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
        const queued = await database.outbox.where("ownerId").equals(ownerId).count();
        return queued > 0 ? { ownerId, sessionBinding } : "idle";
      }
    );
  } catch {
    // An unreadable or newer-version database is a tab's to open.
    return "stopped";
  } finally {
    database.close();
  }
}

/** Whether a lock is free right now. Holding it for the probe makes a waiting tab wait a tick. */
async function lockFree(locks: LockManager, name: string): Promise<boolean> {
  return await locks.request(name, { ifAvailable: true }, async (lock) => lock !== null);
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Asks the server whether this browser's cookie still belongs to the stored owner and session,
 * before the replica's own activation would record a rejection for every tab.
 */
async function verifySession(
  fetcher: typeof globalThis.fetch,
  { ownerId, sessionBinding }: DrainTarget
): Promise<"verified" | "retry" | "stopped"> {
  let response: Response;
  try {
    response = await fetcher("/api/sync/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scopeToken: sessionBinding })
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
  const session = await syncLeaderSessionKey(target.sessionBinding);
  if (!(await lockFree(locks, syncLeaderLockName(coordinationKey, session)))) return "busy";
  if (!(await lockFree(locks, syncLockName(coordinationKey)))) return "busy";

  const verified = await verifySession(environment.fetch, target);
  if (verified !== "verified") return verified;

  const budget: PlannerReplicaSyncBudget = {
    maxRequests: PLANNER_BACKGROUND_DRAIN_MAX_REQUESTS,
    deadlineMs: Math.max(0, PLANNER_BACKGROUND_DRAIN_DEADLINE_MS - (now() - startedAt))
  };
  const replica = createPlannerReplica({
    ownerId: target.ownerId,
    mode: "live",
    databaseName,
    indexedDB: environment.indexedDB,
    IDBKeyRange: environment.IDBKeyRange,
    fetch: environment.fetch,
    sessionVerificationFetch: environment.fetch,
    syncScopeToken: target.sessionBinding,
    // One attempt per request: the browser's own retry replaces in-call retries.
    retryDelaysMs: [0],
    syncLeadership: false,
    monotonicNow: now,
    syncBudget: budget
  });
  let wrote = false;
  try {
    try {
      await replica.initialize();
    } catch (error) {
      return isRetryablePlannerReplicaActivationError(error) ? "retry" : "stopped";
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
        return "retry";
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
