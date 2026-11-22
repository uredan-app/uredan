import { randomUUID } from "node:crypto";

import { and, asc, eq, getTableColumns, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  advancedEntityVersionSchema,
  persistTaskReminderInputSchema,
  type PersistTaskReminderInput
} from "../advanced-task-inputs";
import { getDb } from "../client";
import { taskReminders, type TaskReminder } from "../schema";
import {
  AdvancedEntityConflictError,
  AdvancedEntityVersionConflictError,
  bumpOwnedTaskVersion,
  requireOwnedTask
} from "./advanced-task-helpers";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

const deliveryInputSchema = z
  .object({
    scheduleVersion: advancedEntityVersionSchema,
    claimToken: z.uuid(),
    deliveryKey: z.string().min(16).max(256),
    deliveredAt: z.date()
  })
  .strict();

const releaseDeliveryClaimInputSchema = z
  .object({
    scheduleVersion: advancedEntityVersionSchema,
    claimToken: z.uuid(),
    nextAttemptAt: z.date().nullable()
  })
  .strict();

function reminderView(reminder: TaskReminder): TaskReminder {
  return {
    ...reminder,
    localTime: reminder.localTime.slice(0, 5)
  };
}

const taskReminderColumns = getTableColumns(taskReminders);

export type ReconcileReadOnlyReminder = (
  reminder: TaskReminder,
  now: Date
) => PersistTaskReminderInput;

export function createTaskReminderRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>,
  { onScheduled }: { onScheduled?: (dueAt: Date) => void } = {}
) {
  return {
    async getById(ownerId: string, reminderId: string): Promise<TaskReminder | null> {
      const [reminder] = await database
        .select()
        .from(taskReminders)
        .where(and(eq(taskReminders.ownerId, ownerId), eq(taskReminders.id, reminderId)))
        .limit(1);
      return reminder ? reminderView(reminder) : null;
    },

    async getForTask(
      ownerId: string,
      taskId: string,
      options: { forUpdate?: boolean } = {}
    ): Promise<TaskReminder | null> {
      let query = database
        .select()
        .from(taskReminders)
        .where(and(eq(taskReminders.ownerId, ownerId), eq(taskReminders.taskId, taskId)));
      if (options.forUpdate) query = query.for("update") as typeof query;
      const [reminder] = await query.limit(1);
      return reminder ? reminderView(reminder) : null;
    },

    async listForTasks(ownerId: string, taskIds: readonly string[]): Promise<TaskReminder[]> {
      const uniqueTaskIds = [...new Set(taskIds)].map((taskId) => z.uuid().parse(taskId));
      if (uniqueTaskIds.length === 0) return [];
      const reminders = await database
        .select()
        .from(taskReminders)
        .where(
          and(
            eq(taskReminders.ownerId, z.uuid().parse(ownerId)),
            inArray(taskReminders.taskId, uniqueTaskIds),
            inArray(taskReminders.status, ["scheduled", "suspended"])
          )
        )
        .orderBy(asc(taskReminders.taskId));
      return reminders.map(reminderView);
    },

    async listDue(ownerId: string, through: Date, limit = 100): Promise<TaskReminder[]> {
      const parsedLimit = z.number().int().min(1).max(500).parse(limit);
      const reminders = await database
        .select()
        .from(taskReminders)
        .where(
          and(
            eq(taskReminders.ownerId, ownerId),
            eq(taskReminders.status, "scheduled"),
            lte(taskReminders.resolvedAt, z.date().parse(through))
          )
        )
        .orderBy(asc(taskReminders.resolvedAt), asc(taskReminders.id))
        .limit(parsedLimit);
      return reminders.map(reminderView);
    },

    async reconcileReadOnly(
      ownerId: string,
      nowValue: Date,
      transition: ReconcileReadOnlyReminder,
      options: { limit?: number } = {}
    ): Promise<{ resumed: number; expired: number; remaining: boolean }> {
      const now = z.date().parse(nowValue);
      const limit = z
        .number()
        .int()
        .min(1)
        .max(100)
        .parse(options.limit ?? 25);
      const [candidate] = await database
        .select({ id: taskReminders.id })
        .from(taskReminders)
        .where(
          and(
            eq(taskReminders.ownerId, z.uuid().parse(ownerId)),
            eq(taskReminders.status, "suspended"),
            eq(taskReminders.suspensionReason, "read_only")
          )
        )
        .limit(1);
      if (!candidate) return { resumed: 0, expired: 0, remaining: false };

      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const suspended = await transaction
          .select()
          .from(taskReminders)
          .where(
            and(
              eq(taskReminders.ownerId, ownerId),
              eq(taskReminders.status, "suspended"),
              eq(taskReminders.suspensionReason, "read_only")
            )
          )
          .orderBy(asc(taskReminders.resolvedAt), asc(taskReminders.id))
          .limit(limit)
          .for("update");
        let resumed = 0;
        let expired = 0;
        for (const reminder of suspended) {
          const past = reminder.resolvedAt <= now;
          const next = persistTaskReminderInputSchema.parse(
            transition(reminderView(reminder), now)
          );
          if (
            next.id !== reminder.id ||
            next.taskId !== reminder.taskId ||
            next.version !== reminder.version + 1 ||
            next.scheduleVersion !== next.version ||
            next.localDate !== reminder.localDate ||
            next.localTime !== reminder.localTime.slice(0, 5) ||
            next.timezone !== reminder.timezone ||
            next.scheduleKind !== (reminder.scheduleKind ?? "exact") ||
            next.dueOffsetMinutes !== reminder.dueOffsetMinutes ||
            next.plannedStartOffsetMinutes !== reminder.plannedStartOffsetMinutes ||
            next.resolvedAt.getTime() !== reminder.resolvedAt.getTime() ||
            (past
              ? next.status !== "cancelled" || next.cancellationReason !== "expired"
              : next.status !== "scheduled" || next.cancellationReason !== null) ||
            next.deliveredAt !== null ||
            next.suspensionReason !== null
          ) {
            throw new AdvancedEntityConflictError(
              "The read-only reminder reconciliation transition is invalid."
            );
          }
          const [updated] = await transaction
            .update(taskReminders)
            .set({
              version: next.version,
              scheduleVersion: next.scheduleVersion,
              localDate: next.localDate,
              localTime: next.localTime,
              timezone: next.timezone,
              scheduleKind: next.scheduleKind,
              dueOffsetMinutes: next.dueOffsetMinutes,
              plannedStartOffsetMinutes: next.plannedStartOffsetMinutes,
              resolvedAt: next.resolvedAt,
              resolution: next.resolution,
              status: next.status,
              deliveryKey: next.deliveryKey,
              deliveredAt: next.deliveredAt,
              suspensionReason: next.suspensionReason,
              cancellationReason: next.cancellationReason,
              deliveryClaimedAt: null,
              deliveryClaimToken: null,
              deliveryAttempts: 0,
              nextDeliveryAttemptAt: null,
              updatedAt: now
            })
            .where(
              and(
                eq(taskReminders.ownerId, ownerId),
                eq(taskReminders.id, reminder.id),
                eq(taskReminders.status, "suspended"),
                eq(taskReminders.suspensionReason, "read_only"),
                eq(taskReminders.version, reminder.version)
              )
            )
            .returning({ id: taskReminders.id });
          if (!updated) {
            throw new AdvancedEntityConflictError(
              "A suspended reminder changed during entitlement reconciliation."
            );
          }
          await bumpOwnedTaskVersion(transaction, ownerId, reminder.taskId, undefined, {
            activeOnly: false
          });
          if (past) expired += 1;
          else {
            resumed += 1;
            onScheduled?.(next.resolvedAt);
          }
        }
        const [remaining] = await transaction
          .select({ id: taskReminders.id })
          .from(taskReminders)
          .where(
            and(
              eq(taskReminders.ownerId, ownerId),
              eq(taskReminders.status, "suspended"),
              eq(taskReminders.suspensionReason, "read_only")
            )
          )
          .limit(1);
        return { resumed, expired, remaining: remaining !== undefined };
      });
    },

    // Internal cross-owner delivery inventory, with the same scope as claimDue.
    async listUpcomingDeliveryTimes(after: Date, through: Date): Promise<Date[]> {
      const dueAt =
        sql<Date>`greatest(${taskReminders.resolvedAt}, ${taskReminders.nextDeliveryAttemptAt})`.mapWith(
          taskReminders.resolvedAt
        );
      const rows = await database
        .selectDistinct({ dueAt })
        .from(taskReminders)
        .where(
          and(
            eq(taskReminders.status, "scheduled"),
            lte(taskReminders.resolvedAt, through),
            sql`${dueAt} > ${after.toISOString()}`,
            sql`${dueAt} <= ${through.toISOString()}`
          )
        )
        .orderBy(dueAt)
        .limit(100);
      return rows.map((row) => row.dueAt);
    },

    async claimDue(
      throughValue: Date,
      options: {
        limit?: number;
        claimedAt?: Date;
        leaseMs?: number;
      } = {}
    ): Promise<TaskReminder[]> {
      const through = z.date().parse(throughValue);
      const limit = z
        .number()
        .int()
        .min(1)
        .max(100)
        .parse(options.limit ?? 50);
      const claimedAt = z.date().parse(options.claimedAt ?? new Date());
      const leaseMs = z
        .number()
        .int()
        .min(30_000)
        .max(30 * 60_000)
        .parse(options.leaseMs ?? 5 * 60_000);
      const leaseExpiredAt = new Date(claimedAt.getTime() - leaseMs);

      return database.transaction(
        async (transaction) => {
          const eligible = and(
            eq(taskReminders.status, "scheduled"),
            lte(taskReminders.resolvedAt, through),
            or(
              isNull(taskReminders.nextDeliveryAttemptAt),
              lte(taskReminders.nextDeliveryAttemptAt, claimedAt)
            ),
            or(
              isNull(taskReminders.deliveryClaimedAt),
              lte(taskReminders.deliveryClaimedAt, leaseExpiredAt)
            )
          );
          const ownerRank = sql<number>`row_number() over (
            partition by ${taskReminders.ownerId}
            order by ${taskReminders.resolvedAt}, ${taskReminders.id}
          )`.as("owner_rank");
          const rankedDueReminders = transaction.$with("ranked_due_reminders").as(
            transaction
              .select({
                id: taskReminders.id,
                ownerRank,
                resolvedAt: taskReminders.resolvedAt
              })
              .from(taskReminders)
              .where(eligible)
          );
          const fairCandidates = await transaction
            .with(rankedDueReminders)
            .select(taskReminderColumns)
            .from(taskReminders)
            .innerJoin(rankedDueReminders, eq(rankedDueReminders.id, taskReminders.id))
            .where(eq(rankedDueReminders.ownerRank, 1))
            .orderBy(asc(rankedDueReminders.resolvedAt), asc(taskReminders.id))
            .limit(limit)
            .for("update", { of: taskReminders, skipLocked: true });

          const claimed: TaskReminder[] = [];
          async function claim(candidates: TaskReminder[]) {
            for (const candidate of candidates) {
              const claimToken = randomUUID();
              const [updated] = await transaction
                .update(taskReminders)
                .set({
                  deliveryClaimedAt: claimedAt,
                  deliveryClaimToken: claimToken,
                  deliveryAttempts: (candidate.deliveryAttempts ?? 0) + 1,
                  nextDeliveryAttemptAt: null,
                  updatedAt: claimedAt
                })
                .where(
                  and(
                    eq(taskReminders.id, candidate.id),
                    eq(taskReminders.ownerId, candidate.ownerId),
                    eq(taskReminders.status, "scheduled"),
                    eq(taskReminders.scheduleVersion, candidate.scheduleVersion),
                    lte(taskReminders.resolvedAt, through),
                    or(
                      isNull(taskReminders.nextDeliveryAttemptAt),
                      lte(taskReminders.nextDeliveryAttemptAt, claimedAt)
                    ),
                    or(
                      isNull(taskReminders.deliveryClaimedAt),
                      lte(taskReminders.deliveryClaimedAt, leaseExpiredAt)
                    )
                  )
                )
                .returning();
              if (updated) claimed.push(reminderView(updated));
            }
          }

          await claim(fairCandidates);
          const remaining = limit - claimed.length;
          if (remaining <= 0) return claimed;

          const capacityCandidates = await transaction
            .select()
            .from(taskReminders)
            .where(eligible)
            .orderBy(asc(taskReminders.resolvedAt), asc(taskReminders.id))
            .limit(remaining)
            .for("update", { skipLocked: true });
          await claim(capacityCandidates);
          return claimed;
        },
        {
          isolationLevel: "serializable",
          accessMode: "read write"
        }
      );
    },

    async releaseDeliveryClaim(
      ownerId: string,
      reminderId: string,
      inputValue: z.input<typeof releaseDeliveryClaimInputSchema>
    ): Promise<boolean> {
      const input = releaseDeliveryClaimInputSchema.parse(inputValue);
      const [updated] = await database
        .update(taskReminders)
        .set({
          deliveryClaimedAt: null,
          deliveryClaimToken: null,
          nextDeliveryAttemptAt: input.nextAttemptAt,
          updatedAt: new Date()
        })
        .where(
          and(
            eq(taskReminders.ownerId, ownerId),
            eq(taskReminders.id, reminderId),
            eq(taskReminders.status, "scheduled"),
            eq(taskReminders.scheduleVersion, input.scheduleVersion),
            eq(taskReminders.deliveryClaimToken, input.claimToken)
          )
        )
        .returning({ id: taskReminders.id });
      if (updated && input.nextAttemptAt) onScheduled?.(input.nextAttemptAt);
      return Boolean(updated);
    },

    async save(
      ownerId: string,
      inputValue: PersistTaskReminderInput,
      expectedVersion: number | null,
      options: { claimToken?: string } = {}
    ): Promise<TaskReminder> {
      const input = persistTaskReminderInputSchema.parse(inputValue);
      const expected = z.number().int().positive().nullable().parse(expectedVersion);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        await requireOwnedTask(transaction, ownerId, input.taskId, {
          forUpdate: true
        });
        const [current] = await transaction
          .select()
          .from(taskReminders)
          .where(and(eq(taskReminders.ownerId, ownerId), eq(taskReminders.taskId, input.taskId)))
          .for("update")
          .limit(1);

        if (!current) {
          if (expected !== null || input.version !== 1) {
            throw new AdvancedEntityConflictError("A new reminder must begin at version one.");
          }
          const [created] = await transaction
            .insert(taskReminders)
            .values({ ...input, ownerId })
            .returning();
          if (!created) {
            throw new AdvancedEntityConflictError("The reminder could not be created.");
          }
          await bumpOwnedTaskVersion(transaction, ownerId, input.taskId, undefined, {
            activeOnly: false
          });
          if (created.status === "scheduled") onScheduled?.(created.resolvedAt);
          return reminderView(created);
        }

        if (expected === null || current.id !== input.id || current.version !== expected) {
          throw new AdvancedEntityVersionConflictError("reminder", expected ?? 0, current.version);
        }
        if (input.version !== current.version + 1) {
          throw new AdvancedEntityConflictError(
            "The persisted reminder must advance exactly one version."
          );
        }
        const [updated] = await transaction
          .update(taskReminders)
          .set({
            version: input.version,
            scheduleVersion: input.scheduleVersion,
            localDate: input.localDate,
            localTime: input.localTime,
            timezone: input.timezone,
            scheduleKind: input.scheduleKind,
            dueOffsetMinutes: input.dueOffsetMinutes,
            plannedStartOffsetMinutes: input.plannedStartOffsetMinutes,
            resolvedAt: input.resolvedAt,
            resolution: input.resolution,
            status: input.status,
            deliveryKey: input.deliveryKey,
            deliveredAt: input.deliveredAt,
            suspensionReason: input.suspensionReason,
            cancellationReason: input.cancellationReason,
            deliveryClaimedAt: null,
            deliveryClaimToken: null,
            deliveryAttempts: 0,
            nextDeliveryAttemptAt: null,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskReminders.ownerId, ownerId),
              eq(taskReminders.id, input.id),
              eq(taskReminders.taskId, input.taskId),
              eq(taskReminders.version, expected),
              options.claimToken
                ? eq(taskReminders.deliveryClaimToken, z.uuid().parse(options.claimToken))
                : undefined
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The reminder changed while being saved.");
        }
        await bumpOwnedTaskVersion(transaction, ownerId, input.taskId, undefined, {
          activeOnly: false
        });
        if (updated.status === "scheduled") onScheduled?.(updated.resolvedAt);
        return reminderView(updated);
      });
    },

    async recordDelivery(
      ownerId: string,
      reminderId: string,
      inputValue: z.input<typeof deliveryInputSchema>
    ): Promise<{ reminder: TaskReminder; replayed: boolean }> {
      const input = deliveryInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const [current] = await transaction
          .select()
          .from(taskReminders)
          .where(and(eq(taskReminders.ownerId, ownerId), eq(taskReminders.id, reminderId)))
          .for("update")
          .limit(1);
        if (!current) throw new AdvancedEntityConflictError("The reminder was not found.");
        if (
          current.status === "delivered" &&
          current.scheduleVersion === input.scheduleVersion &&
          current.deliveryKey === input.deliveryKey
        ) {
          return { reminder: reminderView(current), replayed: true };
        }
        if (
          current.status !== "scheduled" ||
          current.scheduleVersion !== input.scheduleVersion ||
          current.deliveryKey !== input.deliveryKey
        ) {
          throw new AdvancedEntityConflictError("The reminder delivery claim is stale.");
        }
        const [delivered] = await transaction
          .update(taskReminders)
          .set({
            status: "delivered",
            deliveredAt: input.deliveredAt,
            deliveryClaimedAt: null,
            deliveryClaimToken: null,
            nextDeliveryAttemptAt: null,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskReminders.ownerId, ownerId),
              eq(taskReminders.id, reminderId),
              eq(taskReminders.status, "scheduled"),
              eq(taskReminders.scheduleVersion, input.scheduleVersion),
              eq(taskReminders.deliveryKey, input.deliveryKey),
              eq(taskReminders.deliveryClaimToken, input.claimToken)
            )
          )
          .returning();
        if (!delivered) {
          throw new AdvancedEntityConflictError("The reminder changed during delivery.");
        }
        await bumpOwnedTaskVersion(transaction, ownerId, current.taskId, undefined, {
          activeOnly: false
        });
        return { reminder: reminderView(delivered), replayed: false };
      });
    }
  };
}

export type TaskReminderRepository = ReturnType<typeof createTaskReminderRepository>;
