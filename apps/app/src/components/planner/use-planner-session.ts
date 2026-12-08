"use client";

import type { SyncActivityTracker } from "@/lib/sync-activity";

import { usePlannerTabReplica } from "@/hooks/use-planner-tab-replica";
import { plannerBackgroundSyncWanted, requestPlannerBackgroundSync } from "@/lib/background-sync";
import { readAndMigrateStorageValue } from "@/lib/browser-storage-migration";
import {
  BRAINDUMP_GROUP,
  flattenTaskGroups,
  isWeeklyBacklogGroup,
  type EntitlementView,
  type PlannerTask
} from "@/lib/planner";
import {
  createPlannerMutationState,
  plannerGroupsFromReplica,
  type PlannerMutationState,
  type PlannerTaskGroups
} from "@/lib/planner-mutations";
import {
  isRetryablePlannerReplicaActivationError,
  plannerReplicaActivationRetryDelay,
  type PlannerReplica,
  type PlannerReplicaSnapshot
} from "@/lib/planner-replica";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { PlannerUser } from "../planner-types";
import { LOCAL_STORAGE_VERSION, isStoredTask } from "./planner-core";

/**
 * Run a user-requested sync and report whether it completed. `retry()` resolves with the
 * snapshot taken inside the sync, before it settles, so the outcome is read from the replica's
 * settled snapshot afterwards: no error left, not offline, not still syncing. A deferred sync
 * keeps its last error, so it reports false.
 */
export async function retryPlannerReplicaSync(
  replica: Pick<PlannerReplica, "retry" | "getSnapshot">
): Promise<boolean> {
  try {
    await replica.retry();
  } catch {
    // The replica publishes a durable error state for the failed sync.
    return false;
  }
  const settled = replica.getSnapshot();
  return settled.syncError === null && settled.phase === "idle";
}

type SetPlannerMutationState = (
  next: PlannerMutationState | ((current: PlannerMutationState) => PlannerMutationState)
) => void;

type UsePlannerSessionOptions = {
  dates: string[];
  entitlement: EntitlementView;
  initialDates: string[];
  initialTasks: PlannerTask[];
  materializedGroups: PlannerTaskGroups;
  mode: "mock" | "live";
  offlineAccessEndsAt: string;
  offlineRestore: boolean;
  persistenceKey?: string;
  setMutationState: SetPlannerMutationState;
  syncScopeToken?: string | null;
  syncActivity: SyncActivityTracker;
  user: PlannerUser;
  usesLocalPersistence: boolean;
  usesReplica: boolean;
};

export function usePlannerSession({
  dates,
  entitlement,
  initialDates,
  initialTasks,
  materializedGroups,
  mode,
  offlineAccessEndsAt,
  offlineRestore,
  persistenceKey,
  setMutationState,
  syncScopeToken,
  syncActivity,
  user,
  usesLocalPersistence,
  usesReplica
}: UsePlannerSessionOptions) {
  const [storageReady, setStorageReady] = useState(!usesReplica && mode !== "mock");
  const [replicaStartupReady, setReplicaStartupReady] = useState(!usesReplica);
  const [localRestoreError, setLocalRestoreError] = useState<string | null>(null);
  const [localSaveError, setLocalSaveError] = useState<string | null>(null);
  const replicaRef = useRef<PlannerReplica | null>(null);
  const replicaInitializedRef = useRef(false);
  const signOutInProgressRef = useRef(false);
  const [replicaSnapshot, setReplicaSnapshot] = useState<PlannerReplicaSnapshot | null>(null);
  const [replicaAccessExpired, setReplicaAccessExpired] = useState(false);
  const [offlineLeaseExpired, setOfflineLeaseExpired] = useState(false);
  const [calendarEventPurgeRevision, setCalendarEventPurgeRevision] = useState(0);

  const persistenceIdentity = persistenceKey ?? user.id ?? user.email;
  const localStorageKey = `uredan:planner:v${LOCAL_STORAGE_VERSION}:${persistenceIdentity}`;
  const legacyLocalStorageKey = `nunc:planner:v${LOCAL_STORAGE_VERSION}:${persistenceIdentity}`;
  const replicaOwnerId = user.id ?? persistenceKey ?? user.email;
  const replicaBootstrap = useMemo(
    () => ({
      schemaVersion: 1 as const,
      user: {
        id: replicaOwnerId,
        name: user.name ?? null,
        email: user.email,
        avatarUrl: user.avatarUrl ?? null,
        timeZone: user.timeZone
      },
      mode,
      offlineAccessEndsAt
    }),
    [
      mode,
      offlineAccessEndsAt,
      replicaOwnerId,
      user.avatarUrl,
      user.email,
      user.name,
      user.timeZone
    ]
  );
  // One replica per tab (LF-30): Planner, its Quick Add, route Quick Add, and Tasks share it.
  const tabReplica = usePlannerTabReplica({
    ownerId: replicaOwnerId,
    mode,
    initialTasks,
    entitlement,
    bootstrap: replicaBootstrap,
    syncScopeToken,
    syncActivity,
    forceOffline: offlineRestore
  });
  const quickAddReplica = tabReplica;

  /**
   * Request an automatic sync. Resolves true only when the server was reached (or, for the local
   * preview replica, when there is no server): a sync deferred by backoff or `Retry-After`, an
   * offline device, or an unavailable replica resolves false.
   */
  const syncReplica = useCallback(async (): Promise<boolean> => {
    const replica = replicaRef.current;
    if (!replica) return false;
    try {
      const attempt = await replica.attemptSync();
      return attempt.status === "synced" || attempt.status === "local";
    } catch {
      // The replica publishes a durable error state. Keeping this rejection
      // local prevents connectivity failures from becoming unhandled promises.
      return false;
    }
  }, []);

  /**
   * A user-requested sync (Retry): skips the client backoff but still honours a server
   * `Retry-After`. Resolves true only when the sync completed without leaving an error.
   */
  const retryReplica = useCallback(async (): Promise<boolean> => {
    const replica = replicaRef.current;
    if (!replica) return false;
    return retryPlannerReplicaSync(replica);
  }, []);

  useEffect(() => {
    if (!usesReplica) return;

    let cancelled = false;
    const replica = tabReplica;
    replicaRef.current = replica;
    replicaInitializedRef.current = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setStorageReady(false);
        setReplicaStartupReady(false);
      }
    });

    const applySnapshot = () => {
      if (cancelled) return;
      const snapshot = replica.getSnapshot();
      setReplicaSnapshot(snapshot);
      if (!snapshot.initialized) {
        if (replicaInitializedRef.current) {
          setStorageReady(false);
          setMutationState(createPlannerMutationState([], initialDates));
          if (!signOutInProgressRef.current) window.location.replace("/sign-in");
        }
        return;
      }

      replicaInitializedRef.current = true;
      setStorageReady(true);
      // The replica is the only read model (LF-37). Canonical online results are written into
      // it, so nothing held in memory needs merging back; unchanged days keep their arrays.
      setMutationState((current) => ({
        ...current,
        authoritative: plannerGroupsFromReplica(
          { tasks: snapshot.tasks, group: replica.getGroupTasks },
          Object.keys(current.authoritative).filter(
            (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
          )
        )
      }));
    };
    const unsubscribe = replica.subscribe(applySnapshot);
    const unsubscribeCalendarEventPurges = replica.subscribeCalendarEventPurges(() => {
      if (!cancelled) setCalendarEventPurgeRevision((current) => current + 1);
    });

    // A transient session-verification failure (network, timeout, rate limit, server error)
    // retries activation automatically with backoff, and immediately on reconnect or focus,
    // instead of leaving the planner read-only until a manual Retry (LF-28).
    let activationRetryTimer: number | null = null;
    let activationRetryAttempt = 0;
    let activationRetryPending = false;
    let activationInFlight: Promise<void> | null = null;
    const clearActivationRetry = () => {
      if (activationRetryTimer !== null) window.clearTimeout(activationRetryTimer);
      activationRetryTimer = null;
    };
    const activate = (): Promise<void> => {
      if (activationInFlight) return activationInFlight;
      const retrying = activationRetryPending;
      activationInFlight = replica
        .initialize()
        .then(() => {
          activationRetryPending = false;
          activationRetryAttempt = 0;
          if (cancelled) return;
          setReplicaStartupReady(true);
          if (retrying) void syncReplica();
        })
        .catch((error: unknown) => {
          applySnapshot();
          if (cancelled) return;
          setReplicaStartupReady(true);
          if (offlineRestore || !isRetryablePlannerReplicaActivationError(error)) {
            // The server rejected this session: stop retrying it.
            activationRetryPending = false;
            clearActivationRetry();
            return;
          }
          activationRetryPending = true;
          clearActivationRetry();
          activationRetryTimer = window.setTimeout(() => {
            activationRetryTimer = null;
            if (!cancelled) void activate();
          }, plannerReplicaActivationRetryDelay(activationRetryAttempt++));
        })
        .finally(() => {
          activationInFlight = null;
        });
      return activationInFlight;
    };
    const retryActivationOnReconnect = () => {
      if (replicaInitializedRef.current || !activationRetryPending) return;
      clearActivationRetry();
      activationRetryAttempt = 0;
      void activate();
    };

    // An already-open tab replica republishes its snapshot as soon as this resolves.
    void activate();

    // Focus, visibility, `online`, and the visible interval go to the tab's sync leader
    // (`sync-cadence.ts`); an uninitialized replica ignores them until its activation retry.
    const stopSyncSchedule = offlineRestore ? null : replica.startSyncSchedule();
    if (!offlineRestore) window.addEventListener("online", retryActivationOnReconnect);

    return () => {
      cancelled = true;
      clearActivationRetry();
      unsubscribe();
      unsubscribeCalendarEventPurges();
      stopSyncSchedule?.();
      if (!offlineRestore) window.removeEventListener("online", retryActivationOnReconnect);
      if (replicaRef.current === replica) replicaRef.current = null;
      // The tab registry closes the replica once no surface of this tab uses it.
    };
  }, [initialDates, offlineRestore, setMutationState, syncReplica, tabReplica, usesReplica]);

  useEffect(() => {
    if (!usesReplica || !replicaStartupReady || offlineRestore) return;
    void syncReplica();
  }, [offlineRestore, replicaStartupReady, syncReplica, usesReplica]);

  // Changes stuck offline or after a failed sync: ask the browser to upload them once it is
  // online, even after every tab has closed (ADR 0057 B; off until its rollout switch flips).
  const backgroundSyncWanted = replicaSnapshot
    ? plannerBackgroundSyncWanted(replicaSnapshot)
    : false;
  useEffect(() => {
    if (backgroundSyncWanted) void requestPlannerBackgroundSync();
  }, [backgroundSyncWanted]);

  useEffect(() => {
    if (!offlineRestore) return;
    const validateSession = () => window.location.assign("/planner");
    window.addEventListener("online", validateSession);
    return () => window.removeEventListener("online", validateSession);
  }, [offlineRestore]);

  useEffect(() => {
    if (!offlineRestore) return;
    let timeoutId = 0;
    const enforceLease = () => {
      const remaining = new Date(offlineAccessEndsAt).getTime() - Date.now();
      if (remaining <= 0) {
        setOfflineLeaseExpired(true);
        window.location.replace("/offline");
        return;
      }
      setOfflineLeaseExpired(false);
      timeoutId = window.setTimeout(enforceLease, Math.min(remaining + 50, 2_147_000_000));
    };
    enforceLease();
    return () => window.clearTimeout(timeoutId);
  }, [offlineAccessEndsAt, offlineRestore]);

  useEffect(() => {
    const writeEndsAt = replicaSnapshot?.entitlement?.writeEndsAt;
    if (!writeEndsAt || replicaSnapshot?.entitlement?.canWrite === false) {
      queueMicrotask(() => setReplicaAccessExpired(false));
      return;
    }

    let timeoutId = 0;
    const update = () => {
      const remaining = new Date(writeEndsAt).getTime() - Date.now();
      if (remaining <= 0) {
        setReplicaAccessExpired(true);
        return;
      }
      setReplicaAccessExpired(false);
      timeoutId = window.setTimeout(update, Math.min(remaining + 50, 2_147_000_000));
    };
    update();
    return () => window.clearTimeout(timeoutId);
  }, [replicaSnapshot?.entitlement?.canWrite, replicaSnapshot?.entitlement?.writeEndsAt]);

  useEffect(() => {
    if (!usesLocalPersistence) return;

    let cancelled = false;
    let restoredGroups: PlannerTaskGroups | null = null;
    let restoreFailed = false;

    try {
      const migration = readAndMigrateStorageValue(
        window.localStorage,
        localStorageKey,
        legacyLocalStorageKey
      );
      const stored = migration.value;
      restoreFailed = migration.migrationFailed;
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.every(isStoredTask)) {
          restoredGroups = createPlannerMutationState(
            parsed.map((task) => ({
              ...task,
              backlogWeekStart: task.backlogWeekStart ?? null
            })),
            dates
          ).authoritative;
        }
      }
    } catch {
      restoreFailed = true;
    }

    queueMicrotask(() => {
      if (cancelled) return;
      if (restoredGroups) {
        setMutationState({ authoritative: restoredGroups, pending: [] });
      }
      setLocalRestoreError(
        restoreFailed
          ? "Local preview tasks could not be restored. Reload the planner to try again."
          : null
      );
      setStorageReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [dates, legacyLocalStorageKey, localStorageKey, setMutationState, usesLocalPersistence]);

  useEffect(() => {
    if (!storageReady || !usesLocalPersistence) return;
    let cancelled = false;
    let saveFailed = false;
    try {
      window.localStorage.setItem(
        localStorageKey,
        JSON.stringify(flattenTaskGroups(materializedGroups))
      );
      window.localStorage.removeItem(legacyLocalStorageKey);
    } catch {
      saveFailed = true;
    }
    queueMicrotask(() => {
      if (cancelled) return;
      setLocalSaveError(
        saveFailed
          ? "Local preview changes could not be saved. Keep this planner open and try the action again."
          : null
      );
    });
    return () => {
      cancelled = true;
    };
  }, [
    legacyLocalStorageKey,
    localStorageKey,
    materializedGroups,
    storageReady,
    usesLocalPersistence
  ]);

  return {
    calendarEventPurgeRevision,
    localRestoreError,
    localSaveError,
    offlineLeaseExpired,
    quickAddReplica,
    replicaAccessExpired,
    replicaOwnerId,
    replicaRef,
    replicaSnapshot,
    replicaStartupReady,
    retryReplica,
    signOutInProgressRef,
    storageReady,
    syncReplica
  };
}
