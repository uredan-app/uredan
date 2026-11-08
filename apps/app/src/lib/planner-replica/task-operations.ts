import type { PlannerTask } from "../planner";
import { positionKeyBetween, positionKeyFromLegacySortKey } from "../planner-position";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type SyncMutation,
  type SyncTask
} from "../planner-sync-protocol";

import { PlannerReplicaBase } from "./replica-base";
import {
  ACTIVE_REPLICA_META_KEY,
  COMPACTION_SORT_KEY_STEP,
  PositionCompactionRequiredError,
  syncLockName,
  type PlannerReplicaCompletedTimelineCorrection,
  type PlannerReplicaCreateInput,
  type PlannerReplicaLabel,
  type PlannerReplicaPatch,
  type ReplicaMetaRecord,
  type ReplicaTaskRecord
} from "./storage";
import {
  applyMutation,
  assertValidPlacement,
  compareTasks,
  hasPlacement,
  nextSequence,
  sequenceKey,
  syncTasksToPlannerTasks,
  taskKey,
  type ReplicaPlacement
} from "./task-materialization";

export abstract class PlannerReplicaTaskOperations extends PlannerReplicaBase {
  /**
   * Commits one atomic task, outbox, and metadata transaction. A storage failure
   * such as QuotaExceededError commits nothing and is reported through the
   * unsafe-storage state; domain errors are rethrown unchanged.
   */
  private async commitWrite(scope: () => Promise<void>): Promise<void> {
    try {
      await this.db.transaction("rw", this.db.tasks, this.db.outbox, this.db.meta, scope);
    } catch (error) {
      throw this.recordStorageWriteFailure(error);
    }
    this.recordStorageWriteSuccess();
  }

  private async append(
    build: (
      meta: ReplicaMetaRecord,
      records: ReplicaTaskRecord[]
    ) => {
      taskId: string;
      mutation: Omit<SyncMutation, "mutationId" | "clientId" | "clientSequence">;
    }
  ): Promise<SyncTask | null> {
    return this.appendAll((meta, records) => {
      const { taskId, mutation } = build(meta, records);
      return { taskId, mutations: [mutation] };
    });
  }

  private async appendAll(
    build: (
      meta: ReplicaMetaRecord,
      records: ReplicaTaskRecord[]
    ) => {
      taskId: string;
      mutations: Array<Omit<SyncMutation, "mutationId" | "clientId" | "clientSequence">>;
    }
  ): Promise<SyncTask | null> {
    let projected: SyncTask | null = null;
    await this.commitWrite(async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      this.assertWritable(meta);
      const records = await this.db.tasks.where("ownerId").equals(this.options.ownerId).toArray();
      const { taskId, mutations: partials } = build(meta, records);
      if (partials.length === 0) return;
      const at = this.now();
      const current =
        records.find((record) => record.id === taskId) ??
        ({
          ownerId: this.options.ownerId,
          id: taskId,
          serverTask: null,
          task: null
        } satisfies ReplicaTaskRecord);
      projected = current.task;
      let sequence = meta.clientSequence;
      const storedMutations: SyncMutation[] = [];
      for (const partial of partials) {
        sequence = nextSequence(sequence);
        const mutation = {
          ...partial,
          mutationId: this.randomUUID(),
          clientId: meta.clientId,
          clientSequence: sequence
        } as SyncMutation;
        projected = applyMutation(projected, mutation, at);
        storedMutations.push(mutation);
      }
      if (this.options.mode === "mock") {
        if (projected) {
          await this.db.tasks.put({ ...current, serverTask: projected, task: projected });
        } else {
          await this.db.tasks.delete(taskKey(this.options.ownerId, taskId));
        }
      } else {
        await this.db.tasks.put({ ...current, task: projected });
        for (const mutation of storedMutations) {
          await this.db.outbox.put({
            ownerId: this.options.ownerId,
            mutationId: mutation.mutationId,
            taskId,
            sequenceKey: sequenceKey(mutation.clientSequence),
            mutation,
            createdAt: at,
            attempts: 0
          });
        }
      }
      await this.db.meta.put({ ...meta, clientSequence: sequence, lastError: null });
    });
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
    return projected;
  }

  async create(input: PlannerReplicaCreateInput): Promise<PlannerTask> {
    assertValidPlacement(input);
    if (input.plannedStartMinutes != null && input.plannedDate === null) {
      throw new Error("A timeline start requires a planned day.");
    }
    const taskId = input.id ?? this.randomUUID();
    const task = await this.appendAll((_meta, records) => {
      const destination = records
        .flatMap(({ task }) => (task && hasPlacement(task, input) ? [task] : []))
        .sort(compareTasks);
      const positionKey = positionKeyBetween(null, destination[0]?.positionKey ?? null);
      if (!positionKey) throw new Error("The destination needs position compaction.");
      const createMutation = {
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        taskId,
        baseRevision: null,
        kind: "create" as const,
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
      };
      if (input.plannedStartMinutes == null) {
        return { taskId, mutations: [createMutation] };
      }
      return {
        taskId,
        mutations: [
          createMutation,
          {
            schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
            taskId,
            baseRevision: "0",
            kind: "patch" as const,
            values: { plannedStartMinutes: input.plannedStartMinutes },
            expected: { plannedStartMinutes: null }
          }
        ]
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async patch(taskId: string, values: PlannerReplicaPatch): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      const expected = Object.fromEntries(
        Object.keys(values).map((field) => [field, current[field as keyof PlannerReplicaPatch]])
      );
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "patch",
          values,
          expected
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async setCompletion(taskId: string, completed: boolean): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "set-completion",
          completed
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async correctCompletedTimeline(
    taskId: string,
    input: PlannerReplicaCompletedTimelineCorrection
  ): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current?.completedAt || !current.plannedDate) {
        throw new Error("A completed task on a planned day is required.");
      }
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "correct-completed-timeline",
          ...input,
          previousPlannedStartMinutes: current.plannedStartMinutes ?? null,
          previousPlannedMinutes: current.plannedMinutes,
          previousCompletedAt: current.completedAt
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async assignList(
    taskId: string,
    listId: string | null,
    expectedListVersion?: number
  ): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "assign-list",
          listId,
          previousListId: current.listId,
          ...(listId === null ? {} : { expectedListVersion })
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async setLabels(taskId: string, labels: readonly PlannerReplicaLabel[]): Promise<PlannerTask> {
    const task = await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "set-labels",
          labels: [...labels],
          previousLabelIds: current.labels.map(({ id }) => id)
        }
      };
    });
    return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
  }

  async place(taskId: string, input: ReplicaPlacement & { index: number }): Promise<PlannerTask> {
    assertValidPlacement(input);
    try {
      const task = await this.append((_meta, records) => {
        const current = records.find((record) => record.id === taskId)?.task;
        if (!current) throw new Error("Task not found.");
        const destination = records
          .flatMap(({ task }) =>
            task && task.id !== taskId && hasPlacement(task, input) ? [task] : []
          )
          .sort(compareTasks);
        const index = Math.max(0, Math.min(input.index, destination.length));
        const previous = destination[index - 1] ?? null;
        const next = destination[index] ?? null;
        const positionKey = positionKeyBetween(
          previous?.positionKey ?? null,
          next?.positionKey ?? null
        );
        if (!positionKey) throw new PositionCompactionRequiredError();
        return {
          taskId,
          mutation: {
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
          }
        };
      });
      return syncTasksToPlannerTasks(task ? [task] : [])[0]!;
    } catch (error) {
      if (!(error instanceof PositionCompactionRequiredError)) throw error;
      return this.compactAndPlace(taskId, input);
    }
  }

  private async compactAndPlace(
    taskId: string,
    input: ReplicaPlacement & { index: number }
  ): Promise<PlannerTask> {
    let projected: SyncTask | null = null;
    await this.commitWrite(async () => {
      const meta = await this.meta();
      const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
      this.assertActiveSession(meta, active);
      this.assertWritable(meta);
      const records = await this.db.tasks.where("ownerId").equals(this.options.ownerId).toArray();
      const recordById = new Map(records.map((record) => [record.id, record]));
      const current = recordById.get(taskId)?.task;
      if (!current) throw new Error("Task not found.");

      const destination = records
        .flatMap(({ task }) =>
          task && task.id !== taskId && hasPlacement(task, input) ? [task] : []
        )
        .sort(compareTasks);
      const index = Math.max(0, Math.min(input.index, destination.length));
      const ordered = [...destination];
      ordered.splice(index, 0, current);
      const at = this.now();
      let sequence = meta.clientSequence;

      for (const [taskIndex, task] of ordered.entries()) {
        const positionKey = positionKeyFromLegacySortKey(
          (taskIndex + 1) * COMPACTION_SORT_KEY_STEP
        );
        if (hasPlacement(task, input) && task.positionKey === positionKey) continue;

        sequence = nextSequence(sequence);
        const mutation: SyncMutation = {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          mutationId: this.randomUUID(),
          clientId: meta.clientId,
          clientSequence: sequence,
          taskId: task.id,
          baseRevision: task.revision,
          kind: "place",
          plannedDate: input.plannedDate,
          backlogWeekStart: input.backlogWeekStart,
          positionKey,
          previousPlannedDate: task.plannedDate,
          previousBacklogWeekStart: task.backlogWeekStart,
          previousPositionKey: task.positionKey,
          beforeId: ordered[taskIndex + 1]?.id ?? null,
          afterId: ordered[taskIndex - 1]?.id ?? null
        };
        const record = recordById.get(task.id);
        if (!record) throw new Error("Task not found.");
        const nextTask = applyMutation(record.task, mutation, at);
        if (!nextTask) throw new Error("The compacted task could not be placed.");
        record.task = nextTask;
        if (this.options.mode === "mock") {
          record.serverTask = nextTask;
        } else {
          await this.db.outbox.put({
            ownerId: this.options.ownerId,
            mutationId: mutation.mutationId,
            taskId: task.id,
            sequenceKey: sequenceKey(sequence),
            mutation,
            createdAt: at,
            attempts: 0
          });
        }
        await this.db.tasks.put(record);
        if (task.id === taskId) projected = nextTask;
      }

      projected = recordById.get(taskId)?.task ?? null;

      await this.db.meta.put({
        ...meta,
        clientSequence: sequence,
        lastError: null
      });
    });
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
    if (!projected) throw new Error("The compacted task could not be placed.");
    return syncTasksToPlannerTasks([projected])[0]!;
  }

  async delete(taskId: string): Promise<void> {
    await this.append((_meta, records) => {
      const current = records.find((record) => record.id === taskId)?.task;
      if (!current) throw new Error("Task not found.");
      return {
        taskId,
        mutation: {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          taskId,
          baseRevision: current.revision,
          kind: "delete"
        }
      };
    });
  }

  async discardPendingCreate(taskId: string): Promise<PlannerReplicaCreateInput | null> {
    const discard = async () => {
      let discarded: PlannerReplicaCreateInput | null = null;
      await this.commitWrite(async () => {
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const record = await this.db.tasks.get(taskKey(this.options.ownerId, taskId));
        if (!record || record.serverTask !== null || !record.task) return;
        const mutations = await this.db.outbox
          .where("[ownerId+taskId]")
          .equals([this.options.ownerId, taskId])
          .toArray();
        if (!mutations.some(({ mutation }) => mutation.kind === "create")) return;
        discarded = {
          id: record.task.id,
          title: record.task.title,
          notes: record.task.notes,
          plannedMinutes: record.task.plannedMinutes,
          priority: record.task.priority,
          plannedDate: record.task.plannedDate,
          backlogWeekStart: record.task.backlogWeekStart
        };
        await Promise.all([
          this.db.outbox.where("[ownerId+taskId]").equals([this.options.ownerId, taskId]).delete(),
          this.db.tasks.delete(taskKey(this.options.ownerId, taskId))
        ]);
      });
      return discarded;
    };
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    if (!lockManager && (this.isOnline() || this.syncPromise)) {
      throw new Error("A local capture can be deleted after synchronization pauses.");
    }
    const discarded = lockManager
      ? await lockManager.request(syncLockName(this.coordinationKey), async () => await discard())
      : await discard();
    if (!discarded) return null;
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: false });
    return discarded;
  }
}
