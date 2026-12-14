import {
  isSyncEntityMutation,
  type SyncEntityKind,
  type SyncEntityMutation,
  type SyncEntityPayloads
} from "../planner-sync-protocol";
import { advertisedEntityKinds, readEntities, readEntity, writeSettledEntity } from "./entities";
import { LABEL_MUTATION_FOLDS, LABEL_SIBLING_FOLDS } from "./label-folds";
import { LIST_MUTATION_FOLDS } from "./list-folds";
import { SAVED_VIEW_MUTATION_FOLDS } from "./saved-view-folds";
import type {
  ReplicaEntityRecord,
  ReplicaMetaRecord,
  ReplicaOutboxRecord,
  ReplicaTransactionTables
} from "./storage";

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
 * theirs with the kind's schema and handler.
 */
export const ENTITY_MUTATION_FOLDS: EntityMutationFolds = {
  // Track B steps B1 to B3 (ADR 0055).
  list: LIST_MUTATION_FOLDS,
  label: LABEL_MUTATION_FOLDS,
  "saved-view": SAVED_VIEW_MUTATION_FOLDS
};

/**
 * How one queued mutation kind changes the other entities of its kind, as the server changes them
 * in the same revision: a label move that renumbers its scope. It reads every entity of the kind
 * as they are before the mutation, and returns only those it changes, including the addressed
 * entity when it sets that one too; its result replaces the addressed entity's own fold.
 */
export type EntitySiblingFold<Kind extends SyncEntityKind> = (
  entities: readonly EntityWithId<Kind>[],
  mutation: SyncEntityMutation,
  at: string
) => readonly EntityWithId<Kind>[];

/** An entity with the ID it is stored under. */
export type EntityWithId<Kind extends SyncEntityKind> = {
  id: string;
  entity: SyncEntityPayloads[Kind];
};

export type EntitySiblingFolds = {
  readonly [Kind in SyncEntityKind]?: Readonly<Record<string, EntitySiblingFold<Kind>>>;
};

/** Per entity kind, the mutation kinds that also change other entities of the kind. */
export const ENTITY_SIBLING_FOLDS: EntitySiblingFolds = {
  // Track B step B2 (ADR 0055): a label move into a scope with unkeyed labels keys them all.
  label: LABEL_SIBLING_FOLDS
};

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
  folds: EntityMutationFolds = ENTITY_MUTATION_FOLDS,
  siblingFolds: EntitySiblingFolds = ENTITY_SIBLING_FOLDS
): ProjectedEntityRecord<Kind>[] {
  const byId = new Map<string, ProjectedEntityRecord<Kind>>(
    stored.map(({ id, entity, revision }) => [id, { id, entity, revision, pending: false }])
  );
  const kindFolds = (folds[kind] ?? {}) as Readonly<Record<string, EntityMutationFold<Kind>>>;
  const kindSiblingFolds = (siblingFolds[kind] ?? {}) as Readonly<
    Record<string, EntitySiblingFold<Kind>>
  >;
  const queued = [...outbox].sort((left, right) =>
    left.sequenceKey.localeCompare(right.sequenceKey)
  );
  for (const record of queued) {
    const mutation = record.mutation;
    if (!isSyncEntityMutation(mutation) || mutation.entityKind !== kind) continue;
    const fold = kindFolds[mutation.kind];
    if (!fold) continue;
    const current = byId.get(mutation.entityId) ?? null;
    const siblings =
      kindSiblingFolds[mutation.kind]?.([...byId.values()], mutation, record.createdAt) ?? [];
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
    // A sibling keeps its own pending state: only the change it waits for is this device's.
    for (const { id, entity } of siblings) {
      const sibling = byId.get(id);
      if (sibling) byId.set(id, { ...sibling, entity });
    }
  }
  return [...byId.values()];
}

/**
 * Folds an applied (or duplicate) queued entity mutation into its stored row in the transaction
 * that deletes its outbox record, so the entity keeps its queued state until the server's change
 * arrives instead of disappearing between the result and a later page.
 *
 * As with task rows, the folded row is server state at the result's revision: the server's change
 * at that revision or later replaces it, while an older change or a snapshot taken before the
 * mutation cannot bring back the earlier state or drop a new entity. Nothing is folded when the
 * replica already pulled through that revision (`pulledThrough`, the request's cursor): the stored
 * row is then the server's, and a duplicate result must not bring back an entity a later change
 * removed. A stored row already at that revision or newer is the canonical version and stays,
 * unless this commit folded it, since one revision can apply several of this device's mutations.
 * A result without a revision keeps the stored revision and marks the row provisional, so any
 * change replaces it. A kind without a fold (a newer build's) was never overlaid and is left to
 * the server's change. Returns whether a row was written.
 */
export async function foldSettledEntityMutation(
  tables: ReplicaTransactionTables,
  ownerId: string,
  record: ReplicaOutboxRecord,
  revision: string | null,
  pulledThrough: string | null,
  foldedInCommit: Set<string>,
  folds: EntityMutationFolds = ENTITY_MUTATION_FOLDS,
  siblingFolds: EntitySiblingFolds = ENTITY_SIBLING_FOLDS
): Promise<boolean> {
  const mutation = record.mutation;
  if (!isSyncEntityMutation(mutation)) return false;
  if (revision !== null && pulledThrough !== null && BigInt(revision) <= BigInt(pulledThrough)) {
    return false;
  }
  const kind = mutation.entityKind;
  const fold = (
    folds[kind] as Readonly<Record<string, EntityMutationFold<typeof kind>>> | undefined
  )?.[mutation.kind];
  if (!fold) return false;
  const key = `${kind}:${mutation.entityId}`;
  const stored = await readEntity(tables, ownerId, kind, mutation.entityId);
  const canonical = (row: ReplicaEntityRecord | undefined, rowKey: string) =>
    row !== undefined &&
    !row.provisional &&
    !foldedInCommit.has(rowKey) &&
    revision !== null &&
    BigInt(row.revision) >= BigInt(revision);
  if (canonical(stored, key)) return false;
  const siblingFold = (
    siblingFolds[kind] as Readonly<Record<string, EntitySiblingFold<typeof kind>>> | undefined
  )?.[mutation.kind];
  // The renumbered siblings share the move's revision on the server (ADR 0055 D2), so they are
  // written as of that revision too, and the server's change at it replaces them. They are read
  // before this fold writes the addressed entity.
  const siblings =
    siblingFold?.(await readEntities(tables, ownerId, kind), mutation, record.createdAt) ?? [];
  const next = fold(stored?.entity ?? null, mutation, record.createdAt);
  if (next === null && stored === undefined) return false;
  await writeSettledEntity(
    tables,
    ownerId,
    kind,
    mutation.entityId,
    next,
    revision ?? stored?.revision ?? "0",
    revision === null
  );
  foldedInCommit.add(key);
  for (const { id, entity } of siblings) {
    const rowKey = `${kind}:${id}`;
    const row = await readEntity(tables, ownerId, kind, id);
    if (!row || canonical(row, rowKey)) continue;
    await writeSettledEntity(
      tables,
      ownerId,
      kind,
      id,
      entity,
      revision ?? row.revision,
      revision === null
    );
    foldedInCommit.add(rowKey);
  }
  return true;
}
