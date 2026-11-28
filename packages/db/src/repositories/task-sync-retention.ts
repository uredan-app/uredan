import { asc, eq, lte, sql } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { taskSyncRetention } from "../schema";
import { lockTaskSyncOwner, readOwnerTaskSyncPosition } from "../task-sync";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A browser that synced within this window never falls below the change
 * horizon. Older cursors reset and rebuild from a snapshot (ADR 0010,
 * 2026-11-08 amendment). The horizon lags the head by one to two windows.
 */
export const TASK_SYNC_CHANGE_RETENTION_MS = 30 * DAY_MS;

/**
 * Receipts older than this are pruned. A replay of a pruned mutation is
 * recognized by the per-client sequence horizon and never applied again.
 */
export const SYNC_RECEIPT_RETENTION_MS = 90 * DAY_MS;

/** Each owner is revisited about daily, sooner while a backlog remains. */
export const TASK_SYNC_RETENTION_INTERVAL_MS = DAY_MS;
const CLAIM_LEASE_MS = 15 * 60 * 1000;
const FAILURE_RETRY_MS = 60 * 60 * 1000;
const PENDING_OWNER_COUNT_LIMIT = 1000;
/**
 * Never-received sequences kept per client below its receipt horizon. An
 * older gap that is restored and uploaded later is refused into review.
 */
export const SYNC_UNRECEIVED_SEQUENCE_LIMIT = 512;
const UNRECEIVED_SEQUENCE_LIMIT = SYNC_UNRECEIVED_SEQUENCE_LIMIT;

export interface TaskSyncRetentionRunOptions {
  now?: Date;
  /** Owners claimed per round. */
  ownersPerRound?: number;
  /** Owners processed per run across all rounds. */
  ownerLimit?: number;
  /** Change rows and receipts deleted per owner per run. */
  rowLimit?: number;
  /** Stop claiming new owners after this much wall time. */
  timeBudgetMs?: number;
}

export interface TaskSyncRetentionRunSummary {
  enrolled: number;
  attempted: number;
  processed: number;
  failed: number;
  prunedTaskChanges: number;
  /** Superseded `owner_entity_changes` rows (ADR 0055); none before entities record changes. */
  prunedEntityChanges: number;
  prunedSyncReceipts: number;
  /** An owner still had prunable rows after its per-run limit. */
  backlogLimited: boolean;
  /** Owners due after this run, capped at 1,000. */
  pendingOwners: number;
  healthy: boolean;
}

export interface OwnerTaskSyncRetentionResult {
  horizonRevision: bigint;
  prunedTaskChanges: number;
  prunedEntityChanges: number;
  prunedSyncReceipts: number;
  backlogLimited: boolean;
}

function resultRows(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: Record<string, unknown>[] }).rows;
  }
  throw new Error("A sync retention query returned an unrecognized result shape.");
}

function positiveInteger(value: number | undefined, fallback: number, maximum: number): number {
  const parsed = value ?? fallback;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error("Task sync retention limits must be bounded positive integers.");
  }
  return parsed;
}

export function createTaskSyncRetentionRepository(database: Database = getDb()) {
  /**
   * Advances one owner's horizon from its checkpoint and prunes one bounded
   * batch of superseded changes and expired receipts. It holds the owner lock,
   * so it serializes with writers and with receipt lookups. Only change rows
   * that a later change of the same task, or of the same entity (ADR 0055),
   * supersedes are deleted: the latest change of every task and entity, live
   * or deleted, is kept, so a pull from any cursor still sees each record's
   * final state, and a rollback build stays correct.
   */
  async function pruneOwner(
    ownerId: string,
    now: Date,
    rowLimit: number
  ): Promise<OwnerTaskSyncRetentionResult> {
    return database.transaction(
      async (transaction) => {
        await lockTaskSyncOwner(transaction, ownerId);
        // An owner without retention state starts with a checkpoint now.
        await transaction
          .insert(taskSyncRetention)
          .values({ ownerId, nextRunAt: now, updatedAt: now })
          .onConflictDoNothing();
        const [state] = await transaction
          .select()
          .from(taskSyncRetention)
          .where(eq(taskSyncRetention.ownerId, ownerId))
          .limit(1)
          .for("update");
        const position = await readOwnerTaskSyncPosition(transaction, ownerId);
        if (!state || !position) {
          return {
            horizonRevision: 0n,
            prunedTaskChanges: 0,
            prunedEntityChanges: 0,
            prunedSyncReceipts: 0,
            backlogLimited: false
          };
        }

        // The checkpoint recorded the head at checkpointAt. Once that instant
        // is older than the retention window, every cursor a browser saved
        // inside the window is at or above it, so it can become the horizon.
        let horizonRevision = state.changeHorizonRevision;
        let checkpointRevision = state.checkpointRevision;
        let checkpointAt = state.checkpointAt;
        if (checkpointRevision === null || checkpointAt === null) {
          checkpointRevision = position.headRevision;
          checkpointAt = now;
        } else if (checkpointAt.getTime() <= now.getTime() - TASK_SYNC_CHANGE_RETENTION_MS) {
          const promoted =
            checkpointRevision < position.headRevision ? checkpointRevision : position.headRevision;
          if (promoted > horizonRevision) horizonRevision = promoted;
          checkpointRevision = position.headRevision;
          checkpointAt = now;
        }

        // The horizon commits with (or before) the deletions it permits, so a
        // pull's snapshot never sees pruned rows under an older horizon.
        await transaction
          .update(taskSyncRetention)
          .set({
            changeHorizonRevision: horizonRevision,
            checkpointRevision,
            checkpointAt,
            updatedAt: now
          })
          .where(eq(taskSyncRetention.ownerId, ownerId));

        const prunedChanges =
          horizonRevision > 0n
            ? resultRows(
                await transaction.execute(sql`
                  with doomed as (
                    select change.revision, change.task_id
                    from task_changes change
                    where change.owner_id = ${ownerId}
                      and change.revision < ${horizonRevision.toString()}::bigint
                      and exists (
                        select 1
                        from task_changes later
                        where later.owner_id = change.owner_id
                          and later.task_id = change.task_id
                          and later.revision > change.revision
                      )
                    order by change.revision, change.task_id
                    limit ${rowLimit}
                  )
                  delete from task_changes target
                  using doomed
                  where target.owner_id = ${ownerId}
                    and target.revision = doomed.revision
                    and target.task_id = doomed.task_id
                  returning target.revision
                `)
              ).length
            : 0;

        // Entity tombstones follow the same horizon as task tombstones: the
        // latest change of each entity is kept (ADR 0055).
        const prunedEntityChanges =
          horizonRevision > 0n
            ? resultRows(
                await transaction.execute(sql`
                  with doomed as (
                    select change.revision, change.entity_kind, change.entity_id
                    from owner_entity_changes change
                    where change.owner_id = ${ownerId}
                      and change.revision < ${horizonRevision.toString()}::bigint
                      and exists (
                        select 1
                        from owner_entity_changes later
                        where later.owner_id = change.owner_id
                          and later.entity_kind = change.entity_kind
                          and later.entity_id = change.entity_id
                          and later.revision > change.revision
                      )
                    order by change.revision, change.entity_kind, change.entity_id
                    limit ${rowLimit}
                  )
                  delete from owner_entity_changes target
                  using doomed
                  where target.owner_id = ${ownerId}
                    and target.revision = doomed.revision
                    and target.entity_kind = doomed.entity_kind
                    and target.entity_id = doomed.entity_id
                  returning target.revision
                `)
              ).length
            : 0;

        const receiptCutoff = new Date(now.getTime() - SYNC_RECEIPT_RETENTION_MS);
        const [receiptSummary] = resultRows(
          await transaction.execute(sql`
            with doomed as (
              select receipt.mutation_id
              from sync_mutation_receipts receipt
              where receipt.owner_id = ${ownerId}
                and receipt.created_at < ${receiptCutoff.toISOString()}::timestamptz
              order by receipt.created_at, receipt.mutation_id
              limit ${rowLimit}
            ),
            deleted as (
              delete from sync_mutation_receipts target
              using doomed
              where target.owner_id = ${ownerId}
                and target.mutation_id = doomed.mutation_id
              returning target.client_id, target.client_sequence
            ),
            pruned as (
              select deleted.client_id, max(deleted.client_sequence) as through
              from deleted
              group by deleted.client_id
            ),
            -- Sequences up to the new horizon that have no receipt, even
            -- counting the rows deleted here (this statement still sees them),
            -- were never received: a discarded local capture or a change set
            -- aside before upload. Restoring a set-aside change uploads its
            -- original sequence, which must then apply. Earlier gaps that
            -- gained a receipt drop out; the newest 512 are kept.
            merged as (
              select
                pruned.client_id,
                pruned.through,
                array(
                  select candidate.sequence
                  from (
                    select unnest(coalesce(previous.unreceived_sequences, '{}'::bigint[]))
                      as sequence
                    union
                    select generate_series(
                      coalesce(previous.pruned_through_sequence, 0) + 1,
                      pruned.through
                    )
                  ) candidate
                  where not exists (
                    select 1
                    from sync_mutation_receipts receipt
                    where receipt.owner_id = ${ownerId}
                      and receipt.client_id = pruned.client_id
                      and receipt.client_sequence = candidate.sequence
                  )
                  order by candidate.sequence desc
                  limit ${UNRECEIVED_SEQUENCE_LIMIT}
                ) as unreceived
              from pruned
              left join sync_client_receipt_horizons previous
                on previous.owner_id = ${ownerId}
                and previous.client_id = pruned.client_id
            ),
            horizons as (
              insert into sync_client_receipt_horizons as horizon
                (owner_id, client_id, pruned_through_sequence, unreceived_sequences, updated_at)
              select ${ownerId}::uuid, merged.client_id, merged.through,
                array(select value from unnest(merged.unreceived) as value order by value),
                ${now.toISOString()}::timestamptz
              from merged
              on conflict (owner_id, client_id) do update
                set pruned_through_sequence = greatest(
                      horizon.pruned_through_sequence,
                      excluded.pruned_through_sequence
                    ),
                    unreceived_sequences = excluded.unreceived_sequences,
                    updated_at = excluded.updated_at
              returning 1
            )
            select
              (select count(*) from deleted)::integer as pruned,
              (select count(*) from horizons)::integer as clients
          `)
        );
        const prunedReceipts = Number(receiptSummary?.pruned ?? 0);

        const backlogLimited =
          prunedChanges >= rowLimit ||
          prunedEntityChanges >= rowLimit ||
          prunedReceipts >= rowLimit;
        await transaction
          .update(taskSyncRetention)
          .set({
            nextRunAt: new Date(
              now.getTime() + (backlogLimited ? 0 : TASK_SYNC_RETENTION_INTERVAL_MS)
            ),
            changesPrunedAt: now,
            receiptsPrunedAt: now,
            updatedAt: now
          })
          .where(eq(taskSyncRetention.ownerId, ownerId));

        return {
          horizonRevision,
          prunedTaskChanges: prunedChanges,
          prunedEntityChanges,
          prunedSyncReceipts: prunedReceipts,
          backlogLimited
        };
      },
      { isolationLevel: "read committed", accessMode: "read write" }
    );
  }

  return {
    pruneOwner(ownerId: string, options: { now?: Date; rowLimit?: number } = {}) {
      return pruneOwner(
        ownerId,
        options.now ?? new Date(),
        positiveInteger(options.rowLimit, 1000, 10_000)
      );
    },

    /**
     * Enrolls owners without retention state, then claims due owners in small
     * rounds with `skip locked`, so overlapping invocations never process the
     * same owner. One owner's failure is counted and retried later; it never
     * stops the run.
     */
    async run(options: TaskSyncRetentionRunOptions = {}): Promise<TaskSyncRetentionRunSummary> {
      const now = options.now ?? new Date();
      const ownersPerRound = positiveInteger(options.ownersPerRound, 25, 200);
      const ownerLimit = positiveInteger(options.ownerLimit, 2000, 20_000);
      const rowLimit = positiveInteger(options.rowLimit, 1000, 10_000);
      const timeBudgetMs = positiveInteger(options.timeBudgetMs, 40_000, 300_000);
      const startedAt = Date.now();

      const enrolled = resultRows(
        await database.execute(sql`
          insert into task_sync_retention (owner_id, next_run_at, updated_at)
          select profile.user_id, ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz
          from profiles profile
          where not exists (
            select 1 from task_sync_retention state where state.owner_id = profile.user_id
          )
          order by profile.user_id
          limit ${ownerLimit}
          on conflict (owner_id) do nothing
          returning owner_id
        `)
      ).length;

      const summary: TaskSyncRetentionRunSummary = {
        enrolled,
        attempted: 0,
        processed: 0,
        failed: 0,
        prunedTaskChanges: 0,
        prunedEntityChanges: 0,
        prunedSyncReceipts: 0,
        backlogLimited: false,
        pendingOwners: 0,
        healthy: true
      };

      while (summary.attempted < ownerLimit && Date.now() - startedAt < timeBudgetMs) {
        const claimed = resultRows(
          await database.execute(sql`
            update task_sync_retention
            set next_run_at = ${new Date(now.getTime() + CLAIM_LEASE_MS).toISOString()}::timestamptz
            where owner_id in (
              select owner_id
              from task_sync_retention
              where next_run_at <= ${now.toISOString()}::timestamptz
              order by next_run_at, owner_id
              limit ${Math.min(ownersPerRound, ownerLimit - summary.attempted)}
              for update skip locked
            )
            returning owner_id
          `)
        ).map((row) => String(row.owner_id));
        if (claimed.length === 0) break;

        for (const ownerId of claimed) {
          summary.attempted += 1;
          try {
            const result = await pruneOwner(ownerId, now, rowLimit);
            summary.processed += 1;
            summary.prunedTaskChanges += result.prunedTaskChanges;
            summary.prunedEntityChanges += result.prunedEntityChanges;
            summary.prunedSyncReceipts += result.prunedSyncReceipts;
            summary.backlogLimited ||= result.backlogLimited;
          } catch {
            summary.failed += 1;
            await database
              .update(taskSyncRetention)
              .set({ nextRunAt: new Date(now.getTime() + FAILURE_RETRY_MS), updatedAt: now })
              .where(eq(taskSyncRetention.ownerId, ownerId))
              .catch(() => undefined);
          }
        }
      }

      const pending = await database
        .select({ ownerId: taskSyncRetention.ownerId })
        .from(taskSyncRetention)
        .where(lte(taskSyncRetention.nextRunAt, now))
        .orderBy(asc(taskSyncRetention.nextRunAt), asc(taskSyncRetention.ownerId))
        .limit(PENDING_OWNER_COUNT_LIMIT);
      summary.pendingOwners = pending.length;
      summary.healthy = summary.failed === 0;
      return summary;
    }
  };
}

export type TaskSyncRetentionRepository = ReturnType<typeof createTaskSyncRetentionRepository>;
