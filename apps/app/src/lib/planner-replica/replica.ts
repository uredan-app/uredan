import {
  PLANNER_SYNC_BATCH_LIMIT,
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  PLANNER_SYNC_SCHEMA_VERSION,
  plannerSyncFailureSchema,
  plannerSyncResponseSchema,
  syncMutationSchema,
  type PlannerSyncRequest,
  type PlannerSyncResponse,
  type SyncTask
} from "../planner-sync-protocol";

import { PlannerReplicaTaskOperations } from "./task-operations";
import { PlannerQueueRecoveryError } from "../planner-queue-recovery-error";
import {
  ACTIVE_REPLICA_META_KEY,
  syncLockName,
  type FailedMutationResult,
  type PlannerReplicaConflict,
  type PlannerReplicaOptions,
  type PlannerReplicaSnapshot,
  type ReplicaOutboxRecord,
  type ReplicaTaskRecord
} from "./storage";
import { applyMutation, hasPlacement, mutationFields, taskKey } from "./task-materialization";

class PlannerSyncRequestError extends Error {
  constructor(
    message: string,
    readonly mutationId: string | null = null
  ) {
    super(message);
  }
}

export class PlannerReplica extends PlannerReplicaTaskOperations {
  private async rebase(response: PlannerSyncResponse) {
    await this.db.transaction(
      "rw",
      this.db.tasks,
      this.db.outbox,
      this.db.meta,
      this.db.conflicts,
      async () => {
        const ownerId = this.options.ownerId;
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const stagedChanges = meta.stagedChanges ?? [];
        const startsInitialSnapshot =
          this.options.mode === "live" &&
          (!meta.fullySynced || meta.taskProjectionRefreshPending === true) &&
          meta.cursor === null &&
          (meta.continuation ?? null) === null;
        const collectingInitialSnapshot =
          meta.initialSnapshotTaskIds !== undefined || startsInitialSnapshot;
        const initialSnapshotTaskIds = collectingInitialSnapshot
          ? new Set(meta.initialSnapshotTaskIds ?? [])
          : null;
        if (initialSnapshotTaskIds) {
          for (const change of response.changes) {
            if (change.kind === "upsert") initialSnapshotTaskIds.add(change.task.id);
          }
        }
        const completesInitialSnapshot =
          initialSnapshotTaskIds !== null && response.continuation === null && !response.hasMore;
        const changesToApply =
          response.continuation === null ? [...stagedChanges, ...response.changes] : [];
        const resultById = new Map(response.results.map((result) => [result.mutationId, result]));
        const outbox = await this.db.outbox.where("ownerId").equals(ownerId).toArray();
        const records = await this.db.tasks.where("ownerId").equals(ownerId).toArray();
        const recordById = new Map(records.map((record) => [record.id, record]));

        for (const pending of outbox) {
          const result = resultById.get(pending.mutationId);
          if (!result) continue;
          const record = recordById.get(pending.taskId);
          if (result.status === "applied" || result.status === "duplicate") {
            // Recovery may already have pulled this receipt's canonical version.
            // Replaying an older duplicate must not replace newer server fields.
            const alreadyObserved =
              record?.serverTask &&
              result.revision &&
              BigInt(record.serverTask.revision) >= BigInt(result.revision);
            if (record && !alreadyObserved) {
              record.serverTask = applyMutation(
                record.serverTask,
                pending.mutation,
                pending.createdAt
              );
              if (record.serverTask && result.revision) {
                record.serverTask = { ...record.serverTask, revision: result.revision };
              }
            }
          } else {
            const serverTask =
              result.status === "conflict" ? result.serverTask : (record?.serverTask ?? null);
            if (record && result.status === "conflict") record.serverTask = serverTask;
            if (record && result.status === "rejected" && result.reason === "not-found") {
              record.serverTask = null;
            }
            await this.db.conflicts.put(
              this.toConflict(
                pending,
                result as FailedMutationResult,
                record?.task ?? null,
                serverTask
              )
            );
          }
          await this.db.outbox.delete(taskKey(ownerId, pending.mutationId));
        }

        for (const change of changesToApply) {
          const existing =
            recordById.get(change.kind === "upsert" ? change.task.id : change.taskId) ??
            ({
              ownerId,
              id: change.kind === "upsert" ? change.task.id : change.taskId,
              serverTask: null,
              task: null,
              seededFromInitial: false
            } satisfies ReplicaTaskRecord);
          existing.serverTask = change.kind === "upsert" ? change.task : null;
          existing.seededFromInitial = false;
          recordById.set(existing.id, existing);
        }

        if (completesInitialSnapshot) {
          for (const record of recordById.values()) {
            const seededFromInitial =
              record.seededFromInitial ?? record.serverTask?.revision === "0";
            if (seededFromInitial && !initialSnapshotTaskIds.has(record.id)) {
              record.serverTask = null;
            }
            record.seededFromInitial = false;
          }
        }

        const remaining = (await this.db.outbox.where("ownerId").equals(ownerId).toArray()).sort(
          (left, right) => left.sequenceKey.localeCompare(right.sequenceKey)
        );
        for (const record of recordById.values()) record.task = record.serverTask;
        for (const pending of remaining) {
          const record =
            recordById.get(pending.taskId) ??
            ({
              ownerId,
              id: pending.taskId,
              serverTask: null,
              task: null,
              seededFromInitial: false
            } satisfies ReplicaTaskRecord);
          record.task = applyMutation(record.task, pending.mutation, pending.createdAt);
          recordById.set(record.id, record);
        }
        await this.db.tasks.bulkPut([...recordById.values()]);
        const nextMeta = {
          ...meta,
          cursor: response.cursor,
          continuation: response.continuation,
          stagedChanges:
            response.continuation === null ? [] : [...stagedChanges, ...response.changes],
          initialSnapshotTaskIds: completesInitialSnapshot
            ? undefined
            : initialSnapshotTaskIds
              ? [...initialSnapshotTaskIds]
              : undefined,
          taskProjectionRefreshPending: completesInitialSnapshot
            ? false
            : meta.taskProjectionRefreshPending,
          fullySynced: meta.fullySynced || (!response.hasMore && response.continuation === null),
          lastSyncedAt: response.serverNow,
          lastError: null,
          lastFailedMutationId: null,
          entitlement: response.entitlement
        };
        await this.db.meta.put(nextMeta);
      }
    );
    this.notifyPeers({ kind: "changed", requestSync: false });
  }

  private toConflict(
    pending: ReplicaOutboxRecord,
    result: FailedMutationResult,
    localTask: SyncTask | null,
    serverTask: SyncTask | null
  ): PlannerReplicaConflict {
    return {
      ownerId: pending.ownerId,
      mutationId: pending.mutationId,
      taskId: pending.taskId,
      mutation: pending.mutation,
      status: result.status,
      reason: result.reason,
      fields: result.status === "conflict" ? result.fields : mutationFields(pending.mutation),
      taskTitle: localTask?.title ?? serverTask?.title ?? "Task",
      localTask,
      serverTask,
      createdAt: this.now()
    };
  }

  async sync(): Promise<PlannerReplicaSnapshot> {
    if (!this.initialized) await this.initialize();
    if (!this.initialized) return this.snapshot;
    if (this.options.mode === "mock" || !this.isOnline()) return this.refresh();
    if (this.syncPromise) return this.syncPromise;
    const lockManager =
      typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    const synchronize = () => this.performSync();
    const coordinatedSync = async (): Promise<PlannerReplicaSnapshot> => {
      if (!lockManager) return synchronize();
      return await lockManager.request(
        syncLockName(this.coordinationKey),
        async () => await synchronize()
      );
    };
    const promise = coordinatedSync().finally(() => {
      this.syncPromise = null;
    });
    this.syncPromise = promise;
    return promise;
  }

  retry = () => this.sync();

  private async performSync(): Promise<PlannerReplicaSnapshot> {
    const activity = this.options.syncActivity?.start("Tasks", [
      { label: "Changes acknowledged", value: 0 },
      { label: "Task updates received", value: 0 },
      { label: "Pages received", value: 0 }
    ]);
    let acknowledged = 0;
    let received = 0;
    let succeeded = false;
    this.syncing = true;
    try {
      await this.refresh();
      for (let page = 0; page < 1_000; page += 1) {
        const meta = await this.meta();
        const active = await this.db.meta.get(ACTIVE_REPLICA_META_KEY);
        this.assertActiveSession(meta, active);
        const scopeToken =
          this.options.syncScopeToken ??
          (() => {
            throw new Error("Planner synchronization requires a fresh authenticated page.");
          })();
        const requestBase = {
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          scopeToken,
          cursor: meta.cursor,
          continuation: meta.continuation ?? null
        } satisfies Omit<PlannerSyncRequest, "mutations">;
        const candidates = meta.continuation
          ? []
          : (await this.db.outbox.where("ownerId").equals(this.options.ownerId).toArray())
              .sort((left, right) => left.sequenceKey.localeCompare(right.sequenceKey))
              .slice(0, PLANNER_SYNC_BATCH_LIMIT);
        const pending: ReplicaOutboxRecord[] = [];
        for (const candidate of candidates) {
          const mutations = [...pending, candidate].map(({ mutation }) =>
            syncMutationSchema.parse(mutation)
          );
          const byteLength = new TextEncoder().encode(
            JSON.stringify({ ...requestBase, mutations })
          ).byteLength;
          if (byteLength > PLANNER_SYNC_MAX_REQUEST_BYTES) {
            if (pending.length === 0) {
              throw new Error("A planner change exceeds the synchronization request limit.");
            }
            break;
          }
          pending.push(candidate);
        }
        const response = await this.post({
          ...requestBase,
          mutations: pending.map(({ mutation }) => syncMutationSchema.parse(mutation))
        });
        if (!response.hasMore && pending.length > 0 && response.results.length === 0) {
          throw new Error("The sync response did not settle the uploaded changes.");
        }
        await this.rebase(response);
        acknowledged += response.results.filter(
          (result) => result.status === "applied" || result.status === "duplicate"
        ).length;
        received += response.changes.length;
        activity?.counts([
          { label: "Changes acknowledged", value: acknowledged },
          { label: "Task updates received", value: received },
          { label: "Pages received", value: page + 1 }
        ]);
        const pullAgain =
          response.hasMore ||
          (await this.db.outbox.where("ownerId").equals(this.options.ownerId).count()) > 0;
        if (!pullAgain) {
          const snapshot = await this.refresh();
          succeeded = true;
          return snapshot;
        }
      }
      throw new Error("Planner sync exceeded its bounded page limit.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Planner sync failed.";
      await this.db.transaction("rw", this.db.meta, async () => {
        const meta = await this.meta();
        this.assertActiveSession(meta, await this.db.meta.get(ACTIVE_REPLICA_META_KEY));
        await this.db.meta.update(this.options.ownerId, {
          lastError: message,
          lastFailedMutationId: error instanceof PlannerSyncRequestError ? error.mutationId : null
        });
      });
      throw error;
    } finally {
      this.syncing = false;
      activity?.finish(succeeded ? "succeeded" : "failed");
      await this.refresh();
    }
  }

  private async post(body: PlannerSyncRequest) {
    const fetcher = this.options.fetch ?? globalThis.fetch;
    if (!fetcher) throw new Error("Fetch is unavailable.");
    const delays = this.options.retryDelaysMs ?? [0, 250, 1_000];
    let lastError: unknown;
    for (let attempt = 0; attempt < delays.length; attempt += 1) {
      if (delays[attempt]) await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      try {
        const response = await fetcher("/api/sync", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body)
        });
        if (response.ok) return plannerSyncResponseSchema.parse(await response.json());
        let mutationId: string | null = null;
        if (response.status >= 500) {
          const detail: unknown = await response.json().catch(() => null);
          const failure = plannerSyncFailureSchema.safeParse(
            detail && typeof detail === "object" && "failure" in detail ? detail.failure : null
          );
          if (
            failure.success &&
            body.mutations.some((item) => item.mutationId === failure.data.mutationId)
          ) {
            mutationId = failure.data.mutationId;
          }
        }
        if (response.status < 500 && response.status !== 429) {
          throw new Error(`Planner sync was rejected (${response.status}).`);
        }
        lastError = new PlannerSyncRequestError(
          `Planner sync is unavailable (${response.status}).`,
          mutationId
        );
      } catch (error) {
        lastError = error;
        if (error instanceof Error && error.message.includes("rejected")) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Planner sync failed.");
  }

  /** Queue decisions serialize with uploads across tabs; never race a receipt. */
  private async coordinateQueueDecision(action: () => Promise<void>): Promise<void> {
    if (!this.initialized)
      throw new PlannerQueueRecoveryError("Reload before reviewing saved changes.");
    if (this.options.mode !== "live" || !this.isOnline()) {
      throw new PlannerQueueRecoveryError(
        "Connect to check your synced planner before changing the queue."
      );
    }
    const locks = typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null;
    if (!locks)
      throw new PlannerQueueRecoveryError(
        "This browser cannot safely coordinate queue recovery. Use Retry instead."
      );
    try {
      await locks.request(syncLockName(this.coordinationKey), action);
    } finally {
      await this.refresh();
    }
    this.notifyPeers({ kind: "changed", requestSync: true });
  }

  private async pullForQueueRecovery(): Promise<void> {
    for (let page = 0; page < 1_000; page += 1) {
      const meta = await this.meta();
      this.assertActiveSession(meta, await this.db.meta.get(ACTIVE_REPLICA_META_KEY));
      if (!this.options.syncScopeToken)
        throw new PlannerQueueRecoveryError("Reload before reviewing saved changes.");
      const response = await this.post({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        scopeToken: this.options.syncScopeToken,
        cursor: meta.cursor,
        continuation: meta.continuation ?? null,
        mutations: []
      });
      // A read-only check must never acknowledge or remove queued intent.
      if (response.results.length > 0)
        throw new PlannerQueueRecoveryError("The synced version could not be checked.");
      await this.rebase(response);
      if (!response.hasMore && response.continuation === null) return;
    }
    throw new PlannerQueueRecoveryError("The synced version could not be checked.");
  }

  async setAsideQueuedTask(taskId: string, reviewedMutationIds: readonly string[]): Promise<void> {
    await this.coordinateQueueDecision(async () => {
      await this.pullForQueueRecovery();
      await this.db.transaction(
        "rw",
        this.db.tasks,
        this.db.outbox,
        this.db.conflicts,
        this.db.meta,
        async () => {
          const ownerId = this.options.ownerId;
          const meta = await this.meta();
          this.assertActiveSession(meta, await this.db.meta.get(ACTIVE_REPLICA_META_KEY));
          const queued = await this.db.outbox
            .where("[ownerId+taskId]")
            .equals([ownerId, taskId])
            .toArray();
          const expected = new Set(reviewedMutationIds);
          if (
            !queued.length ||
            queued.length !== expected.size ||
            queued.some((item) => !expected.has(item.mutationId))
          ) {
            throw new PlannerQueueRecoveryError(
              "The queue changed. Review it again before removing changes."
            );
          }
          const record = await this.db.tasks.get(taskKey(ownerId, taskId));
          if (
            !record?.serverTask ||
            queued.some((item) => ["create", "place", "delete"].includes(item.mutation.kind))
          ) {
            const allQueued = await this.db.outbox.where("ownerId").equals(ownerId).toArray();
            if (
              allQueued.some(
                (item) =>
                  item.taskId !== taskId &&
                  item.mutation.kind === "place" &&
                  (item.mutation.beforeId === taskId || item.mutation.afterId === taskId)
              )
            ) {
              throw new PlannerQueueRecoveryError(
                "Another queued task uses this task's position. Retry sync before removing these changes."
              );
            }
          }
          for (const pending of queued) {
            await this.db.conflicts.put({
              ...this.toConflict(
                pending,
                { mutationId: pending.mutationId, status: "rejected", reason: "invalid" },
                record?.task ?? null,
                record?.serverTask ?? null
              ),
              status: "paused",
              reason: "set-aside",
              queuedRecord: pending
            });
            await this.db.outbox.delete(taskKey(ownerId, pending.mutationId));
          }
          if (record) await this.db.tasks.put({ ...record, task: record.serverTask });
        }
      );
    });
  }

  async restoreQueuedTask(taskId: string): Promise<void> {
    await this.coordinateQueueDecision(async () => {
      await this.db.transaction(
        "rw",
        this.db.tasks,
        this.db.outbox,
        this.db.conflicts,
        this.db.meta,
        async () => {
          const ownerId = this.options.ownerId;
          const meta = await this.meta();
          this.assertActiveSession(meta, await this.db.meta.get(ACTIVE_REPLICA_META_KEY));
          try {
            this.assertWritable(meta);
          } catch {
            throw new PlannerQueueRecoveryError("Writable access is needed to restore changes.");
          }
          const queued = await this.db.outbox
            .where("[ownerId+taskId]")
            .equals([ownerId, taskId])
            .count();
          if (queued > 0)
            throw new PlannerQueueRecoveryError(
              "Sync this task's newer changes before restoring the saved attempt."
            );
          const retained = (
            await this.db.conflicts.where("[ownerId+taskId]").equals([ownerId, taskId]).toArray()
          )
            .filter((item) => item.status === "paused")
            .sort((left, right) =>
              (left.queuedRecord?.sequenceKey ?? "").localeCompare(
                right.queuedRecord?.sequenceKey ?? ""
              )
            );
          if (
            !retained.length ||
            retained.some(
              (item) =>
                !item.queuedRecord ||
                item.queuedRecord.ownerId !== ownerId ||
                item.queuedRecord.taskId !== taskId ||
                item.queuedRecord.mutationId !== item.mutationId ||
                item.queuedRecord.mutation.mutationId !== item.mutationId
            )
          ) {
            throw new PlannerQueueRecoveryError("The saved attempt could not be restored.");
          }
          const record = await this.db.tasks.get(taskKey(ownerId, taskId));
          const restored: ReplicaTaskRecord = record ?? {
            ownerId,
            id: taskId,
            serverTask: null,
            task: null
          };
          restored.task = restored.serverTask;
          for (const item of retained) {
            const pending = item.queuedRecord!;
            syncMutationSchema.parse(pending.mutation);
            await this.db.outbox.add(pending);
            restored.task = applyMutation(restored.task, pending.mutation, pending.createdAt);
            await this.db.conflicts.delete(taskKey(ownerId, item.mutationId));
          }
          await this.db.tasks.put(restored);
        }
      );
    });
  }

  async resolveConflict(mutationId: string, action: "discard" | "retry"): Promise<boolean> {
    const conflict = await this.db.conflicts.get(taskKey(this.options.ownerId, mutationId));
    if (!conflict) return false;
    if (conflict.status === "paused") return false;
    if (action === "discard") {
      await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
      await this.refresh();
      this.notifyPeers({ kind: "changed", requestSync: false });
      return true;
    }
    if (conflict.mutation.kind === "create") {
      await this.create({
        ...conflict.mutation.task,
        id: conflict.mutation.task.id
      });
      await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
      await this.refresh();
      this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
      return true;
    }
    const record = await this.db.tasks.get(taskKey(this.options.ownerId, conflict.taskId));
    if (!record?.task) return false;
    const values = conflict.mutation.kind === "patch" ? conflict.mutation.values : undefined;
    if (values) await this.patch(conflict.taskId, values);
    else if (conflict.mutation.kind === "set-completion") {
      await this.setCompletion(conflict.taskId, conflict.mutation.completed);
    } else if (conflict.mutation.kind === "correct-completed-timeline") {
      await this.correctCompletedTimeline(conflict.taskId, {
        plannedStartMinutes: conflict.mutation.plannedStartMinutes,
        plannedMinutes: conflict.mutation.plannedMinutes,
        completedAt: conflict.mutation.completedAt
      });
    } else if (conflict.mutation.kind === "place") {
      const plannedDate = conflict.mutation.plannedDate;
      const backlogWeekStart = conflict.mutation.backlogWeekStart;
      const tasks = this.snapshot.syncTasks.filter(
        (task) =>
          task.id !== conflict.taskId && hasPlacement(task, { plannedDate, backlogWeekStart })
      );
      await this.place(conflict.taskId, {
        plannedDate,
        backlogWeekStart,
        index: tasks.length
      });
    } else if (conflict.mutation.kind === "assign-list") {
      await this.assignList(
        conflict.taskId,
        conflict.mutation.listId,
        conflict.mutation.expectedListVersion
      );
    } else if (conflict.mutation.kind === "set-labels") {
      await this.setLabels(conflict.taskId, conflict.mutation.labels);
    } else if (conflict.mutation.kind === "delete") {
      await this.delete(conflict.taskId);
    }
    await this.db.conflicts.delete(taskKey(this.options.ownerId, mutationId));
    await this.refresh();
    this.notifyPeers({ kind: "changed", requestSync: this.options.mode === "live" });
    return true;
  }
}

export function createPlannerReplica(options: PlannerReplicaOptions): PlannerReplica {
  return new PlannerReplica(options);
}
