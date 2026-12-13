import type { PlannerTask } from "../planner";
import { PlannerQueueRecoveryError } from "../planner-queue-recovery-error";
import { positionKeyBetween, positionKeyFromLegacySortKey } from "../planner-position";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES,
  syncEntityMutationKey,
  syncMutationKindQueueable,
  type SyncEntityMutation,
  type SyncMutation,
  type SyncTask
} from "../planner-sync-protocol";

import {
  committedTaskRowsStep,
  PlannerReplicaBase,
  type ReplicaCommittedWrite
} from "./replica-base";
import {
  taskEntityKey,
  ACTIVE_REPLICA_META_KEY,
  COMPACTION_SORT_KEY_STEP,
  PlannerReplicaClosedKindError,
  PositionCompactionRequiredError,
  ReplicaAttachmentFileMissingError,
  syncLockName,
  type PlannerReplicaCompletedTimelineCorrection,
  type PlannerReplicaConflict,
  type PlannerReplicaCreateInput,
  type PlannerReplicaLabel,
  type PlannerReplicaPatch,
  type ReplicaMetaRecord,
  type ReplicaOutboxRecord,
  type ReplicaTaskRecord,
  type ReplicaTransactionTables,
  transactionTables,
  withTaskRowsStamp
} from "./storage";
import {
  applyMutationToRow,
  assertValidPlacement,
  compareTasks,
  hasPlacement,
  mutationRowIds,
  nextSequence,
  plannerTaskFromSyncTask,
  sequenceKey,
  syncTasksToPlannerTasks,
  taskKey,
  type ReplicaPlacement
} from "./task-materialization";
import { applyQueuedToRow, queuedRowIds } from "./queued-mutations";
import {
  rebuildRowsFromQueue,
  unsyncedCreatedRows,
  usesAnyRow,
  writtenRowIds
} from "./queued-row-rebuild";

/** A semantic mutation before the replica assigns its identity and client sequence. */
export type PlannerReplicaMutationInput = Omit<
  SyncMutation,
  "mutationId" | "clientId" | "clientSequence"
>;

/** An entity-addressed mutation (ADR 0055) before the replica assigns its identity. */
export type PlannerReplicaEntityMutationInput = Omit<
  SyncEntityMutation,
  "mutationId" | "clientId" | "clientSequence"
> &
  Record<string, unknown>;

/**
 * One atomic replica write (ADR 0010, Wave 2). Every command appended here commits with the
 * others in one IndexedDB transaction, together with its outbox records and the projection, or
 * none of them does. Reads see the commands appended before them.
 */
export interface PlannerReplicaWrite {
  /** The instant recorded on every mutation in this write. */
  readonly at: string;
  /** The current projected task, including changes earlier in this write. */
  get(taskId: string): Promise<SyncTask | null>;
  create(input: PlannerReplicaCreateInput): Promise<SyncTask>;
  patch(taskId: string, values: PlannerReplicaPatch): Promise<SyncTask>;
  setCompletion(taskId: string, completed: boolean): Promise<SyncTask>;
  correctCompletedTimeline(
    taskId: string,
    input: PlannerReplicaCompletedTimelineCorrection
  ): Promise<SyncTask>;
  assignList(
    taskId: string,
    listId: string | null,
    expectedListVersion?: number
  ): Promise<SyncTask>;
  setLabels(taskId: string, labels: readonly PlannerReplicaLabel[]): Promise<SyncTask>;
  /** Places a task at an index of its destination, compacting positions in this write if needed. */
  place(taskId: string, input: ReplicaPlacement & { index: number }): Promise<SyncTask>;
  delete(taskId: string): Promise<void>;
  /**
   * Appends one semantic mutation. A kind registered in `MULTI_ROW_MUTATION_EFFECTS` writes every
   * row it names; any other kind writes its own `taskId`.
   */
  append(mutation: PlannerReplicaMutationInput): Promise<SyncMutation>;
  /**
   * Queues one entity-addressed mutation (ADR 0055), such as a List rename, in this write's
   * client sequence. It writes no task row: the entity view overlays it on the stored entity
   * until the server's change arrives. Only a live replica queues one; mock replicas keep the
   * online catalog path, because no entity kind is ever advertised to them.
   */
  appendEntity(mutation: PlannerReplicaEntityMutationInput): Promise<SyncEntityMutation>;
}

class ReplicaWriteTransaction implements PlannerReplicaWrite {
  readonly rows = new Map<string, ReplicaTaskRecord>();
  readonly written = new Set<string>();
  readonly outbox: ReplicaOutboxRecord[] = [];
  sequence: string;

  /** Every owner row, read once when the in-memory projection may be behind IndexedDB. */
  allRows: ReplicaTaskRecord[] | null = null;
  /** The metadata record the transaction wrote, once it committed rows. */
  nextMeta: ReplicaMetaRecord | null = null;

  constructor(
    private readonly operations: PlannerReplicaTaskOperations,
    private readonly tables: ReplicaTransactionTables,
    readonly meta: ReplicaMetaRecord,
    readonly at: string,
    /** Whether the projection matches IndexedDB, so group members can come from memory. */
    private readonly projectionCurrent: boolean
  ) {
    this.sequence = meta.clientSequence;
  }

  private get ownerId() {
    return this.operations.ownerIdForWrite;
  }

  private async record(taskId: string): Promise<ReplicaTaskRecord> {
    const cached = this.rows.get(taskId);
    if (cached) return cached;
    const stored = await this.tables.tasks.get(taskKey(this.ownerId, taskId));
    const record: ReplicaTaskRecord = stored ?? {
      ownerId: this.ownerId,
      id: taskId,
      serverTask: null,
      task: null
    };
    this.rows.set(taskId, record);
    return record;
  }

  async get(taskId: string): Promise<SyncTask | null> {
    return (await this.record(taskId)).task;
  }

  private async require(taskId: string): Promise<SyncTask> {
    const current = await this.get(taskId);
    if (!current) throw new Error("Task not found.");
    return current;
  }

  /**
   * A destination group in display order. While the in-memory projection matches IndexedDB, its
   * members come from the projection and each is reread by key, so a command never scans every
   * task (LF-29). When another tab or build may have written rows this tab has not applied yet,
   * every owner row is read once in this transaction, as before LF-29, so a concurrent create in
   * the same group is never missed.
   */
  async group(placement: ReplicaPlacement, excludeId?: string): Promise<SyncTask[]> {
    const ids = new Set<string>();
    if (this.projectionCurrent) {
      for (const id of this.operations.groupTaskIds(placement)) ids.add(id);
    } else {
      this.allRows ??= await this.tables.tasks.where("ownerId").equals(this.ownerId).toArray();
      for (const record of this.allRows) {
        if (!this.rows.has(record.id)) this.rows.set(record.id, record);
        if (record.task && hasPlacement(record.task, placement)) ids.add(record.id);
      }
    }
    for (const [id, record] of this.rows) {
      if (record.task && hasPlacement(record.task, placement)) ids.add(id);
    }
    if (excludeId) ids.delete(excludeId);
    const missing = [...ids].filter((id) => !this.rows.has(id));
    if (missing.length > 0) {
      const stored = await this.tables.tasks.bulkGet(
        missing.map((id) => taskKey(this.ownerId, id))
      );
      for (const [index, id] of missing.entries()) {
        const record = stored[index];
        if (record) this.rows.set(id, record);
      }
    }
    return [...ids]
      .flatMap((id) => {
        const task = this.rows.get(id)?.task;
        return task && hasPlacement(task, placement) ? [task] : [];
      })
      .sort(compareTasks);
  }

  async append(partial: PlannerReplicaMutationInput): Promise<SyncMutation> {
    // The outbox never takes a kind the server's advertisement, as this transaction reads it,
    // leaves closed, whatever path the command took (ADR 0055, "Feature advertisement").
    if (
      !this.operations.writesServerState &&
      !syncMutationKindQueueable(partial.kind, this.meta.syncFeatures, SYNC_MUTATION_GATES)
    ) {
      throw new PlannerReplicaClosedKindError(partial.kind);
    }
    this.sequence = nextSequence(this.sequence);
    const mutation = {
      ...partial,
      mutationId: this.operations.newMutationId(),
      clientId: this.meta.clientId,
      clientSequence: this.sequence
    } as SyncMutation;
    for (const rowId of mutationRowIds(mutation)) {
      const record = await this.record(rowId);
      record.task = applyMutationToRow(record.task, mutation, this.at, rowId);
      if (this.operations.writesServerState) record.serverTask = record.task;
      this.written.add(rowId);
    }
    if (!this.operations.writesServerState) {
      this.outbox.push({
        ownerId: this.ownerId,
        mutationId: mutation.mutationId,
        taskId: mutation.taskId,
        entityKey: taskEntityKey(mutation.taskId),
        sequenceKey: sequenceKey(mutation.clientSequence),
        mutation,
        createdAt: this.at,
        attempts: 0
      });
    }
    return mutation;
  }

  async appendEntity(partial: PlannerReplicaEntityMutationInput): Promise<SyncEntityMutation> {
    if (this.operations.writesServerState) {
      throw new Error("Entity changes are queued only by a replica that syncs with the server.");
    }
    // The same guard as `append`: under the advertisement this transaction read, a command that
    // skipped routing cannot queue a kind the server would leave unsettled (ADR 0055, "Feature
    // advertisement"). An entity kind is never always open, so it needs both switches advertised.
    if (!syncMutationKindQueueable(partial.kind, this.meta.syncFeatures, SYNC_MUTATION_GATES)) {
      throw new PlannerReplicaClosedKindError(partial.kind);
    }
    const sequence = nextSequence(this.sequence);
    // Stored in the registered schema's parsed form and uploaded exactly as stored, so a retry
    // from any later build sends the same bytes and matches its receipt.
    const mutation = this.operations.parseEntityMutation({
      ...partial,
      mutationId: this.operations.newMutationId(),
      clientId: this.meta.clientId,
      clientSequence: sequence
    });
    this.sequence = sequence;
    this.outbox.push({
      ownerId: this.ownerId,
      mutationId: mutation.mutationId,
      // The outbox's `[ownerId+taskId]` index addresses the record; for an entity it holds the
      // entity ID, as the server's receipt does.
      taskId: mutation.entityId,
      entityKey: syncEntityMutationKey(mutation),
      sequenceKey: sequenceKey(mutation.clientSequence),
      mutation,
      createdAt: this.at,
      attempts: 0
    });
    return mutation;
  }

  async create(input: PlannerReplicaCreateInput): Promise<SyncTask> {
    assertValidPlacement(input);
    if (input.plannedStartMinutes != null && input.plannedDate === null) {
      throw new Error("A timeline start requires a planned day.");
    }
    const taskId = input.id ?? this.operations.newTaskId();
    const destination = await this.group(input);
    const positionKey = positionKeyBetween(null, destination[0]?.positionKey ?? null);
    if (!positionKey) throw new Error("The destination needs position compaction.");
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: null,
      kind: "create",
      task: {
        id: taskId,
        title: input.title.trim(),
        notes: input.notes ?? null,
        plannedMinutes: input.plannedMinutes ?? null,
        plannedStartMinutes: null,
        priority: input.priority ?? "none",
        plannedDate: input.plannedDate,
        backlogWeekStart: input.backlogWeekStart,
        dueDate: input.dueDate ?? null,
        dueTime: input.dueTime ?? null,
        positionKey
      }
    } as PlannerReplicaMutationInput);
    if (input.plannedStartMinutes != null) {
      await this.append({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        taskId,
        baseRevision: "0",
        kind: "patch",
        values: { plannedStartMinutes: input.plannedStartMinutes },
        expected: { plannedStartMinutes: null }
      } as PlannerReplicaMutationInput);
    }
    return await this.require(taskId);
  }

  async patch(taskId: string, values: PlannerReplicaPatch): Promise<SyncTask> {
    const current = await this.require(taskId);
    const expected = Object.fromEntries(
      Object.keys(values).map((field) => [field, current[field as keyof PlannerReplicaPatch]])
    );
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: current.revision,
      kind: "patch",
      values,
      expected
    } as PlannerReplicaMutationInput);
    return await this.require(taskId);
  }

  async setCompletion(taskId: string, completed: boolean): Promise<SyncTask> {
    const current = await this.require(taskId);
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: current.revision,
      kind: "set-completion",
      completed
    } as PlannerReplicaMutationInput);
    return await this.require(taskId);
  }

  async correctCompletedTimeline(
    taskId: string,
    input: PlannerReplicaCompletedTimelineCorrection
  ): Promise<SyncTask> {
    const current = await this.get(taskId);
    if (!current?.completedAt || !current.plannedDate) {
      throw new Error("A completed task on a planned day is required.");
    }
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: current.revision,
      kind: "correct-completed-timeline",
      ...input,
      previousPlannedStartMinutes: current.plannedStartMinutes ?? null,
      previousPlannedMinutes: current.plannedMinutes,
      previousCompletedAt: current.completedAt
    } as PlannerReplicaMutationInput);
    return await this.require(taskId);
  }

  async assignList(
    taskId: string,
    listId: string | null,
    expectedListVersion?: number
  ): Promise<SyncTask> {
    const current = await this.require(taskId);
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: current.revision,
      kind: "assign-list",
      listId,
      previousListId: current.listId,
      ...(listId === null ? {} : { expectedListVersion })
    } as PlannerReplicaMutationInput);
    return await this.require(taskId);
  }

  async setLabels(taskId: string, labels: readonly PlannerReplicaLabel[]): Promise<SyncTask> {
    const current = await this.require(taskId);
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: current.revision,
      kind: "set-labels",
      labels: labels.map(({ id, name }) => ({ id, name })),
      previousLabelIds: current.labels.map(({ id }) => id)
    } as PlannerReplicaMutationInput);
    return await this.require(taskId);
  }

  async place(taskId: string, input: ReplicaPlacement & { index: number }): Promise<SyncTask> {
    assertValidPlacement(input);
    const current = await this.require(taskId);
    const destination = await this.group(input, taskId);
    const index = Math.max(0, Math.min(input.index, destination.length));
    const previous = destination[index - 1] ?? null;
    const next = destination[index] ?? null;
    const positionKey = positionKeyBetween(
      previous?.positionKey ?? null,
      next?.positionKey ?? null
    );
    if (!positionKey) return this.compactAndPlace(current, destination, index, input);
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: current.revision,
      kind: "place",
      plannedDate: input.plannedDate,
      backlogWeekStart: input.backlogWeekStart,
      positionKey,
      previousPlannedDate: current.plannedDate,
      previousBacklogWeekStart: current.backlogWeekStart,
      previousPositionKey: current.positionKey,
      beforeId: next?.id ?? null,
      afterId: previous?.id ?? null
    } as PlannerReplicaMutationInput);
    return await this.require(taskId);
  }

  /** Renumbers the destination evenly, in this same write, when no key fits between neighbours. */
  private async compactAndPlace(
    current: SyncTask,
    destination: SyncTask[],
    index: number,
    input: ReplicaPlacement
  ): Promise<SyncTask> {
    const ordered = [...destination];
    ordered.splice(index, 0, current);
    for (const [taskIndex, task] of ordered.entries()) {
      const positionKey = positionKeyFromLegacySortKey((taskIndex + 1) * COMPACTION_SORT_KEY_STEP);
      if (hasPlacement(task, input) && task.positionKey === positionKey) continue;
      const latest = (await this.get(task.id)) ?? task;
      await this.append({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        taskId: task.id,
        baseRevision: latest.revision,
        kind: "place",
        plannedDate: input.plannedDate,
        backlogWeekStart: input.backlogWeekStart,
        positionKey,
        previousPlannedDate: latest.plannedDate,
        previousBacklogWeekStart: latest.backlogWeekStart,
        previousPositionKey: latest.positionKey,
        beforeId: ordered[taskIndex + 1]?.id ?? null,
        afterId: ordered[taskIndex - 1]?.id ?? null
      } as PlannerReplicaMutationInput);
    }
    const placed = await this.get(current.id);
    if (!placed) throw new Error("The compacted task could not be placed.");
    return placed;
  }

  async delete(taskId: string): Promise<void> {
    const current = await this.require(taskId);
    await this.append({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId,
      baseRevision: current.revision,
      kind: "delete"
    } as PlannerReplicaMutationInput);
  }
}

/** The projected task of every row a write changed, by task ID (`null` when deleted). */
export type PlannerReplicaWriteResult<T> = {
  result: T;
  tasks: ReadonlyMap<string, PlannerTask | null>;
};

export abstract class PlannerReplicaTaskOperations extends PlannerReplicaBase {
  /** @internal Owner of the rows a write transaction reads. */
  get ownerIdForWrite(): string {
    return this.options.ownerId;
  }

  /** @internal Mock replicas have no server: local writes are the server state. */
  get writesServerState(): boolean {
    return this.options.mode === "mock";
  }

  /**
   * Parses an entity mutation with its registered schema before it is queued. Only a replica
   * given `parseEntityMutation` (every page replica) can queue one; the Background Sync drain's
   * replica is not, so the worker leaves the schemas out.
   */
  abstract parseEntityMutation(input: unknown): SyncEntityMutation;

  /** @internal */
  newMutationId(): string {
    return this.randomUUID();
  }

  /** @internal */
  newTaskId(): string {
    return this.randomUUID();
  }

  /** @internal Members of a placement group according to the in-memory projection. */
  groupTaskIds(placement: ReplicaPlacement): string[] {
    return this.projection.syncGroup(placement).map(({ id }) => id);
  }

  /**
   * Commits several commands as one atomic write: the projection, every outbox record, and the
   * client sequence commit together, or a storage failure commits none of them. One snapshot is
   * published and peers reread only the rows it changed.
   *
   * A domain error thrown by the callback (for example "Task not found.") aborts the whole write.
   * The callback must not call other replica methods: writes run one at a time, so awaiting
   * another write inside it would never finish.
   */
  async write<T>(
    command: (write: PlannerReplicaWrite) => Promise<T> | T
  ): Promise<PlannerReplicaWriteResult<T>> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) throw new Error("Planner replica has not been initialized.");
    if (!this.projection.loaded) await this.reloadAll();
    const ownerId = this.options.ownerId;
    const { result, written } = await this.enqueueProjection(async () => {
      let committed: ReplicaWriteTransaction | null = null;
      let value!: T;
      try {
        await this.db.transaction(
          "rw",
          [this.db.tasks, this.db.outbox, this.db.meta, this.db.attachmentBlobs],
          async (transaction) => {
            const tables = transactionTables(transaction);
            const meta = await tables.meta.get(ownerId);
            if (!meta) throw new Error("Planner replica has not been initialized.");
            this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
            this.assertWritable(meta);
            const write = new ReplicaWriteTransaction(
              this,
              tables,
              meta,
              this.now(),
              this.projectionMatches(meta)
            );
            value = await command(write);
            committed = write;
            // A write that queued only entity mutations changes no task row but still commits.
            if (write.written.size === 0 && write.outbox.length === 0) return;
            const records = [...write.written].map((id) => write.rows.get(id)!);
            const kept = records.filter((record) => record.task || record.serverTask);
            const removed = records.filter((record) => !record.task && !record.serverTask);
            if (kept.length > 0) await tables.tasks.bulkPut(kept);
            if (removed.length > 0) {
              await tables.tasks.bulkDelete(removed.map(({ id }) => taskKey(ownerId, id)));
            }
            for (const record of write.outbox) {
              await tables.outbox.put(record);
              // ADR 0056, "Two-step write": a queued add needs its file on this device, binds it
              // to its task (capture saves files before the task exists), and uploads it again,
              // as Retry does.
              if (record.mutation.kind !== "add-attachment") continue;
              const file = await tables.attachmentBlobs.get([
                ownerId,
                record.mutation.attachmentId
              ]);
              if (!file) throw new ReplicaAttachmentFileMissingError();
              const { pathname: _pathname, needsAttention: _needsAttention, ...kept } = file;
              await tables.attachmentBlobs.put({ ...kept, taskId: record.taskId, state: "stored" });
            }
            write.nextMeta = withTaskRowsStamp({
              ...meta,
              clientSequence: write.sequence,
              lastError: null
            });
            await tables.meta.put(write.nextMeta);
          }
        );
      } catch (error) {
        throw this.recordStorageWriteFailure(error);
      }
      this.recordStorageWriteSuccess();
      const write = committed as ReplicaWriteTransaction | null;
      if (!write || (write.written.size === 0 && write.outbox.length === 0)) {
        return { result: value, written: null };
      }
      const rows = new Map<string, ReplicaTaskRecord | null>();
      for (const id of write.written) {
        const record = write.rows.get(id)!;
        rows.set(id, record.task || record.serverTask ? record : null);
      }
      const applied: ReplicaCommittedWrite = {
        rows,
        outboxPut: write.outbox,
        meta: write.nextMeta!,
        metaBefore: write.meta,
        // Rows read in full resynchronize the projection with what this write committed.
        ...(write.allRows
          ? {
              allRows: [
                ...write.allRows.filter((record) => !write.written.has(record.id)),
                ...[...rows.values()].filter((record): record is ReplicaTaskRecord => !!record)
              ]
            }
          : {})
      };
      this.applyCommittedWriteNow(applied);
      return { result: value, written: { write, step: committedTaskRowsStep(applied) } };
    });
    const tasks = new Map<string, PlannerTask | null>();
    if (!written) return { result, tasks };
    this.announceLocalChange(written.write.written, written.step);
    for (const id of written.write.written) {
      const projected = written.write.rows.get(id)?.task ?? null;
      tasks.set(id, projected ? (this.projection.task(id) ?? toPlannerTask(projected)) : null);
    }
    return { result, tasks };
  }

  private async writeTask(
    taskId: string | null,
    command: (write: PlannerReplicaWrite) => Promise<SyncTask>
  ): Promise<PlannerTask> {
    const { result, tasks } = await this.write(command);
    return tasks.get(taskId ?? result.id) ?? toPlannerTask(result);
  }

  async create(input: PlannerReplicaCreateInput): Promise<PlannerTask> {
    return this.writeTask(null, (write) => write.create(input));
  }

  async patch(taskId: string, values: PlannerReplicaPatch): Promise<PlannerTask> {
    return this.writeTask(taskId, (write) => write.patch(taskId, values));
  }

  async setCompletion(taskId: string, completed: boolean): Promise<PlannerTask> {
    return this.writeTask(taskId, (write) => write.setCompletion(taskId, completed));
  }

  async correctCompletedTimeline(
    taskId: string,
    input: PlannerReplicaCompletedTimelineCorrection
  ): Promise<PlannerTask> {
    return this.writeTask(taskId, (write) => write.correctCompletedTimeline(taskId, input));
  }

  async assignList(
    taskId: string,
    listId: string | null,
    expectedListVersion?: number
  ): Promise<PlannerTask> {
    return this.writeTask(taskId, (write) => write.assignList(taskId, listId, expectedListVersion));
  }

  async setLabels(taskId: string, labels: readonly PlannerReplicaLabel[]): Promise<PlannerTask> {
    return this.writeTask(taskId, (write) => write.setLabels(taskId, labels));
  }

  async place(taskId: string, input: ReplicaPlacement & { index: number }): Promise<PlannerTask> {
    try {
      return await this.writeTask(taskId, (write) => write.place(taskId, input));
    } catch (error) {
      if (error instanceof PositionCompactionRequiredError) {
        throw new Error("The compacted task could not be placed.");
      }
      throw error;
    }
  }

  async delete(taskId: string): Promise<void> {
    await this.write((write) => write.delete(taskId));
  }

  async discardPendingCreate(taskId: string): Promise<PlannerReplicaCreateInput | null> {
    let step: ReturnType<typeof committedTaskRowsStep>;
    let changedIds = [taskId];
    const discard = () =>
      this.enqueueProjection(async () => {
        const ownerId = this.options.ownerId;
        let discarded: PlannerReplicaCreateInput | null = null;
        let removedMutationIds: string[] = [];
        let rows = new Map<string, ReplicaTaskRecord | null>();
        let conflicts: PlannerReplicaConflict[] | undefined;
        let meta: ReplicaMetaRecord | null = null;
        let nextMeta: ReplicaMetaRecord | null = null;
        try {
          await this.db.transaction(
            "rw",
            [
              this.db.tasks,
              this.db.outbox,
              this.db.conflicts,
              this.db.meta,
              this.db.attachmentBlobs
            ],
            async (transaction) => {
              const tables = transactionTables(transaction);
              const stored = await tables.meta.get(ownerId);
              if (!stored) throw new Error("Planner replica has not been initialized.");
              this.assertActiveSession(stored, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
              meta = stored;
              const record = await tables.tasks.get(taskKey(ownerId, taskId));
              if (!record || record.serverTask !== null || !record.task) return;
              const mutations = await tables.outbox
                .where("[ownerId+taskId]")
                .equals([ownerId, taskId])
                .toArray();
              if (!mutations.some(({ mutation }) => mutation.kind === "create")) return;
              // The capture's records may write other rows (ADR 0034): a split's copy or new
              // checklist children exist only through them and go with the capture, and any
              // other row they wrote is rebuilt from the rest of the queue. A change still queued
              // for a removed row could never apply, so the capture stays until it syncs.
              const removedIds = new Set(mutations.map(({ mutationId }) => mutationId));
              const remaining = (
                await tables.outbox.where("ownerId").equals(ownerId).toArray()
              ).filter(({ mutationId }) => !removedIds.has(mutationId));
              // The capture's own set-aside changes, such as one held for a List create that was
              // discarded, go with it: Restore could never send them without the capture.
              const storedConflicts = await tables.conflicts
                .where("ownerId")
                .equals(ownerId)
                .toArray();
              const ownSetAside = storedConflicts.filter(
                (conflict) => conflict.taskId === taskId && conflict.queuedRecord
              );
              const removedRecords = [
                ...mutations,
                ...ownSetAside.flatMap(({ queuedRecord }) => (queuedRecord ? [queuedRecord] : []))
              ];
              const removedRows = await unsyncedCreatedRows(tables, ownerId, removedRecords);
              removedRows.add(taskId);
              if (remaining.some((item) => usesAnyRow(item, removedRows))) {
                throw new PlannerQueueRecoveryError(
                  "Another queued change uses this capture or a task made from it. Delete it after it syncs."
                );
              }
              // A set-aside change of another task returns to the queue through Restore, so it
              // counts too.
              const setAside = storedConflicts
                .filter((conflict) => conflict.taskId !== taskId)
                .flatMap(({ queuedRecord }) => (queuedRecord ? [queuedRecord] : []))
                .filter(({ mutationId }) => !removedIds.has(mutationId));
              if (setAside.some((item) => usesAnyRow(item, removedRows))) {
                throw new PlannerQueueRecoveryError(
                  "A change set aside in Review uses this capture or a task made from it. Restore that change, then delete this capture after it syncs."
                );
              }
              discarded = {
                id: record.task.id,
                title: record.task.title,
                notes: record.task.notes,
                plannedMinutes: record.task.plannedMinutes,
                priority: record.task.priority,
                plannedDate: record.task.plannedDate,
                backlogWeekStart: record.task.backlogWeekStart
              };
              removedMutationIds = mutations.map(({ mutationId }) => mutationId);
              await tables.outbox.where("[ownerId+taskId]").equals([ownerId, taskId]).delete();
              if (ownSetAside.length > 0) {
                await tables.conflicts.bulkDelete(
                  ownSetAside.map(({ mutationId }) => taskKey(ownerId, mutationId))
                );
                conflicts = storedConflicts.filter((conflict) => !ownSetAside.includes(conflict));
              }
              await tables.tasks.bulkDelete([...removedRows].map((id) => taskKey(ownerId, id)));
              // ADR 0056: the capture's files saved on this device go with it.
              for (const { mutation } of removedRecords) {
                if (mutation.kind === "add-attachment") {
                  await tables.attachmentBlobs.delete([ownerId, mutation.attachmentId]);
                }
              }
              const rebuiltRows = new Set(
                [...writtenRowIds(removedRecords)].filter((id) => !removedRows.has(id))
              );
              rows = new Map<string, ReplicaTaskRecord | null>([
                ...[...removedRows].map((id) => [id, null] as const),
                ...(await rebuildRowsFromQueue(tables, ownerId, rebuiltRows, remaining)).map(
                  (row) => [row.id, row] as const
                )
              ]);
              nextMeta = withTaskRowsStamp(stored);
              await tables.meta.put(nextMeta);
            }
          );
        } catch (error) {
          throw this.recordStorageWriteFailure(error);
        }
        this.recordStorageWriteSuccess();
        if (!discarded || !meta || !nextMeta) return null;
        const applied: ReplicaCommittedWrite = {
          rows,
          outboxDeleted: removedMutationIds,
          ...(conflicts ? { conflicts } : {}),
          meta: nextMeta,
          metaBefore: meta
        };
        this.applyCommittedWriteNow(applied);
        step = committedTaskRowsStep(applied);
        changedIds = [...rows.keys()];
        return discarded as PlannerReplicaCreateInput | null;
      });
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    if (!lockManager && (this.isOnline() || this.syncPromise)) {
      throw new Error("A local capture can be deleted after synchronization pauses.");
    }
    const discarded = lockManager
      ? await lockManager.request(syncLockName(this.coordinationKey), async () => await discard())
      : await discard();
    if (!discarded) return null;
    this.notifyChanged(changedIds, false, step);
    return discarded;
  }

  /**
   * ADR 0055, "Task restore", local cancel: Undo of a Move to Trash that never left this device.
   * When the task's latest queued change is a `delete` with no delivery attempt and no sync is in
   * flight in any tab, the `delete` is removed and the row is rebuilt from its server row and the
   * rest of the queue, in one transaction. Nothing is uploaded.
   *
   * Returns null when that does not hold, because the `delete` may have reached the server; the
   * caller then queues a `restore` instead.
   */
  async cancelUnsentDelete(taskId: string): Promise<PlannerTask | null> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return null;
    if (!this.projection.loaded) await this.reloadAll();
    let step: ReturnType<typeof committedTaskRowsStep> | undefined;
    const cancel = () =>
      this.enqueueProjection(async () => {
        const ownerId = this.options.ownerId;
        let applied: ReplicaCommittedWrite | null = null;
        let restored: SyncTask | null = null;
        try {
          await this.db.transaction(
            "rw",
            this.db.tasks,
            this.db.outbox,
            this.db.meta,
            async (transaction) => {
              const tables = transactionTables(transaction);
              const meta = await tables.meta.get(ownerId);
              if (!meta) throw new Error("Planner replica has not been initialized.");
              this.assertActiveSession(meta, await tables.meta.get(ACTIVE_REPLICA_META_KEY));
              const record = await tables.tasks.get(taskKey(ownerId, taskId));
              if (!record) return;
              const touching = (await tables.outbox.where("ownerId").equals(ownerId).toArray())
                .filter(({ mutation }) => queuedRowIds(mutation).includes(taskId))
                .sort((left, right) => left.sequenceKey.localeCompare(right.sequenceKey));
              const latest = touching.at(-1);
              if (
                !latest ||
                latest.taskId !== taskId ||
                latest.mutation.kind !== "delete" ||
                (latest.attempts ?? 0) > 0
              ) {
                return;
              }
              let task = record.serverTask;
              for (const pending of touching.slice(0, -1)) {
                task = applyQueuedToRow(task, pending.mutation, pending.createdAt, taskId);
              }
              if (!task) return;
              const next: ReplicaTaskRecord = { ...record, task };
              await tables.outbox.delete(taskKey(ownerId, latest.mutationId));
              await tables.tasks.put(next);
              const nextMeta = withTaskRowsStamp(meta);
              await tables.meta.put(nextMeta);
              restored = task;
              applied = {
                rows: new Map([[taskId, next]]),
                outboxDeleted: [latest.mutationId],
                meta: nextMeta,
                metaBefore: meta
              };
            }
          );
        } catch (error) {
          throw this.recordStorageWriteFailure(error);
        }
        this.recordStorageWriteSuccess();
        const committed = applied as ReplicaCommittedWrite | null;
        if (!committed) return null;
        this.applyCommittedWriteNow(committed);
        step = committedTaskRowsStep(committed);
        return restored as SyncTask | null;
      });
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    let restored: SyncTask | null;
    if (lockManager) {
      // Every tab syncs under this lock: when it is taken, a sync is in flight somewhere.
      restored = await lockManager.request(
        syncLockName(this.coordinationKey),
        { ifAvailable: true },
        async (lock) => (lock ? await cancel() : null)
      );
    } else {
      // Without locks, only an offline tab with no sync running can rule out an upload.
      if (this.isOnline() || this.syncActive() || this.syncPromise) return null;
      restored = await cancel();
    }
    if (!restored) return null;
    this.notifyChanged([taskId], false, step);
    return this.projection.task(taskId) ?? toPlannerTask(restored);
  }
}

function toPlannerTask(task: SyncTask): PlannerTask {
  return syncTasksToPlannerTasks([task])[0] ?? plannerTaskFromSyncTask(task, 0);
}
