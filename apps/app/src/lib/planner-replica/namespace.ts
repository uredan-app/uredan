import {
  ACTIVE_REPLICA_META_KEY,
  DEFAULT_REPLICA_DATABASE_NAME,
  NAMESPACE_MIGRATION_META_KEY,
  NAMESPACE_MIGRATION_LOCK_NAME,
  ReplicaDatabase,
  SESSION_ACTIVATION_META_KEY,
  TRANSITIONAL_ACTIVE_REPLICA_META_KEY,
  TRANSITIONAL_REPLICA_DATABASE_NAME,
  TRANSITIONAL_SESSION_ACTIVATION_META_KEY,
  namespaceMigrationMeta,
  sessionActivationMeta,
  transitionalSessionChannelName,
  type PlannerReplicaBootstrapOptions,
  type PlannerReplicaConflict,
  type ReplicaAttachmentThumbnailRecord,
  type ReplicaCalendarEventRangeRecord,
  type ReplicaMetaRecord,
  type ReplicaOutboxRecord,
  type ReplicaSessionBroadcastMessage,
  type ReplicaTaskRecord,
  transactionTables
} from "./storage";

type ReplicaNamespaceSnapshot = {
  tasks: ReplicaTaskRecord[];
  outbox: ReplicaOutboxRecord[];
  meta: ReplicaMetaRecord[];
  conflicts: PlannerReplicaConflict[];
  calendarEventRanges: ReplicaCalendarEventRangeRecord[];
  attachmentThumbnails: ReplicaAttachmentThumbnailRecord[];
};

function migratedMetaRecord(record: ReplicaMetaRecord): ReplicaMetaRecord {
  if (record.ownerId === TRANSITIONAL_ACTIVE_REPLICA_META_KEY) {
    return { ...record, ownerId: ACTIVE_REPLICA_META_KEY };
  }
  if (record.ownerId === TRANSITIONAL_SESSION_ACTIVATION_META_KEY) {
    return {
      ...record,
      ownerId: SESSION_ACTIVATION_META_KEY,
      activationState: record.activationState === "pending" ? "failed" : record.activationState
    };
  }
  return record;
}

function hasReplicaNamespaceData(snapshot: ReplicaNamespaceSnapshot): boolean {
  return (
    snapshot.tasks.length > 0 ||
    snapshot.outbox.length > 0 ||
    snapshot.meta.some(
      (record) =>
        record.ownerId !== TRANSITIONAL_SESSION_ACTIVATION_META_KEY ||
        record.activationState !== "cancelled"
    ) ||
    snapshot.conflicts.length > 0 ||
    snapshot.calendarEventRanges.length > 0 ||
    snapshot.attachmentThumbnails.length > 0
  );
}

async function replicaNamespaceSnapshot(
  database: ReplicaDatabase
): Promise<ReplicaNamespaceSnapshot> {
  return database.transaction(
    "rw",
    [
      database.tasks,
      database.outbox,
      database.meta,
      database.conflicts,
      database.calendarEventRanges,
      database.attachmentThumbnails
    ],
    async (transaction) => {
      const tables = transactionTables(transaction);
      const [tasks, outbox, meta, conflicts, calendarEventRanges, attachmentThumbnails] =
        await Promise.all([
          tables.tasks.toArray(),
          tables.outbox.toArray(),
          tables.meta.toArray(),
          tables.conflicts.toArray(),
          tables.calendarEventRanges.toArray(),
          tables.attachmentThumbnails.toArray()
        ]);
      const snapshot = {
        tasks,
        outbox,
        meta,
        conflicts,
        calendarEventRanges,
        attachmentThumbnails
      };
      if (hasReplicaNamespaceData(snapshot)) {
        await Promise.all([
          tables.meta.delete(TRANSITIONAL_ACTIVE_REPLICA_META_KEY),
          tables.meta.put({
            ...sessionActivationMeta(crypto.randomUUID(), "cancelled"),
            ownerId: TRANSITIONAL_SESSION_ACTIVATION_META_KEY
          })
        ]);
      }
      return snapshot;
    }
  );
}

function broadcastTransitionalReplicaQuarantine(databaseName: string): void {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
  const channel = new BroadcastChannel(transitionalSessionChannelName(databaseName));
  channel.postMessage({
    kind: "active-session",
    ownerId: null,
    sessionBinding: null
  } satisfies ReplicaSessionBroadcastMessage);
  channel.close();
}

async function requestReplicaDatabaseDeletion(database: ReplicaDatabase): Promise<boolean> {
  database.close();
  return await new Promise((resolve) => {
    const timeoutId = setTimeout(() => resolve(false), 500);
    void database.delete().then(
      () => {
        clearTimeout(timeoutId);
        resolve(true);
      },
      () => {
        clearTimeout(timeoutId);
        resolve(false);
      }
    );
  });
}

async function performPlannerReplicaNamespaceMigration(
  options: PlannerReplicaBootstrapOptions = {}
): Promise<boolean> {
  const source = new ReplicaDatabase(
    TRANSITIONAL_REPLICA_DATABASE_NAME,
    options.indexedDB,
    options.IDBKeyRange
  );
  const destination = new ReplicaDatabase(
    DEFAULT_REPLICA_DATABASE_NAME,
    options.indexedDB,
    options.IDBKeyRange
  );
  let copied = false;

  try {
    await source.open();
    const snapshot = await replicaNamespaceSnapshot(source);
    if (!hasReplicaNamespaceData(snapshot)) {
      await requestReplicaDatabaseDeletion(source);
      return false;
    }
    broadcastTransitionalReplicaQuarantine(TRANSITIONAL_REPLICA_DATABASE_NAME);

    await destination.open();
    const destinationCounts = await Promise.all([
      destination.tasks.count(),
      destination.outbox.count(),
      destination.meta.count(),
      destination.conflicts.count(),
      destination.calendarEventRanges.count(),
      destination.attachmentThumbnails.count()
    ]);
    const destinationHasData = destinationCounts.some((count) => count > 0);
    const completedMigration = await destination.meta.get(NAMESPACE_MIGRATION_META_KEY);
    if (destinationHasData && !completedMigration?.namespaceMigrationCompleted) {
      throw new Error("The Uredan planner replica already contains unverified data.");
    }

    if (!destinationHasData) {
      const migratedMeta = snapshot.meta.map(migratedMetaRecord);
      await destination.transaction(
        "rw",
        [
          destination.tasks,
          destination.outbox,
          destination.meta,
          destination.conflicts,
          destination.calendarEventRanges,
          destination.attachmentThumbnails
        ],
        async (transaction) => {
          const tables = transactionTables(transaction);
          if (snapshot.tasks.length) await tables.tasks.bulkPut(snapshot.tasks);
          if (snapshot.outbox.length) await tables.outbox.bulkPut(snapshot.outbox);
          if (migratedMeta.length) await tables.meta.bulkPut(migratedMeta);
          if (snapshot.conflicts.length) await tables.conflicts.bulkPut(snapshot.conflicts);
          if (snapshot.attachmentThumbnails.length) {
            await tables.attachmentThumbnails.bulkPut(snapshot.attachmentThumbnails);
          }
          // Calendar projections are provider-derived and never cross a product namespace.
          // Re-fetching is safer than copying data without a verified projection epoch.
          await tables.meta.put(namespaceMigrationMeta());
        }
      );
      copied = true;

      const verifiedCounts = await Promise.all([
        destination.tasks.count(),
        destination.outbox.count(),
        destination.meta.count(),
        destination.conflicts.count(),
        destination.calendarEventRanges.count(),
        destination.attachmentThumbnails.count()
      ]);
      const expectedCounts = [
        snapshot.tasks.length,
        snapshot.outbox.length,
        migratedMeta.length + 1,
        snapshot.conflicts.length,
        0,
        snapshot.attachmentThumbnails.length
      ];
      if (verifiedCounts.some((count, index) => count !== expectedCounts[index])) {
        throw new Error("The Uredan planner replica copy could not be verified.");
      }
    }
  } catch (error) {
    destination.close();
    source.close();
    if (copied) await destination.delete().catch(() => undefined);
    throw error;
  }

  destination.close();
  await requestReplicaDatabaseDeletion(source);
  return copied;
}

export async function migratePlannerReplicaNamespace(
  options: PlannerReplicaBootstrapOptions = {}
): Promise<boolean> {
  if (options.databaseName) return false;
  const lockManager =
    typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
  if (!lockManager) return performPlannerReplicaNamespaceMigration(options);
  return await lockManager.request(
    NAMESPACE_MIGRATION_LOCK_NAME,
    async () => await performPlannerReplicaNamespaceMigration(options)
  );
}
