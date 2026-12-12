import type { PlannerSyncMutation } from "../planner-sync-protocol";
import { applyQueuedToRow, queuedRowIds } from "./queued-mutations";
import type { ReplicaOutboxRecord, ReplicaTaskRecord, ReplicaTransactionTables } from "./storage";
import { taskKey } from "./task-materialization";

/**
 * Rebuilds task rows from their server rows and the queued records that still write them, in
 * queue order. A record writes every row in `queuedRowIds`, not only its own task: a split writes
 * its copy, a group its sources, and checklist changes their children (ADR 0034). So removing or
 * restoring a record rebuilds every row it wrote, and a row that another queued record also
 * writes keeps that record's change. A row with no stored record is left alone.
 *
 * Returns the rows it wrote.
 */
export async function rebuildRowsFromQueue(
  tables: ReplicaTransactionTables,
  ownerId: string,
  rowIds: ReadonlySet<string>,
  outbox: readonly ReplicaOutboxRecord[]
): Promise<ReplicaTaskRecord[]> {
  const ids = [...rowIds];
  const records = await tables.tasks.bulkGet(ids.map((id) => taskKey(ownerId, id)));
  const queued = [...outbox].sort((left, right) =>
    left.sequenceKey.localeCompare(right.sequenceKey)
  );
  const written: ReplicaTaskRecord[] = [];
  for (const [index, id] of ids.entries()) {
    const record = records[index];
    if (!record) continue;
    let task = record.serverTask;
    for (const pending of queued) {
      if (queuedRowIds(pending.mutation).includes(id)) {
        task = applyQueuedToRow(task, pending.mutation, pending.createdAt, id);
      }
    }
    written.push({ ...record, task });
  }
  if (written.length > 0) await tables.tasks.bulkPut(written);
  return written;
}

/** Every task row the records write, their own tasks included. */
export function writtenRowIds(records: readonly ReplicaOutboxRecord[]): Set<string> {
  const ids = new Set<string>();
  for (const pending of records) {
    for (const id of queuedRowIds(pending.mutation)) ids.add(id);
  }
  return ids;
}

/**
 * The task rows a queued change creates: a capture its own task, a split its copy, a checklist
 * add its new children, and a group its parent. Every other kind writes only rows that already
 * exist, a source a group links among them.
 */
export function createdRowIds(mutation: PlannerSyncMutation): string[] {
  switch (mutation.kind) {
    case "create":
      return [mutation.taskId];
    case "split-duration":
      return [mutation.createdTaskId];
    case "checklist-add":
      return mutation.items.map(({ taskId }) => taskId);
    case "group-as-checklist":
      return [mutation.taskId];
    default:
      return [];
  }
}

/**
 * The rows these records create that the server does not hold yet. They exist only through the
 * records, so they disappear with them.
 */
export async function unsyncedCreatedRows(
  tables: ReplicaTransactionTables,
  ownerId: string,
  records: readonly ReplicaOutboxRecord[]
): Promise<Set<string>> {
  const ids = [...new Set(records.flatMap(({ mutation }) => createdRowIds(mutation)))];
  const rows = await tables.tasks.bulkGet(ids.map((id) => taskKey(ownerId, id)));
  return new Set(rows.flatMap((row) => (row && !row.serverTask ? [row.id] : [])));
}

/** Whether a record addresses or writes any of these rows. */
export function usesAnyRow(record: ReplicaOutboxRecord, rowIds: ReadonlySet<string>): boolean {
  return rowIds.has(record.taskId) || queuedRowIds(record.mutation).some((id) => rowIds.has(id));
}
