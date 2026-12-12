import type { EntitlementView } from "../planner";

import { calendarProjectionEpoch, reconcileCalendarProjectionEpochMeta } from "./calendar-cache";
import { migratePlannerReplicaNamespace } from "./namespace";
import {
  ACTIVE_REPLICA_META_KEY,
  DEFAULT_REPLICA_DATABASE_NAME,
  ReplicaDatabase,
  SESSION_ACTIVATION_META_KEY,
  activeReplicaMeta,
  broadcastActiveReplicaSession,
  entityStoreOwners,
  ownerEntityStoreRows,
  REPLICA_OWNER_STORES,
  replicaOwnerStoreTables,
  replicaChannelName,
  sessionActivationMeta,
  sessionEndingMeta,
  type PlannerReplicaBootstrap,
  type PlannerReplicaBootstrapOptions,
  type PlannerReplicaBootstrapSnapshot,
  type PlannerReplicaCalendarEventPurgeOptions,
  type PlannerReplicaSessionActivationOptions,
  type PlannerReplicaSessionEndOptions,
  type PlannerReplicaSessionEndResult,
  type PlannerReplicaTaskCreationDraftRecord,
  type ReplicaBroadcastMessage,
  type ReplicaEntitlement,
  type ReplicaMetaRecord,
  type ReplicaTransactionTables,
  transactionTables
} from "./storage";

/**
 * The registered owner stores, entity stores (ADR 0055) and owner data stores (ADR 0056) alike,
 * with staged entity pages: sign-out and session fences clear them with tasks.
 */
function entityStoreTables(database: ReplicaDatabase) {
  return [...replicaOwnerStoreTables(database), database.entityStages];
}

/**
 * Deletes registered owner-store rows (ADR 0055, ADR 0056) whose owner has no replica metadata or
 * is ending its session. A build that predates a store clears only the stores it knows at
 * sign-out or account switch, so their rows would otherwise outlive the session fence.
 */
async function sweepOrphanedEntityRows(tables: ReplicaTransactionTables): Promise<void> {
  const live = new Set(
    (await tables.meta.toArray())
      .filter((meta) => meta.sessionEnding !== true)
      .map((meta) => meta.ownerId)
  );
  const owners = new Set<string>();
  for (const store of REPLICA_OWNER_STORES) {
    for (const owner of await entityStoreOwners(tables, store)) owners.add(owner);
  }
  for (const owner of await tables.entityStages.orderBy("ownerId").uniqueKeys()) {
    owners.add(String(owner));
  }
  for (const owner of owners) {
    if (!live.has(owner)) await deleteOwnerEntityRows(tables, owner);
  }
}

/** An owner's rows across the registered owner stores and staged entity pages. */
async function countOwnerEntityRows(
  tables: ReplicaTransactionTables,
  ownerId: string
): Promise<number> {
  const counts = await Promise.all([
    ...REPLICA_OWNER_STORES.map((store) => ownerEntityStoreRows(tables, store, ownerId).count()),
    tables.entityStages.where("ownerId").equals(ownerId).count()
  ]);
  return counts.reduce((total, count) => total + count, 0);
}

async function deleteOwnerEntityRows(
  tables: ReplicaTransactionTables,
  ownerId: string
): Promise<void> {
  await Promise.all([
    ...REPLICA_OWNER_STORES.map((store) => ownerEntityStoreRows(tables, store, ownerId).delete()),
    tables.entityStages.where("ownerId").equals(ownerId).delete()
  ]);
}

export function hasValidBootstrap(
  meta: ReplicaMetaRecord
): meta is ReplicaMetaRecord & { bootstrap: PlannerReplicaBootstrap } {
  const bootstrap = meta.bootstrap;
  const entitlement = meta.entitlement;
  if (
    meta.sessionEnding ||
    !meta.seeded ||
    !meta.fullySynced ||
    !bootstrap ||
    bootstrap.schemaVersion !== 1 ||
    bootstrap.user.id !== meta.ownerId ||
    typeof bootstrap.user.id !== "string" ||
    (bootstrap.user.name !== null && typeof bootstrap.user.name !== "string") ||
    typeof bootstrap.user.email !== "string" ||
    bootstrap.user.email.length === 0 ||
    (bootstrap.user.avatarUrl !== null && typeof bootstrap.user.avatarUrl !== "string") ||
    typeof bootstrap.user.timeZone !== "string" ||
    typeof bootstrap.offlineAccessEndsAt !== "string" ||
    Number.isNaN(new Date(bootstrap.offlineAccessEndsAt).getTime()) ||
    !["mock", "live"].includes(bootstrap.mode) ||
    (entitlement !== null &&
      (!["trialing", "active", "past_due", "expired", "read_only"].includes(entitlement.state) ||
        typeof entitlement.canWrite !== "boolean" ||
        (entitlement.writeEndsAt !== null &&
          (typeof entitlement.writeEndsAt !== "string" ||
            Number.isNaN(new Date(entitlement.writeEndsAt).getTime())))))
  ) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: bootstrap.user.timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

export async function clearReplicaForSessionEnd(
  database: ReplicaDatabase,
  ownerId: string,
  discardPending: boolean,
  sessionBinding?: string | null,
  retainFence = true
): Promise<PlannerReplicaSessionEndResult> {
  return database.transaction(
    "rw",
    [
      database.tasks,
      database.outbox,
      database.meta,
      database.conflicts,
      database.calendarEventRanges,
      database.attachmentThumbnails,
      ...entityStoreTables(database)
    ],
    async (transaction) => {
      const tables = transactionTables(transaction);
      const [
        meta,
        active,
        taskCount,
        pendingCount,
        conflictCount,
        calendarRangeCount,
        attachmentThumbnailCount,
        entityRowCount
      ] = await Promise.all([
        tables.meta.get(ownerId),
        tables.meta.get(ACTIVE_REPLICA_META_KEY),
        tables.tasks.where("ownerId").equals(ownerId).count(),
        tables.outbox.where("ownerId").equals(ownerId).count(),
        tables.conflicts.where("ownerId").equals(ownerId).count(),
        tables.calendarEventRanges.where("ownerId").equals(ownerId).count(),
        tables.attachmentThumbnails.where("ownerId").equals(ownerId).count(),
        countOwnerEntityRows(tables, ownerId)
      ]);
      if (!discardPending && (pendingCount > 0 || conflictCount > 0)) {
        return { status: "blocked", pendingCount, conflictCount };
      }

      const fenceBinding = retainFence ? (sessionBinding ?? meta?.sessionBinding) : undefined;
      await Promise.all([
        tables.tasks.where("ownerId").equals(ownerId).delete(),
        tables.outbox.where("ownerId").equals(ownerId).delete(),
        tables.conflicts.where("ownerId").equals(ownerId).delete(),
        tables.calendarEventRanges.where("ownerId").equals(ownerId).delete(),
        tables.attachmentThumbnails.where("ownerId").equals(ownerId).delete(),
        deleteOwnerEntityRows(tables, ownerId),
        fenceBinding
          ? tables.meta.put(sessionEndingMeta(ownerId, fenceBinding))
          : tables.meta.delete(ownerId),
        retainFence
          ? tables.meta.put(sessionActivationMeta(crypto.randomUUID(), "cancelled"))
          : Promise.resolve(),
        retainFence || active?.activeOwnerId === ownerId
          ? tables.meta.delete(ACTIVE_REPLICA_META_KEY)
          : Promise.resolve()
      ]);
      return {
        status: "cleared",
        hadReplica:
          meta !== undefined ||
          taskCount > 0 ||
          pendingCount > 0 ||
          conflictCount > 0 ||
          calendarRangeCount > 0 ||
          attachmentThumbnailCount > 0 ||
          // An owner whose only rows left are owner-store rows still had a replica to purge.
          entityRowCount > 0,
        fenced: fenceBinding !== undefined
      };
    }
  );
}

function entitlementView(entitlement: ReplicaEntitlement | null): EntitlementView {
  if (!entitlement) return { state: "read_only", canWrite: false };
  const writeEnd =
    entitlement.writeEndsAt === null
      ? {}
      : entitlement.state === "trialing"
        ? { trialEndsAt: entitlement.writeEndsAt }
        : { currentPeriodEnd: entitlement.writeEndsAt };
  return {
    state: entitlement.state,
    canWrite: entitlement.canWrite,
    ...writeEnd
  };
}

export async function loadLatestPlannerReplicaBootstrap(
  options: PlannerReplicaBootstrapOptions = {}
): Promise<PlannerReplicaBootstrapSnapshot | null> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const [active, activation] = await Promise.all([
      database.meta.get(ACTIVE_REPLICA_META_KEY),
      database.meta.get(SESSION_ACTIVATION_META_KEY)
    ]);
    if (
      activation?.activationState &&
      ["pending", "failed", "cancelled"].includes(activation.activationState)
    ) {
      return null;
    }
    if (!active?.activeOwnerId) return null;
    const latest = await database.meta.get(active.activeOwnerId);
    if (!latest || !hasValidBootstrap(latest)) return null;
    if (
      new Date(latest.bootstrap.offlineAccessEndsAt).getTime() <=
      (options.now ?? (() => new Date()))().getTime()
    ) {
      return null;
    }
    return {
      ownerId: latest.ownerId,
      bootstrap: latest.bootstrap,
      entitlement: entitlementView(latest.entitlement)
    };
  } finally {
    database.close();
  }
}

export type PlannerReplicaStatus = {
  pendingCount: number;
  conflictCount: number;
};

export async function getPlannerReplicaStatus(
  ownerId: string,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<PlannerReplicaStatus | null> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const meta = await database.meta.get(ownerId);
    if (!meta || meta.sessionEnding) return null;
    const [pendingCount, conflictCount] = await Promise.all([
      database.outbox.where("ownerId").equals(ownerId).count(),
      database.conflicts.where("ownerId").equals(ownerId).count()
    ]);
    return { pendingCount, conflictCount };
  } finally {
    database.close();
  }
}

function activeDraftSession(
  ownerId: string,
  sessionBinding: string | null,
  meta: ReplicaMetaRecord | undefined,
  active: ReplicaMetaRecord | undefined
): meta is ReplicaMetaRecord {
  if (!meta || meta.sessionEnding || active?.activeOwnerId !== ownerId) return false;
  if (sessionBinding !== null) {
    return meta.sessionBinding === sessionBinding && active.activeSessionBinding === sessionBinding;
  }
  return (
    active.activeSessionBinding === undefined || meta.sessionBinding === active.activeSessionBinding
  );
}

function assertTaskCreationDraftKey(key: string): void {
  if (!key || key.length > 200) throw new Error("The task draft key was not valid.");
}

export async function loadPlannerReplicaTaskCreationDrafts(
  ownerId: string,
  sessionBinding: string | null,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<Record<string, PlannerReplicaTaskCreationDraftRecord>> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const [meta, active] = await Promise.all([
      database.meta.get(ownerId),
      database.meta.get(ACTIVE_REPLICA_META_KEY)
    ]);
    if (!activeDraftSession(ownerId, sessionBinding, meta, active)) return {};
    return { ...(meta.taskCreationDrafts ?? {}) };
  } finally {
    database.close();
  }
}

export async function savePlannerReplicaTaskCreationDraft(
  ownerId: string,
  sessionBinding: string | null,
  key: string,
  draft: PlannerReplicaTaskCreationDraftRecord | null,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<void> {
  assertTaskCreationDraftKey(key);
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    await database.transaction("rw", database.meta, async (transaction) => {
      const tables = transactionTables(transaction);
      const [meta, active] = await Promise.all([
        tables.meta.get(ownerId),
        tables.meta.get(ACTIVE_REPLICA_META_KEY)
      ]);
      if (!activeDraftSession(ownerId, sessionBinding, meta, active)) {
        throw new Error("The active planner session changed before the task draft was saved.");
      }
      const taskCreationDrafts = { ...(meta.taskCreationDrafts ?? {}) };
      if (draft === null) delete taskCreationDrafts[key];
      else taskCreationDrafts[key] = draft;
      await tables.meta.put({
        ...meta,
        ...(Object.keys(taskCreationDrafts).length > 0
          ? { taskCreationDrafts }
          : { taskCreationDrafts: undefined })
      });
    });
  } finally {
    database.close();
  }
}

const SESSION_VERIFICATION_FAILED_MESSAGE =
  "The authenticated planner session could not be verified.";

/**
 * A failed `/api/sync/session` verification. `retryable` marks a failure that says nothing about
 * the session itself: the request did not reach the server, timed out, was rate limited, or met
 * a server error. Rejections (an invalid session or a different account) are not retryable.
 */
export class PlannerReplicaSessionVerificationError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PlannerReplicaSessionVerificationError";
    this.retryable = retryable;
  }
}

export function isRetryablePlannerReplicaActivationError(error: unknown): boolean {
  return error instanceof PlannerReplicaSessionVerificationError && error.retryable;
}

const ACTIVATION_RETRY_BASE_MS = 1_000;
const ACTIVATION_RETRY_MAX_MS = 60_000;

/**
 * Delay before the next automatic activation retry: exponential from one second, capped at one
 * minute, with ±20% jitter so tabs that failed together do not retry together.
 */
export function plannerReplicaActivationRetryDelay(
  attempt: number,
  random: () => number = Math.random
): number {
  const exponential = Math.min(
    ACTIVATION_RETRY_MAX_MS,
    ACTIVATION_RETRY_BASE_MS * 2 ** Math.max(0, attempt)
  );
  return Math.round(exponential * (0.8 + random() * 0.4));
}

function retryableVerificationStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function retryableVerificationError(cause?: unknown): PlannerReplicaSessionVerificationError {
  return new PlannerReplicaSessionVerificationError(
    `${SESSION_VERIFICATION_FAILED_MESSAGE} Uredan will retry automatically.`,
    true,
    { cause }
  );
}

async function activateVerifiedPlannerReplicaSession(
  ownerId: string,
  sessionBinding: string,
  recoverEndingSession: boolean,
  options: PlannerReplicaSessionActivationOptions
): Promise<void> {
  const fetcher = options.fetch ?? globalThis.fetch;
  if (!fetcher) throw new Error("Fetch is unavailable.");
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  let activationAttemptId = crypto.randomUUID();
  let ownsAttempt = true;
  let activated = false;
  let quarantined = false;
  /** The activation marker this attempt replaced, restored after a transient failure. */
  let previousAttempt: ReplicaMetaRecord | undefined;
  try {
    await database.open();
    await database.transaction("rw", database.meta, async (transaction) => {
      const tables = transactionTables(transaction);
      const [attempt, active] = await Promise.all([
        tables.meta.get(SESSION_ACTIVATION_META_KEY),
        tables.meta.get(ACTIVE_REPLICA_META_KEY)
      ]);
      if (
        attempt?.activationState === "pending" &&
        attempt.activationOwnerId === ownerId &&
        attempt.activationSessionBinding === sessionBinding &&
        attempt.activationAttemptId
      ) {
        activationAttemptId = attempt.activationAttemptId;
        ownsAttempt = false;
        return;
      }
      previousAttempt = attempt;
      await tables.meta.put(
        sessionActivationMeta(activationAttemptId, "pending", ownerId, sessionBinding)
      );
      if (active?.activeOwnerId !== ownerId || active.activeSessionBinding !== sessionBinding) {
        await tables.meta.delete(ACTIVE_REPLICA_META_KEY);
        quarantined = true;
      }
    });
    if (quarantined) broadcastActiveReplicaSession(databaseName, null, null);
    let verification: Response;
    try {
      verification = await fetcher("/api/sync/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scopeToken: sessionBinding })
      });
    } catch (error) {
      throw retryableVerificationError(error);
    }
    if (!verification.ok) {
      if (retryableVerificationStatus(verification.status)) throw retryableVerificationError();
      throw new PlannerReplicaSessionVerificationError(SESSION_VERIFICATION_FAILED_MESSAGE, false);
    }
    let payload: { ownerId?: unknown };
    try {
      payload = (await verification.json()) as { ownerId?: unknown };
    } catch (error) {
      throw retryableVerificationError(error);
    }
    if (payload.ownerId !== ownerId) {
      throw new PlannerReplicaSessionVerificationError(
        "The authenticated planner account changed.",
        false
      );
    }

    await database.transaction(
      "rw",
      [
        database.tasks,
        database.outbox,
        database.meta,
        database.conflicts,
        database.calendarEventRanges,
        database.attachmentThumbnails,
        ...entityStoreTables(database)
      ],
      async (transaction) => {
        const tables = transactionTables(transaction);
        const attempt = await tables.meta.get(SESSION_ACTIVATION_META_KEY);
        if (
          attempt?.activationAttemptId !== activationAttemptId ||
          !["pending", "failed"].includes(attempt.activationState ?? "")
        ) {
          const active = await tables.meta.get(ACTIVE_REPLICA_META_KEY);
          if (active?.activeOwnerId === ownerId && active.activeSessionBinding === sessionBinding) {
            activated = true;
            return;
          }
          throw new Error("The planner session activation was superseded.");
        }
        const meta = await tables.meta.get(ownerId);
        if (meta?.sessionEnding) {
          if (!recoverEndingSession && meta.sessionBinding === sessionBinding) {
            throw new Error("The planner session is ending.");
          }
          await Promise.all([
            tables.tasks.where("ownerId").equals(ownerId).delete(),
            tables.outbox.where("ownerId").equals(ownerId).delete(),
            tables.conflicts.where("ownerId").equals(ownerId).delete(),
            tables.calendarEventRanges.where("ownerId").equals(ownerId).delete(),
            tables.attachmentThumbnails.where("ownerId").equals(ownerId).delete(),
            deleteOwnerEntityRows(tables, ownerId),
            tables.meta.delete(ownerId)
          ]);
        }
        await Promise.all([
          tables.meta.put(activeReplicaMeta(ownerId, sessionBinding)),
          tables.meta.delete(SESSION_ACTIVATION_META_KEY)
        ]);
        await sweepOrphanedEntityRows(tables);
        activated = true;
      }
    );
  } catch (error) {
    // A transient verification failure that fenced nothing puts back exactly the marker this
    // attempt replaced, so a previously verified session keeps the cold offline shell while
    // activation retries (LF-28) and an earlier rejection stays recorded. Every other failure
    // records `failed`, including a rejection seen by an attempt that joined another tab's
    // pending activation, so a later transient failure cannot erase it.
    const retryable = isRetryablePlannerReplicaActivationError(error);
    if (ownsAttempt || !retryable) {
      await database
        .transaction("rw", database.meta, async (transaction) => {
          const { meta } = transactionTables(transaction);
          const attempt = await meta.get(SESSION_ACTIVATION_META_KEY);
          if (attempt?.activationAttemptId !== activationAttemptId) return;
          if (ownsAttempt && retryable && !quarantined) {
            if (attempt.activationState !== "pending") return;
            if (previousAttempt) await meta.put(previousAttempt);
            else await meta.delete(SESSION_ACTIVATION_META_KEY);
            return;
          }
          await meta.put(
            sessionActivationMeta(activationAttemptId, "failed", ownerId, sessionBinding)
          );
        })
        .catch(() => undefined);
    }
    throw error;
  } finally {
    database.close();
  }
  if (activated) broadcastActiveReplicaSession(databaseName, ownerId, sessionBinding);
}

export async function activatePlannerReplicaSession(
  ownerId: string,
  sessionBinding: string,
  options: PlannerReplicaSessionActivationOptions = {}
): Promise<void> {
  await activateVerifiedPlannerReplicaSession(ownerId, sessionBinding, false, options);
}

export async function recoverPlannerReplicaSession(
  ownerId: string,
  sessionBinding: string,
  options: PlannerReplicaSessionActivationOptions = {}
): Promise<void> {
  await activateVerifiedPlannerReplicaSession(ownerId, sessionBinding, true, options);
}

export async function reconcilePlannerReplicaCalendarProjectionEpoch(
  ownerId: string,
  projectionEpochValue: string,
  options: PlannerReplicaCalendarEventPurgeOptions = {}
): Promise<boolean | null> {
  const projectionEpoch = calendarProjectionEpoch(projectionEpochValue).value;
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  const sessionBinding = options.sessionBinding ?? null;

  const reconcileWithFence = async (
    verifiedCurrentSession: boolean
  ): Promise<"changed" | "current" | "stale" | "empty" | "verification-required"> =>
    await database.transaction(
      "rw",
      database.calendarEventRanges,
      database.meta,
      async (transaction) => {
        const tables = transactionTables(transaction);
        const [rangeCount, meta, active] = await Promise.all([
          tables.calendarEventRanges.where("ownerId").equals(ownerId).count(),
          tables.meta.get(ownerId),
          tables.meta.get(ACTIVE_REPLICA_META_KEY)
        ]);
        if (!meta && rangeCount === 0) return "empty";
        if (!meta || meta.sessionEnding) throw new Error("The planner session is ending.");
        const activeSessionMatches =
          active?.activeOwnerId === ownerId &&
          (sessionBinding === null || active.activeSessionBinding === sessionBinding);
        const storedSessionMatches =
          sessionBinding === null || meta.sessionBinding === sessionBinding;
        if (!activeSessionMatches || (!verifiedCurrentSession && !storedSessionMatches)) {
          return "verification-required";
        }
        const next = reconcileCalendarProjectionEpochMeta(meta, projectionEpoch);
        if (next.status !== "changed") return next.status;
        await tables.calendarEventRanges.where("ownerId").equals(ownerId).delete();
        await tables.meta.put(next.meta);
        return next.status;
      }
    );

  let result: "changed" | "current" | "stale" | "empty" | "verification-required";
  try {
    await database.open();
    result = await reconcileWithFence(false);
    if (result === "verification-required") {
      database.close();
      if (!sessionBinding) {
        throw new Error("The authenticated planner session must be activated online.");
      }
      await activatePlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB: options.indexedDB,
        IDBKeyRange: options.IDBKeyRange,
        fetch: options.fetch
      });
      await database.open();
      result = await reconcileWithFence(true);
      if (result === "verification-required") {
        throw new Error("The authenticated planner session could not be verified.");
      }
    }
  } finally {
    database.close();
  }

  if (result === "changed" && typeof window !== "undefined" && "BroadcastChannel" in window) {
    const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    channel.postMessage({
      kind: "calendar-events-purged",
      requestSync: false
    } satisfies ReplicaBroadcastMessage);
    channel.close();
  }
  if (result === "stale") return null;
  return result === "changed";
}

export async function purgePlannerReplicaCalendarEventRanges(
  ownerId: string,
  options: PlannerReplicaCalendarEventPurgeOptions = {}
): Promise<boolean> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  const sessionBinding = options.sessionBinding ?? null;

  const clearWithFence = async (
    verifiedCurrentSession: boolean
  ): Promise<"cleared" | "empty" | "verification-required"> =>
    await database.transaction(
      "rw",
      database.calendarEventRanges,
      database.meta,
      async (transaction) => {
        const tables = transactionTables(transaction);
        const [rangeCount, meta, active] = await Promise.all([
          tables.calendarEventRanges.where("ownerId").equals(ownerId).count(),
          tables.meta.get(ownerId),
          tables.meta.get(ACTIVE_REPLICA_META_KEY)
        ]);
        if (rangeCount === 0) return "empty";
        if (meta?.sessionEnding) throw new Error("The planner session is ending.");
        const activeSessionMatches =
          active?.activeOwnerId === ownerId &&
          (sessionBinding === null || active.activeSessionBinding === sessionBinding);
        const storedSessionMatches =
          sessionBinding === null || meta?.sessionBinding === sessionBinding;
        if (!activeSessionMatches || (!verifiedCurrentSession && !storedSessionMatches)) {
          return "verification-required";
        }
        await tables.calendarEventRanges.where("ownerId").equals(ownerId).delete();
        return "cleared";
      }
    );

  let result: "cleared" | "empty" | "verification-required";
  try {
    await database.open();
    result = await clearWithFence(false);
    if (result === "verification-required") {
      database.close();
      if (!sessionBinding) {
        throw new Error("The authenticated planner session must be activated online.");
      }
      await activatePlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB: options.indexedDB,
        IDBKeyRange: options.IDBKeyRange,
        fetch: options.fetch
      });
      await database.open();
      result = await clearWithFence(true);
      if (result === "verification-required") {
        throw new Error("The authenticated planner session could not be verified.");
      }
    }
  } finally {
    database.close();
  }

  if (
    (result === "cleared" || result === "empty") &&
    typeof window !== "undefined" &&
    "BroadcastChannel" in window
  ) {
    const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    channel.postMessage({
      kind: "calendar-events-purged",
      requestSync: false
    } satisfies ReplicaBroadcastMessage);
    channel.close();
  }
  return result === "cleared";
}

export async function preparePlannerReplicaForSessionEnd(
  ownerId: string,
  options: PlannerReplicaSessionEndOptions = {}
): Promise<PlannerReplicaSessionEndResult> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  try {
    await database.open();
    const result = await clearReplicaForSessionEnd(
      database,
      ownerId,
      options.discardPending ?? false,
      options.sessionBinding,
      true
    );
    if (
      result.status === "cleared" &&
      (result.hadReplica || result.fenced) &&
      typeof window !== "undefined" &&
      "BroadcastChannel" in window
    ) {
      const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
      channel.postMessage({ kind: "purged", requestSync: false } satisfies ReplicaBroadcastMessage);
      channel.close();
    }
    if (result.status === "cleared" && result.fenced) {
      broadcastActiveReplicaSession(databaseName, null, null);
    }
    return result;
  } finally {
    database.close();
  }
}

export async function purgePlannerReplica(
  ownerId: string,
  options: PlannerReplicaBootstrapOptions = {}
): Promise<boolean> {
  await migratePlannerReplicaNamespace(options);
  const databaseName = options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME;
  const database = new ReplicaDatabase(databaseName, options.indexedDB, options.IDBKeyRange);
  let purged = false;
  try {
    await database.open();
    const result = await clearReplicaForSessionEnd(database, ownerId, true, null, false);
    purged = result.status === "cleared" && result.hadReplica;
  } finally {
    database.close();
  }

  if (purged && typeof window !== "undefined" && "BroadcastChannel" in window) {
    const channel = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    channel.postMessage({ kind: "purged", requestSync: false } satisfies ReplicaBroadcastMessage);
    channel.close();
  }
  return purged;
}
