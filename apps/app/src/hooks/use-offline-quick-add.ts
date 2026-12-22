"use client";

import {
  createOfflineQuickAddStore,
  offlineQuickAddServerSnapshot,
  type OfflineQuickAddCaptureResult,
  type OfflineQuickAddDomainError,
  type OfflineQuickAddStorageError,
  type OfflineQuickAddStore
} from "@/lib/offline-quick-add-store";
import type { PlannerTask } from "@/lib/planner";
import type { PlannerReplica } from "@/lib/planner-replica";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useResourceLifetime } from "./use-resource-lifetime";

export type UseOfflineQuickAddOptions = Readonly<{
  replica: PlannerReplica;
  authenticatedOnlineBefore: boolean;
  canWrite: boolean;
  /**
   * Keeps the store offline whatever the browser reports. An offline shell served while the
   * network is slow or the session is unverified captures locally and never drains (ADR 0010).
   */
  forceOffline?: boolean;
  onSyncedTask(task: PlannerTask): void;
  store?: OfflineQuickAddStore;
}>;

export type UseOfflineQuickAddResult = Readonly<{
  initialized: boolean;
  online: boolean;
  draining: boolean;
  items: ReturnType<OfflineQuickAddStore["getSnapshot"]>["items"];
  storageError: OfflineQuickAddStorageError | null;
  lastError: OfflineQuickAddStorageError | OfflineQuickAddDomainError | null;
  retainedDraft: string | null;
  capture(title: string): Promise<OfflineQuickAddCaptureResult>;
  drain(): Promise<void>;
  /**
   * Starts a drain nobody waits on. A failure is kept in `lastError`, as with `drain()`, but
   * never becomes an unhandled rejection.
   */
  startDrain(): void;
  refresh(): Promise<void>;
  retry(itemId: string): Promise<void>;
  deleteCapture(itemId: string): Promise<void>;
  undoDelete(itemId: string): Promise<void>;
  copy(itemId: string): Promise<string>;
  copyAll(): Promise<string>;
  clearRetainedDraft(): void;
}>;

export function useOfflineQuickAdd(options: UseOfflineQuickAddOptions): UseOfflineQuickAddResult {
  const syncedTaskCallback = useRef(options.onSyncedTask);
  syncedTaskCallback.current = options.onSyncedTask;
  const forceOffline = options.forceOffline === true;
  const forceOfflineRef = useRef(forceOffline);
  forceOfflineRef.current = forceOffline;
  const store = useMemo(
    () =>
      options.store ??
      createOfflineQuickAddStore({
        replica: options.replica,
        authenticatedOnlineBefore: options.authenticatedOnlineBefore,
        lastKnownCanWrite: options.canWrite,
        online: forceOfflineRef.current
          ? false
          : typeof navigator === "undefined"
            ? true
            : navigator.onLine,
        onSyncedTask: (task) => syncedTaskCallback.current(task)
      }),
    [options.replica, options.store]
  );
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => offlineQuickAddServerSnapshot
  );
  const [retainedDraft, setRetainedDraft] = useState<string | null>(null);
  const [lastError, setLastError] = useState<
    OfflineQuickAddStorageError | OfflineQuickAddDomainError | null
  >(null);

  useResourceLifetime(store, (ownedStore) => ownedStore.dispose());

  useEffect(() => {
    store.setCaptureAuthority({
      authenticatedOnlineBefore: options.authenticatedOnlineBefore,
      lastKnownCanWrite: options.canWrite
    });
  }, [options.authenticatedOnlineBefore, options.canWrite, store]);

  useEffect(() => {
    let active = true;
    store.setOnSyncedTask((task) => syncedTaskCallback.current(task));
    const online = () => !forceOffline && navigator.onLine;
    const updateOnline = () => store.setOnline(online());
    const refreshAndDrain = () => {
      void store
        .refresh()
        .then(() => (online() ? store.drain() : undefined))
        .catch((error: OfflineQuickAddStorageError | OfflineQuickAddDomainError) => {
          if (active) setLastError(error);
        });
    };

    updateOnline();
    void store
      .initialize()
      .then(() => (online() ? store.drain() : undefined))
      .catch((error: OfflineQuickAddStorageError | OfflineQuickAddDomainError) => {
        if (active) setLastError(error);
      });
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    window.addEventListener("focus", refreshAndDrain);
    return () => {
      active = false;
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.removeEventListener("focus", refreshAndDrain);
    };
  }, [forceOffline, store]);

  const capture = useCallback(
    async (title: string) => {
      const result = await store.capture(title);
      if (result.ok) {
        setRetainedDraft(null);
        setLastError(null);
        if (store.getSnapshot().online) {
          void store
            .drain()
            .catch((error: OfflineQuickAddStorageError | OfflineQuickAddDomainError) => {
              setLastError(error);
            });
        }
      } else {
        setRetainedDraft(result.draft);
        setLastError(result.error);
      }
      return result;
    },
    [store]
  );

  const withErrorState = useCallback(async (action: () => Promise<void>) => {
    try {
      await action();
      setLastError(null);
    } catch (error) {
      setLastError(error as OfflineQuickAddStorageError | OfflineQuickAddDomainError);
      throw error;
    }
  }, []);

  const drain = useCallback(() => withErrorState(() => store.drain()), [store, withErrorState]);
  const startDrain = useCallback(() => void drain().catch(() => undefined), [drain]);
  const refresh = useCallback(() => withErrorState(() => store.refresh()), [store, withErrorState]);
  const retry = useCallback(
    (itemId: string) => withErrorState(() => store.retry(itemId)),
    [store, withErrorState]
  );
  const deleteCapture = useCallback(
    (itemId: string) => withErrorState(() => store.delete(itemId)),
    [store, withErrorState]
  );
  const undoDelete = useCallback(
    (itemId: string) => withErrorState(() => store.undoDelete(itemId)),
    [store, withErrorState]
  );
  const copy = useCallback((itemId: string) => store.copy(itemId), [store]);
  const copyAll = useCallback(() => store.copyAll(), [store]);

  return {
    initialized: snapshot.initialized,
    online: snapshot.online,
    draining: snapshot.draining,
    items: snapshot.items,
    storageError: snapshot.storageError,
    lastError,
    retainedDraft,
    capture,
    drain,
    startDrain,
    refresh,
    retry,
    deleteCapture,
    undoDelete,
    copy,
    copyAll,
    clearRetainedDraft: () => setRetainedDraft(null)
  };
}
