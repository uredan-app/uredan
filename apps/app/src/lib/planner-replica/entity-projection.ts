import {
  isSyncEntityMutation,
  type SyncEntityKind,
  type SyncEntityMutation,
  type SyncEntityPayloads
} from "../planner-sync-protocol";
import { advertisedEntityKinds } from "./entities";
import type { ReplicaEntityRecord, ReplicaMetaRecord, ReplicaOutboxRecord } from "./storage";

/**
 * ADR 0055, "Replica storage and offline reads": surfaces read an entity kind from the replica
 * only while the server serves it. The stored rows are the server's; this device's queued changes
 * are folded over them, the same way task rows replay the outbox over `serverTask`.
 */

/** How one queued mutation kind changes a projected entity; null removes it. */
export type EntityMutationFold<Kind extends SyncEntityKind> = (
  entity: SyncEntityPayloads[Kind] | null,
  mutation: SyncEntityMutation,
  at: string
) => SyncEntityPayloads[Kind] | null;

export type EntityMutationFolds = {
  readonly [Kind in SyncEntityKind]?: Readonly<Record<string, EntityMutationFold<Kind>>>;
};

/**
 * Per entity kind, the fold of each mutation kind the replica queues for it. Tracks B to D add
 * theirs with the kind's schema and handler; it is empty until the first kind ships.
 */
export const ENTITY_MUTATION_FOLDS: EntityMutationFolds = {};

/** A projected entity: `revision` is null and `pending` true for a create not yet synced. */
export type ProjectedEntityRecord<Kind extends SyncEntityKind = SyncEntityKind> = {
  id: string;
  entity: SyncEntityPayloads[Kind];
  revision: string | null;
  pending: boolean;
};

/**
 * Whether the replica's rows of a kind are authoritative: the server advertises the kind, the
 * stores are not stale after a rollback, and the kind's first snapshot completed.
 */
export function entityKindServed(
  meta: Pick<ReplicaMetaRecord, "syncFeatures" | "entityStoresStale" | "entityFloors">,
  kind: SyncEntityKind
): boolean {
  return (
    meta.entityStoresStale !== true &&
    advertisedEntityKinds(meta).includes(kind) &&
    meta.entityFloors?.[kind] !== undefined
  );
}

/**
 * The stored rows of one kind with the queued mutations of that kind folded over them in client
 * order. A queued kind without a fold (a newer build's) leaves its entity unchanged.
 */
export function projectEntities<Kind extends SyncEntityKind>(
  kind: Kind,
  stored: readonly ReplicaEntityRecord<Kind>[],
  outbox: readonly ReplicaOutboxRecord[],
  folds: EntityMutationFolds = ENTITY_MUTATION_FOLDS
): ProjectedEntityRecord<Kind>[] {
  const byId = new Map<string, ProjectedEntityRecord<Kind>>(
    stored.map(({ id, entity, revision }) => [id, { id, entity, revision, pending: false }])
  );
  const kindFolds = (folds[kind] ?? {}) as Readonly<Record<string, EntityMutationFold<Kind>>>;
  const queued = [...outbox].sort((left, right) =>
    left.sequenceKey.localeCompare(right.sequenceKey)
  );
  for (const record of queued) {
    const mutation = record.mutation;
    if (!isSyncEntityMutation(mutation) || mutation.entityKind !== kind) continue;
    const fold = kindFolds[mutation.kind];
    if (!fold) continue;
    const current = byId.get(mutation.entityId) ?? null;
    const next = fold(current?.entity ?? null, mutation, record.createdAt);
    if (next === null) byId.delete(mutation.entityId);
    else {
      byId.set(mutation.entityId, {
        id: mutation.entityId,
        entity: next,
        revision: current?.revision ?? null,
        pending: true
      });
    }
  }
  return [...byId.values()];
}
