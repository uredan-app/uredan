import {
  formatSyncEntitySnapshotItem,
  SYNC_ENTITY_KINDS,
  SYNC_SINGLETON_ENTITY_ID,
  type SyncEntityChange,
  type SyncEntityKind,
  type SyncEntityPayloads,
  type SyncEntitySnapshotPage,
  type SyncFeatures
} from "../planner-sync-protocol";
import {
  ownerEntityStoreRows,
  REPLICA_ENTITY_STORES,
  type ReplicaEntityRecord,
  type ReplicaEntityStageRecord,
  type ReplicaMetaRecord,
  type ReplicaTransactionTables
} from "./storage";

/**
 * The replica side of ADR 0055's entity kinds (Release C): which kinds to ask for, the feature
 * advertisement and its rollback, entity changes, and snapshot staging. Every function here
 * runs inside the caller's replica transaction on its bound tables.
 */

/** Every entity kind this build applies, sent in `x-uredan-sync-entities`. */
export const REPLICA_ENTITY_KINDS: readonly SyncEntityKind[] = SYNC_ENTITY_KINDS;

function revisionOf(value: string): bigint {
  return BigInt(value);
}

function isNewer(left: string, right: string): boolean {
  return revisionOf(left) > revisionOf(right);
}

/** The kinds the server serves now: advertised and known to this build. */
export function advertisedEntityKinds(
  meta: Pick<ReplicaMetaRecord, "syncFeatures">
): SyncEntityKind[] {
  const advertised = new Set(meta.syncFeatures?.entityKinds ?? []);
  return REPLICA_ENTITY_KINDS.filter((kind) => advertised.has(kind));
}

/**
 * The `x-uredan-sync-entity-snapshot` value: each advertised kind without a floor, continued
 * from its staged position. Null when no kind needs a snapshot.
 */
export function entitySnapshotHeader(
  meta: Pick<ReplicaMetaRecord, "syncFeatures" | "entityFloors" | "entitySnapshots">
): string | null {
  const items = advertisedEntityKinds(meta).flatMap((kind) => {
    if (meta.entityFloors?.[kind] !== undefined) return [];
    return [meta.entitySnapshots?.[kind]?.next ?? formatSyncEntitySnapshotItem(kind, null)];
  });
  return items.length > 0 ? items.join(", ") : null;
}

export type EntityMetaFields = Pick<
  ReplicaMetaRecord,
  "syncFeatures" | "entityStoresStale" | "entityFloors" | "entitySnapshots" | "stagedEntityChanges"
>;

/**
 * The metadata after a response's feature advertisement. `undefined` means the exchange carried
 * no information (no change). A missing header after one was seen is a rollback: the stores stay
 * but become stale, and every floor and staged snapshot is dropped so snapshots are requested
 * again once the header returns. A kind the server stops advertising loses its floor too, because
 * its changes stop arriving while the cursor still advances.
 */
export function entityFeatureState(
  meta: EntityMetaFields,
  features: SyncFeatures | null | undefined
): { fields: EntityMetaFields; clearStages: readonly SyncEntityKind[] } {
  // Only the entity fields: callers spread this over a metadata record.
  const current: EntityMetaFields = {
    syncFeatures: meta.syncFeatures,
    entityStoresStale: meta.entityStoresStale,
    entityFloors: meta.entityFloors,
    entitySnapshots: meta.entitySnapshots,
    stagedEntityChanges: meta.stagedEntityChanges
  };
  if (features === undefined) return { fields: current, clearStages: [] };
  if (features === null) {
    if (!meta.syncFeatures) return { fields: current, clearStages: [] };
    return {
      fields: {
        ...current,
        syncFeatures: null,
        entityStoresStale: true,
        entityFloors: {},
        entitySnapshots: {}
      },
      clearStages: REPLICA_ENTITY_KINDS
    };
  }
  const advertised = new Set(features.entityKinds);
  const keep = <Value>(record: Partial<Record<SyncEntityKind, Value>> | undefined) =>
    Object.fromEntries(
      Object.entries(record ?? {}).filter(([kind]) => advertised.has(kind))
    ) as Partial<Record<SyncEntityKind, Value>>;
  return {
    fields: {
      ...current,
      syncFeatures: features,
      entityStoresStale: false,
      entityFloors: keep(meta.entityFloors),
      entitySnapshots: keep(meta.entitySnapshots)
    },
    clearStages: REPLICA_ENTITY_KINDS.filter((kind) => !advertised.has(kind))
  };
}

export async function readEntity(
  tables: ReplicaTransactionTables,
  ownerId: string,
  kind: SyncEntityKind,
  id: string
): Promise<ReplicaEntityRecord | undefined> {
  switch (kind) {
    case "list":
      return tables.lists.get([ownerId, id]);
    case "label":
      return tables.labels.get([ownerId, id]);
    case "saved-view":
      return tables.savedViews.get([ownerId, id]);
    case "planner-preferences":
      return id === SYNC_SINGLETON_ENTITY_ID ? tables.plannerPreferences.get(ownerId) : undefined;
    case "trashed-task":
      return tables.trashedTasks.get([ownerId, id]);
    case "attachment":
      return tables.attachments.get([ownerId, id]);
    case "status-catalog":
      return tables.statusCatalogs.get([ownerId, id]);
  }
}

/** Every stored row of one kind for the owner. */
export async function readEntities<Kind extends SyncEntityKind>(
  tables: ReplicaTransactionTables,
  ownerId: string,
  kind: Kind
): Promise<ReplicaEntityRecord<Kind>[]> {
  switch (kind) {
    case "list":
      return (await tables.lists.where("ownerId").equals(ownerId).toArray()) as never;
    case "label":
      return (await tables.labels.where("ownerId").equals(ownerId).toArray()) as never;
    case "saved-view":
      return (await tables.savedViews.where("ownerId").equals(ownerId).toArray()) as never;
    case "planner-preferences": {
      const row = await tables.plannerPreferences.get(ownerId);
      return (row ? [row] : []) as never;
    }
    case "trashed-task":
      return (await tables.trashedTasks.where("ownerId").equals(ownerId).toArray()) as never;
    case "attachment":
      return (await tables.attachments.where("ownerId").equals(ownerId).toArray()) as never;
    case "status-catalog":
      return (await tables.statusCatalogs.where("ownerId").equals(ownerId).toArray()) as never;
  }
  return [];
}

async function writeEntity(
  tables: ReplicaTransactionTables,
  ownerId: string,
  kind: SyncEntityKind,
  id: string,
  entity: SyncEntityPayloads[SyncEntityKind],
  revision: string,
  provisional = false
): Promise<void> {
  const row = {
    ownerId,
    id,
    entity,
    revision,
    ...(provisional ? { provisional: true as const } : {})
  };
  switch (kind) {
    case "list":
      await tables.lists.put(row as ReplicaEntityRecord<"list">);
      return;
    case "label":
      await tables.labels.put({
        ...(row as ReplicaEntityRecord<"label">),
        listId: (entity as SyncEntityPayloads["label"]).listId ?? ""
      });
      return;
    case "saved-view":
      await tables.savedViews.put(row as ReplicaEntityRecord<"saved-view">);
      return;
    case "planner-preferences":
      await tables.plannerPreferences.put(row as ReplicaEntityRecord<"planner-preferences">);
      return;
    case "trashed-task":
      await tables.trashedTasks.put(row as ReplicaEntityRecord<"trashed-task">);
      return;
    case "attachment":
      await tables.attachments.put({
        ...(row as ReplicaEntityRecord<"attachment">),
        taskId: (entity as SyncEntityPayloads["attachment"]).taskId
      });
      return;
    case "status-catalog":
      await tables.statusCatalogs.put({
        ...(row as ReplicaEntityRecord<"status-catalog">),
        listId: (entity as SyncEntityPayloads["status-catalog"]).listId ?? ""
      });
  }
}

async function removeEntity(
  tables: ReplicaTransactionTables,
  ownerId: string,
  kind: SyncEntityKind,
  id: string
): Promise<void> {
  switch (kind) {
    case "list":
      await tables.lists.delete([ownerId, id]);
      return;
    case "label":
      await tables.labels.delete([ownerId, id]);
      return;
    case "saved-view":
      await tables.savedViews.delete([ownerId, id]);
      return;
    case "planner-preferences":
      if (id === SYNC_SINGLETON_ENTITY_ID) await tables.plannerPreferences.delete(ownerId);
      return;
    case "trashed-task":
      await tables.trashedTasks.delete([ownerId, id]);
      return;
    case "attachment":
      await tables.attachments.delete([ownerId, id]);
      return;
    case "status-catalog":
      await tables.statusCatalogs.delete([ownerId, id]);
  }
}

/**
 * Writes one row as of a settled mutation's result: `entity` null removes it. A `provisional` row
 * yields to any change and to the next snapshot of its kind.
 */
export async function writeSettledEntity(
  tables: ReplicaTransactionTables,
  ownerId: string,
  kind: SyncEntityKind,
  id: string,
  entity: SyncEntityPayloads[SyncEntityKind] | null,
  revision: string,
  provisional: boolean
): Promise<void> {
  if (entity === null) await removeEntity(tables, ownerId, kind, id);
  else await writeEntity(tables, ownerId, kind, id, entity, revision, provisional);
}

/**
 * Forgets the owner's entity history when its task history is replaced: after a cursor reset
 * (another server history, such as a point-in-time restore) and after a projection-version
 * change re-pulls the tasks. Every floor, staged page, and staged group change is dropped, and
 * every stored row becomes provisional, so the next snapshot of its kind replaces or removes it
 * whatever its revision. Returns the metadata fields to write.
 */
export async function resetEntityHistory(
  tables: ReplicaTransactionTables,
  ownerId: string
): Promise<Pick<ReplicaMetaRecord, "entityFloors" | "entitySnapshots" | "stagedEntityChanges">> {
  await clearEntityStages(tables, ownerId, REPLICA_ENTITY_KINDS);
  const mark = (row: { provisional?: true }) => {
    row.provisional = true;
  };
  await Promise.all(
    REPLICA_ENTITY_STORES.map((store) => ownerEntityStoreRows(tables, store, ownerId).modify(mark))
  );
  return { entityFloors: {}, entitySnapshots: {}, stagedEntityChanges: [] };
}

/** Drops the staged snapshot rows of the given kinds. */
export async function clearEntityStages(
  tables: ReplicaTransactionTables,
  ownerId: string,
  kinds: readonly SyncEntityKind[]
): Promise<void> {
  for (const kind of kinds) {
    await tables.entityStages.where("[ownerId+entityKind]").equals([ownerId, kind]).delete();
  }
}

/**
 * Applies entity changes in pull order. A change at or below its kind's floor is older than the
 * applied snapshot; a stored row with a newer revision is never replaced. While a kind's snapshot
 * is staging, a delete is staged too, so completing that snapshot cannot restore the entity.
 * Returns how many rows changed.
 */
export async function applyEntityChanges(
  tables: ReplicaTransactionTables,
  ownerId: string,
  meta: Pick<ReplicaMetaRecord, "entityFloors" | "entitySnapshots">,
  changes: readonly SyncEntityChange[]
): Promise<number> {
  let written = 0;
  for (const change of changes) {
    const kind = change.entityKind;
    const floor = meta.entityFloors?.[kind];
    if (floor !== undefined && !isNewer(change.revision, floor)) continue;
    const stored = await readEntity(tables, ownerId, kind, change.entityId);
    if (stored && !stored.provisional && isNewer(stored.revision, change.revision)) continue;
    if (change.kind === "entity-upsert") {
      await writeEntity(tables, ownerId, kind, change.entityId, change.entity, change.revision);
    } else {
      await removeEntity(tables, ownerId, kind, change.entityId);
      if (meta.entitySnapshots?.[kind]) {
        const staged = await tables.entityStages.get([ownerId, kind, change.entityId]);
        if (!staged || !isNewer(staged.revision, change.revision)) {
          await tables.entityStages.put({
            ownerId,
            entityKind: kind,
            id: change.entityId,
            revision: change.revision,
            entity: null
          });
        }
      }
    }
    written += 1;
  }
  return written;
}

/**
 * Applies a completed snapshot of one kind: every staged entity whose revision is at least the
 * stored row's replaces it, a staged delete removes it, and a stored row the snapshot does not
 * contain is removed unless a change newer than the snapshot wrote it. Provisional rows always
 * yield. Returns how many rows changed.
 */
async function completeEntitySnapshot(
  tables: ReplicaTransactionTables,
  ownerId: string,
  kind: SyncEntityKind,
  snapshotRevision: string
): Promise<number> {
  const staged = await tables.entityStages
    .where("[ownerId+entityKind]")
    .equals([ownerId, kind])
    .toArray();
  const stored = new Map((await readEntities(tables, ownerId, kind)).map((row) => [row.id, row]));
  const present = new Set<string>();
  let written = 0;
  for (const stage of staged) {
    const row = stored.get(stage.id);
    const yields = !row || row.provisional || !isNewer(row.revision, stage.revision);
    if (stage.entity === null) {
      if (row && yields) {
        await removeEntity(tables, ownerId, kind, stage.id);
        written += 1;
      }
      continue;
    }
    present.add(stage.id);
    if (yields) {
      await writeEntity(tables, ownerId, kind, stage.id, stage.entity, stage.revision);
      written += 1;
    }
  }
  for (const row of stored.values()) {
    if (present.has(row.id)) continue;
    if (row.provisional || !isNewer(row.revision, snapshotRevision)) {
      await removeEntity(tables, ownerId, kind, row.id);
      written += 1;
    }
  }
  await clearEntityStages(tables, ownerId, [kind]);
  return written;
}

/**
 * Stages a response's snapshot pages and completes each kind whose last page arrived. A page
 * with another revision than the staged one restarted the snapshot: earlier staged rows are
 * dropped, except deletes newer than the new snapshot. Returns the updated floors and staging
 * positions, and how many rows changed.
 */
export async function stageEntitySnapshotPages(
  tables: ReplicaTransactionTables,
  ownerId: string,
  meta: Pick<ReplicaMetaRecord, "entityFloors" | "entitySnapshots">,
  pages: readonly SyncEntitySnapshotPage[]
): Promise<{
  entityFloors: Partial<Record<SyncEntityKind, string>>;
  entitySnapshots: Partial<Record<SyncEntityKind, { revision: string; next: string }>>;
  written: number;
}> {
  const entityFloors = { ...meta.entityFloors };
  const entitySnapshots = { ...meta.entitySnapshots };
  let written = 0;
  for (const page of pages) {
    const kind = page.entityKind;
    if (entitySnapshots[kind]?.revision !== page.revision) {
      const stale = await tables.entityStages
        .where("[ownerId+entityKind]")
        .equals([ownerId, kind])
        .toArray();
      const dropped = stale
        .filter((stage) => stage.entity !== null || !isNewer(stage.revision, page.revision))
        .map((stage) => [ownerId, kind, stage.id] as [string, string, string]);
      if (dropped.length > 0) await tables.entityStages.bulkDelete(dropped);
    }
    for (const entry of page.entities) {
      const existing = await tables.entityStages.get([ownerId, kind, entry.entityId]);
      if (existing && isNewer(existing.revision, entry.revision)) continue;
      await tables.entityStages.put({
        ownerId,
        entityKind: kind,
        id: entry.entityId,
        revision: entry.revision,
        entity: entry.entity
      } satisfies ReplicaEntityStageRecord);
    }
    if (page.next !== null) {
      entitySnapshots[kind] = { revision: page.revision, next: page.next };
      continue;
    }
    written += await completeEntitySnapshot(tables, ownerId, kind, page.revision);
    entityFloors[kind] = page.revision;
    delete entitySnapshots[kind];
  }
  return { entityFloors, entitySnapshots, written };
}
