"use client";

import { useCallback, useEffect, useState } from "react";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import type { ProjectedEntityRecord } from "@/lib/planner-replica/entity-projection";
import type { SyncEntityKind } from "@/lib/planner-sync-protocol";

/** The catalog kinds Tasks shows from the replica (ADR 0055, Track B). */
export type ProjectedCatalogKind = "list" | "label" | "saved-view";

export type ProjectedCatalog<Item> = { items: Item[] | null; show(items: Item[]): void };

/**
 * The catalog of one kind as the replica shows it: the server's rows with this device's queued
 * changes, mapped by `toCatalog`. Null while the replica cannot answer for the kind, because the
 * server does not advertise it, its stores are stale after a rollback, or its first snapshot has
 * not completed; the Tasks sidebar then keeps what it reads today.
 *
 * It reads again when a sync starts or ends, when entity staleness or the advertisement changes,
 * and when this device queues, settles, or sets aside a change of the kind, and keeps the previous
 * items while that read runs. A read that finds the same items keeps the previous value. `show`
 * takes the items a command read after saving, so they show before that read. `toCatalog` must be
 * a stable function.
 */
export function useProjectedCatalog<Kind extends ProjectedCatalogKind, Item>(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null,
  kind: Kind,
  toCatalog: (records: readonly ProjectedEntityRecord<Kind>[]) => Item[]
): ProjectedCatalog<Item> {
  const [items, setItems] = useState<Item[] | null>(null);
  const show = useCallback((next: Item[]) => {
    setItems((previous) => (sameItems(previous, next) ? previous : next));
  }, []);
  const key = projectedEntityReadKey(replica, snapshot, kind);
  useEffect(() => {
    if (!replica || key === null) return;
    let cancelled = false;
    void replica.readProjectedEntities(kind).then(
      (records) => {
        if (cancelled) return;
        const next = records ? toCatalog(records) : null;
        setItems((previous) => (sameItems(previous, next) ? previous : next));
      },
      () => {
        if (!cancelled) setItems(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [replica, key, kind, toCatalog]);
  return { items: key === null ? null : items, show };
}

/**
 * When a projected read of one entity kind must run again: a sync starts or ends, entity
 * staleness or the advertisement changes, or this device queues, settles, or sets aside a change
 * of the kind. Null while the server does not advertise the kind or there is no replica.
 */
export function projectedEntityReadKey(
  replica: unknown,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null,
  kind: SyncEntityKind
): string | null {
  if (!replica || !snapshot || !snapshot.syncFeatures?.entityKinds.includes(kind)) return null;
  const queued = snapshot.queuedChanges
    .filter(({ mutation }) => (mutation as { entityKind?: unknown }).entityKind === kind)
    .map(({ mutationId }) => mutationId)
    .join(" ");
  return `${snapshot.phase}|${snapshot.lastSyncedAt ?? ""}|${snapshot.entityStoresStale ? "stale" : "current"}|${queued}`;
}

function sameItems<Item>(previous: Item[] | null, next: Item[] | null): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  return JSON.stringify(previous) === JSON.stringify(next);
}
