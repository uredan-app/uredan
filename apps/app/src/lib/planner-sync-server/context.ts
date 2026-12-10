import type { Task, TaskChange, TaskRepositoryDatabase, TaskView } from "@uredan/db";

import type {
  SyncEntityMutation,
  SyncMutation,
  SyncMutationResult,
  SyncTask
} from "../planner-sync-protocol";
import type { CanonicalAdvancedSyncApplication, CanonicalSyncApplication } from "./canonical";
import type { PersistedMutationResult } from "./results";

/**
 * What a mutation handler receives: the owner-locked transaction that already
 * checked the receipt, the replay horizon, and the entitlement, plus the
 * canonical applications and lookups bound to the addressed task. A handler
 * settles its mutation through `storeResult`, which writes the receipt.
 */
export interface TaskMutationContext {
  transaction: TaskRepositoryDatabase;
  ownerId: string;
  canonical: CanonicalSyncApplication;
  advanced: CanonicalAdvancedSyncApplication;
  /** The addressed task if it is active (not in Trash). */
  loadTask(lock?: boolean): Promise<Task | null>;
  /** The latest change recorded for the addressed task. */
  latestTaskChange(): Promise<TaskChange | null>;
  currentTaskView(includeTrash?: boolean): Promise<TaskView | null>;
  /** The addressed task as the sync protocol serializes it, with metadata. */
  currentSyncTask(): Promise<SyncTask | null>;
  /**
   * Maps a canonical capability error to a settled result, or null when the
   * error is not a known outcome and must propagate. A conflict carries
   * `currentSyncTask()`.
   */
  canonicalConflict(error: unknown, fields: string[]): Promise<SyncMutationResult | null>;
  storeResult(result: PersistedMutationResult): Promise<SyncMutationResult>;
}

/**
 * The receipt kind stored for a mutation. The CHECK on
 * `sync_mutation_receipts.mutation_kind` lists only the original five kinds,
 * so every later kind records `patch` and keeps its real kind in
 * `protocol_mutation_kind`; a rollback build still accepts the receipt.
 */
export type LegacyReceiptMutationKind = "create" | "delete" | "patch" | "place" | "set-completion";

export type SyncMutationOf<Kind extends SyncMutation["kind"]> = Extract<
  SyncMutation,
  { kind: Kind }
>;

/** One mutation kind's server behaviour. */
export type SyncMutationHandler<Kind extends SyncMutation["kind"]> = {
  legacyReceiptKind: LegacyReceiptMutationKind;
} & (
  | {
      /** The mutation creates its task; the handler checks that it does not exist. */
      target: "new-task";
      apply(
        context: TaskMutationContext,
        mutation: SyncMutationOf<Kind>
      ): Promise<SyncMutationResult>;
    }
  | {
      /**
       * The mutation edits an active task. The registry first rejects a
       * missing base revision, settles a task that is no longer active as
       * `deleted` or `not-found`, and rejects a base above the task revision.
       */
      target: "active-task";
      apply(
        context: TaskMutationContext,
        mutation: SyncMutationOf<Kind>,
        current: Task
      ): Promise<SyncMutationResult>;
      /** Settles a mutation whose task is no longer active, or null for the default answer. */
      whenMissing?(
        context: TaskMutationContext,
        mutation: SyncMutationOf<Kind>,
        latestChange: TaskChange | null
      ): Promise<SyncMutationResult | null>;
    }
);

export type SyncMutationHandlers<Kind extends SyncMutation["kind"]> = {
  [K in Kind]: SyncMutationHandler<K>;
};

/** The latest change recorded for one entity (ADR 0055), as the entity log stores it. */
export type EntityChangeHead = { revision: bigint; changeKind: "upsert" | "delete" };

/**
 * What an entity-addressed handler receives (ADR 0055): the same owner-locked transaction,
 * replay checks, and canonical applications as a task handler, bound to the addressed entity
 * instead of a task. A handler settles its mutation through `storeResult`.
 */
export interface EntityMutationContext {
  transaction: TaskRepositoryDatabase;
  ownerId: string;
  canonical: CanonicalSyncApplication;
  advanced: CanonicalAdvancedSyncApplication;
  /**
   * The latest change recorded for the addressed entity, or null when it never changed since
   * the entity log began (an older entity, or one that does not exist).
   */
  latestEntityChange(): Promise<EntityChangeHead | null>;
  storeResult(result: PersistedMutationResult): Promise<SyncMutationResult>;
}

/**
 * One entity mutation kind's server behaviour. Entity receipts always record `patch` as their
 * legacy kind, because the receipt CHECK lists only the original five task kinds.
 */
export type SyncEntityMutationHandler = {
  target: "entity";
  /**
   * True for a kind that creates its entity, such as `list-create`: it has no base revision,
   * and the registry only refuses an ID whose entity was removed. Every other kind first passes
   * the shared checks: a base revision is required, a removed entity is a `deleted` conflict,
   * and a base above the entity's latest change is invalid.
   */
  creates: boolean;
  apply(context: EntityMutationContext, mutation: SyncEntityMutation): Promise<SyncMutationResult>;
};

export type SyncEntityMutationHandlers = Readonly<Record<string, SyncEntityMutationHandler>>;
