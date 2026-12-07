import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { calendarDayDistance, calendarWeekStart } from "../date";
import { positionKeyFromLegacySortKey } from "../position";
import {
  profiles,
  dailyPlanningSessions,
  taskRecurrenceSeries,
  taskReminders,
  taskTrash,
  tasks,
  type Profile
} from "../schema";
import {
  allocateOwnerTaskRevision,
  lockTaskSyncOwner,
  PLANNER_PREFERENCES_ENTITY_ID,
  recordOwnerEntityWrite,
  recordOwnerTaskChanges
} from "../task-sync";
import { backlogWeekStartSchema } from "../task-inputs";
import { ianaTimezoneSchema } from "../timezone";
import { bumpOwnedTaskVersion } from "./advanced-task-helpers";
import { SORT_KEY_STEP } from "./task-helpers";

export interface EnsureProfileInput {
  userId: string;
  timezone?: string;
  locale?: string;
  now?: Date;
}

export interface ProfilePreferences {
  timezone?: string;
  locale?: string;
  colorMode?: string;
  visualTheme?: string;
  workingHoursStartMinutes?: number;
  workingHoursEndMinutes?: number;
  planningIncrementMinutes?: number;
  dailyCapacityMinutes?: number;
  automaticDurationEnabled?: boolean;
}

export type DailyPlanningStep = "review" | "choose" | "estimate" | "balance" | "order";

export type ReminderTimezoneResolution = {
  instant: Date;
  resolution: "exact" | "first_valid_after_gap" | "earlier_ambiguous";
};

export type ReminderTimezoneResolver = (input: {
  localDate: string;
  localTime: string;
  timezone: string;
}) => ReminderTimezoneResolution;

export function createProfileRepository(database: Database = getDb()) {
  return {
    async ensure(input: EnsureProfileInput): Promise<Profile> {
      const now = input.now ?? new Date();
      const requestedTimezone =
        input.timezone === undefined ? undefined : ianaTimezoneSchema.safeParse(input.timezone);
      const timezone = requestedTimezone?.success ? requestedTimezone.data : "UTC";
      const updatedProfile = {
        updatedAt: now,
        ...(input.locale ? { locale: input.locale } : {})
      };
      await database
        .insert(profiles)
        .values({
          userId: input.userId,
          timezone,
          locale: input.locale ?? "en",
          createdAt: now,
          updatedAt: now
        })
        .onConflictDoUpdate({
          target: profiles.userId,
          set: updatedProfile
        });

      const [profile] = await database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, input.userId))
        .limit(1);

      if (!profile) {
        throw new Error("Profile initialization did not return a profile.");
      }

      return profile;
    },

    async get(userId: string): Promise<Profile | null> {
      const [profile] = await database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .limit(1);

      return profile ?? null;
    },

    async getWeeklyReviewCompletion(userId: string): Promise<string | null> {
      const [profile] = await database
        .select({
          completedWeekStart: profiles.weeklyReviewCompletedWeekStart
        })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .limit(1);

      if (!profile) {
        throw new Error(`Profile ${userId} was not found.`);
      }
      return profile.completedWeekStart;
    },

    async completeWeeklyReview(userId: string, weekStart: string): Promise<string> {
      const completedWeekStart = backlogWeekStartSchema.parse(weekStart);

      const [profile] = await database
        .update(profiles)
        .set({
          weeklyReviewCompletedWeekStart: completedWeekStart,
          updatedAt: new Date()
        })
        .where(eq(profiles.userId, userId))
        .returning({
          completedWeekStart: profiles.weeklyReviewCompletedWeekStart
        });

      if (!profile?.completedWeekStart) {
        throw new Error(`Profile ${userId} was not found.`);
      }
      return profile.completedWeekStart;
    },

    async getDailyPlanningSession(userId: string, localDate: string) {
      const [session] = await database
        .select()
        .from(dailyPlanningSessions)
        .where(
          and(
            eq(dailyPlanningSessions.ownerId, userId),
            eq(dailyPlanningSessions.localDate, localDate)
          )
        )
        .limit(1);
      return session ?? null;
    },

    async saveDailyPlanningSession(
      userId: string,
      localDate: string,
      input: {
        currentStep: DailyPlanningStep;
        completed: boolean;
        expectedVersion?: number;
        now?: Date;
      }
    ) {
      const now = input.now ?? new Date();
      return database.transaction(
        async (transaction) => {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`${userId}:${localDate}`}, 0))`
          );
          const [current] = await transaction
            .select()
            .from(dailyPlanningSessions)
            .where(
              and(
                eq(dailyPlanningSessions.ownerId, userId),
                eq(dailyPlanningSessions.localDate, localDate)
              )
            )
            .for("update")
            .limit(1);

          if (!current) {
            if (input.expectedVersion !== undefined) return null;
            const [created] = await transaction
              .insert(dailyPlanningSessions)
              .values({
                ownerId: userId,
                localDate,
                currentStep: input.currentStep,
                completedAt: input.completed ? now : null,
                createdAt: now,
                updatedAt: now
              })
              .returning();
            if (!created) throw new Error("Daily planning state was not created.");
            return created;
          }

          if (input.expectedVersion === undefined) return current;
          if (current.completedAt) {
            return input.completed ? current : null;
          }
          if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
            return null;
          }
          if (!input.completed && current.currentStep === input.currentStep) return current;

          const [updated] = await transaction
            .update(dailyPlanningSessions)
            .set({
              currentStep: input.currentStep,
              completedAt: input.completed ? now : null,
              version: current.version + 1,
              updatedAt: now
            })
            .where(
              and(
                eq(dailyPlanningSessions.ownerId, userId),
                eq(dailyPlanningSessions.localDate, localDate),
                eq(dailyPlanningSessions.version, current.version)
              )
            )
            .returning();
          return updated ?? null;
        },
        {
          isolationLevel: "serializable",
          accessMode: "read write"
        }
      );
    },

    async updatePreferences(userId: string, preferences: ProfilePreferences): Promise<Profile> {
      const timezone =
        preferences.timezone === undefined
          ? undefined
          : ianaTimezoneSchema.parse(preferences.timezone);
      if (
        timezone === undefined &&
        !preferences.locale &&
        preferences.colorMode === undefined &&
        preferences.visualTheme === undefined &&
        preferences.workingHoursStartMinutes === undefined &&
        preferences.workingHoursEndMinutes === undefined &&
        preferences.planningIncrementMinutes === undefined &&
        preferences.dailyCapacityMinutes === undefined &&
        preferences.automaticDurationEnabled === undefined
      ) {
        const [current] = await database
          .select()
          .from(profiles)
          .where(eq(profiles.userId, userId))
          .limit(1);
        if (!current) {
          throw new Error(`Profile ${userId} was not found.`);
        }
        return current;
      }

      const planningPreferenceChanged =
        preferences.workingHoursStartMinutes !== undefined ||
        preferences.workingHoursEndMinutes !== undefined ||
        preferences.planningIncrementMinutes !== undefined ||
        preferences.dailyCapacityMinutes !== undefined;
      const writeProfile = (writer: Database) =>
        writer
          .update(profiles)
          .set({
            ...(timezone === undefined ? {} : { timezone }),
            ...(preferences.locale ? { locale: preferences.locale } : {}),
            ...(preferences.colorMode === undefined ? {} : { colorMode: preferences.colorMode }),
            ...(preferences.visualTheme === undefined
              ? {}
              : { visualTheme: preferences.visualTheme }),
            ...(preferences.workingHoursStartMinutes === undefined
              ? {}
              : { workingHoursStartMinutes: preferences.workingHoursStartMinutes }),
            ...(preferences.workingHoursEndMinutes === undefined
              ? {}
              : { workingHoursEndMinutes: preferences.workingHoursEndMinutes }),
            ...(preferences.planningIncrementMinutes === undefined
              ? {}
              : { planningIncrementMinutes: preferences.planningIncrementMinutes }),
            ...(preferences.dailyCapacityMinutes === undefined
              ? {}
              : { dailyCapacityMinutes: preferences.dailyCapacityMinutes }),
            ...(preferences.automaticDurationEnabled === undefined
              ? {}
              : { automaticDurationEnabled: preferences.automaticDurationEnabled }),
            updatedAt: new Date()
          })
          .where(eq(profiles.userId, userId))
          .returning();
      // Planning preferences are a replicated entity (ADR 0055, decision D4):
      // changing one records an owner revision under the owner lock.
      const [profile] = planningPreferenceChanged
        ? await database.transaction(
            async (transaction) => {
              await lockTaskSyncOwner(transaction, userId);
              const updated = await writeProfile(transaction as unknown as Database);
              if (updated.length > 0) {
                await recordOwnerEntityWrite(transaction, userId, [
                  {
                    entityKind: "planner-preferences",
                    entityId: PLANNER_PREFERENCES_ENTITY_ID,
                    changeKind: "upsert"
                  }
                ]);
              }
              return updated;
            },
            { isolationLevel: "read committed", accessMode: "read write" }
          )
        : await writeProfile(database);

      if (!profile) {
        throw new Error(`Profile ${userId} was not found.`);
      }

      return profile;
    },

    async getPlannerQuickLinks(userId: string): Promise<unknown | null> {
      const [profile] = await database
        .select({ plannerQuickLinks: profiles.plannerQuickLinks })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .limit(1);

      if (!profile) {
        throw new Error(`Profile ${userId} was not found.`);
      }
      return profile.plannerQuickLinks;
    },

    async updatePlannerQuickLinks(
      userId: string,
      preference: unknown,
      options: { initializeOnly?: boolean } = {}
    ): Promise<unknown> {
      const [updated] = await database
        .update(profiles)
        .set({ plannerQuickLinks: preference, updatedAt: new Date() })
        .where(
          options.initializeOnly
            ? and(eq(profiles.userId, userId), isNull(profiles.plannerQuickLinks))
            : eq(profiles.userId, userId)
        )
        .returning({ plannerQuickLinks: profiles.plannerQuickLinks });

      if (updated?.plannerQuickLinks !== null && updated?.plannerQuickLinks !== undefined) {
        return updated.plannerQuickLinks;
      }
      if (options.initializeOnly) {
        const [current] = await database
          .select({ plannerQuickLinks: profiles.plannerQuickLinks })
          .from(profiles)
          .where(eq(profiles.userId, userId))
          .limit(1);
        if (current?.plannerQuickLinks !== null && current?.plannerQuickLinks !== undefined) {
          return current.plannerQuickLinks;
        }
      }
      throw new Error(`Profile ${userId} was not found.`);
    },

    async updateTimezoneAndSchedules(
      userId: string,
      timezoneValue: string,
      resolveReminder: ReminderTimezoneResolver,
      signalScheduled?: (transaction: Pick<Database, "execute">, dueAt: Date) => Promise<void>
    ): Promise<{
      profile: Profile;
      updatedReminders: number;
      updatedRecurrenceSeries: number;
    }> {
      const timezone = ianaTimezoneSchema.parse(timezoneValue);
      return database.transaction(
        async (transaction) => {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${userId}::text, 0))`
          );
          const [currentProfile] = await transaction
            .select()
            .from(profiles)
            .where(eq(profiles.userId, userId))
            .for("update")
            .limit(1);
          if (!currentProfile) throw new Error(`Profile ${userId} was not found.`);
          if (currentProfile.timezone === timezone) {
            return {
              profile: currentProfile,
              updatedReminders: 0,
              updatedRecurrenceSeries: 0
            };
          }
          const reminders = await transaction
            .select()
            .from(taskReminders)
            .where(
              and(
                eq(taskReminders.ownerId, userId),
                inArray(taskReminders.status, ["scheduled", "suspended"])
              )
            )
            .for("update");

          let updatedReminders = 0;
          let firstScheduledAt: Date | undefined;
          for (const reminder of reminders) {
            const resolved = resolveReminder({
              localDate: reminder.localDate,
              localTime: reminder.localTime.slice(0, 5),
              timezone
            });
            const nextVersion = reminder.version + 1;
            const [updated] = await transaction
              .update(taskReminders)
              .set({
                timezone,
                resolvedAt: resolved.instant,
                resolution: resolved.resolution,
                version: nextVersion,
                scheduleVersion: nextVersion,
                deliveryKey: `${reminder.id}:v${nextVersion}`,
                deliveryClaimedAt: null,
                deliveryClaimToken: null,
                deliveryAttempts: 0,
                nextDeliveryAttemptAt: null,
                updatedAt: new Date()
              })
              .where(
                and(
                  eq(taskReminders.ownerId, userId),
                  eq(taskReminders.id, reminder.id),
                  eq(taskReminders.version, reminder.version)
                )
              )
              .returning({ id: taskReminders.id });
            if (!updated) throw new Error("A reminder changed during the timezone update.");
            await bumpOwnedTaskVersion(transaction, userId, reminder.taskId, undefined, {
              activeOnly: false
            });
            updatedReminders += 1;
            if (
              reminder.status === "scheduled" &&
              (!firstScheduledAt || resolved.instant < firstScheduledAt)
            ) {
              firstScheduledAt = resolved.instant;
            }
          }

          const updatedSeries = await transaction
            .update(taskRecurrenceSeries)
            .set({
              timezone,
              version: sql`${taskRecurrenceSeries.version} + 1`,
              updatedAt: new Date()
            })
            .where(
              and(
                eq(taskRecurrenceSeries.ownerId, userId),
                inArray(taskRecurrenceSeries.status, ["active", "paused"])
              )
            )
            .returning({ id: taskRecurrenceSeries.id });

          const [profile] = await transaction
            .update(profiles)
            .set({ timezone, updatedAt: new Date() })
            .where(eq(profiles.userId, userId))
            .returning();
          if (!profile) throw new Error(`Profile ${userId} was not found.`);
          if (firstScheduledAt) await signalScheduled?.(transaction, firstScheduledAt);
          return {
            profile,
            updatedReminders,
            updatedRecurrenceSeries: updatedSeries.length
          };
        },
        {
          // The owner advisory lock is the serialization boundary, shared with
          // every task, reminder, and recurrence writer. Bumping a reminder's
          // task allocates an owner revision, which is only correct under READ
          // COMMITTED: a SERIALIZABLE snapshot is taken before the lock is
          // granted and could miss the previous holder's revision (ADR 0055 D2).
          isolationLevel: "read committed",
          accessMode: "read write"
        }
      );
    },

    /**
     * Atomically claims the owner's local date and rolls every overdue,
     * incomplete task forward. Concurrent requests can only claim a date once.
     *
     * Every planner request calls this, and the date is almost always claimed
     * already, so a lock-free read answers that case before any transaction.
     * The checkpoint only moves forward, so a stale read can only send a
     * request into the locked claim below, which stays authoritative.
     */
    async rolloverIncompleteTasks(
      userId: string,
      today: string,
      now = new Date()
    ): Promise<number> {
      const [checkpoint] = await database
        .select({ rolloverCheckpoint: profiles.rolloverCheckpoint })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .limit(1);
      if (checkpoint?.rolloverCheckpoint && checkpoint.rolloverCheckpoint >= today) return 0;

      return database.transaction(
        async (transaction) => {
          // The owner lock orders this claim with every task writer (ADR 0010).
          await lockTaskSyncOwner(transaction, userId);
          const [claimedProfile] = await transaction
            .update(profiles)
            .set({
              rolloverCheckpoint: today,
              updatedAt: now
            })
            .where(
              and(
                eq(profiles.userId, userId),
                or(isNull(profiles.rolloverCheckpoint), lt(profiles.rolloverCheckpoint, today))
              )
            )
            .returning({ userId: profiles.userId });
          if (!claimedProfile) return 0;

          const currentWeekStart = calendarWeekStart(today);
          const overdueTasks = await transaction
            .select()
            .from(tasks)
            .where(
              and(
                eq(tasks.ownerId, userId),
                isNull(tasks.completedAt),
                or(lt(tasks.plannedDate, today), lt(tasks.backlogWeekStart, currentWeekStart)),
                sql`not exists (
                  select 1
                  from ${taskTrash}
                  where ${taskTrash.taskId} = ${tasks.id}
                    and ${taskTrash.ownerId} = ${userId}
                )`
              )
            )
            .orderBy(
              asc(tasks.plannedDate),
              asc(tasks.backlogWeekStart),
              asc(tasks.sortKey),
              asc(tasks.positionKey),
              asc(tasks.createdAt),
              asc(tasks.id)
            )
            .for("update");
          if (overdueTasks.length === 0) return 0;

          const plannedOverdueTasks = overdueTasks.filter((task) => task.plannedDate !== null);
          const backlogOverdueTasks = overdueTasks.filter(
            (task) => task.plannedDate === null && task.backlogWeekStart !== null
          );
          const activeTaskCondition = sql`not exists (
            select 1
            from ${taskTrash}
            where ${taskTrash.taskId} = ${tasks.id}
              and ${taskTrash.ownerId} = ${userId}
          )`;
          const [[firstTodayTask], [firstCurrentBacklogTask]] = await Promise.all([
            transaction
              .select({ sortKey: tasks.sortKey })
              .from(tasks)
              .where(
                and(
                  eq(tasks.ownerId, userId),
                  eq(tasks.plannedDate, today),
                  isNull(tasks.backlogWeekStart),
                  activeTaskCondition
                )
              )
              .orderBy(asc(tasks.sortKey), asc(tasks.positionKey), asc(tasks.id))
              .limit(1),
            transaction
              .select({ sortKey: tasks.sortKey })
              .from(tasks)
              .where(
                and(
                  eq(tasks.ownerId, userId),
                  isNull(tasks.plannedDate),
                  eq(tasks.backlogWeekStart, currentWeekStart),
                  activeTaskCondition
                )
              )
              .orderBy(asc(tasks.sortKey), asc(tasks.positionKey), asc(tasks.id))
              .limit(1)
          ]);
          const plannedLeadingSortKey =
            (firstTodayTask?.sortKey ?? SORT_KEY_STEP) - plannedOverdueTasks.length * SORT_KEY_STEP;
          const backlogLeadingSortKey =
            (firstCurrentBacklogTask?.sortKey ?? SORT_KEY_STEP) -
            backlogOverdueTasks.length * SORT_KEY_STEP;
          const plannedIndexById = new Map(
            plannedOverdueTasks.map((task, index) => [task.id, index])
          );
          const backlogIndexById = new Map(
            backlogOverdueTasks.map((task, index) => [task.id, index])
          );

          const revision = await allocateOwnerTaskRevision(transaction, userId);
          const updatedTasks: { id: string; updatedAt: Date }[] = [];
          for (const task of overdueTasks) {
            if (task.plannedDate === null && task.backlogWeekStart === null) continue;
            const overdueDayCount =
              task.plannedDate === null ? 0 : calendarDayDistance(task.plannedDate, today);
            const overdueWeekCount =
              task.backlogWeekStart === null
                ? 0
                : Math.floor(calendarDayDistance(task.backlogWeekStart, currentWeekStart) / 7);
            const destinationIndex =
              task.plannedDate === null
                ? (backlogIndexById.get(task.id) ?? 0)
                : (plannedIndexById.get(task.id) ?? 0);
            const destinationSortKey =
              task.plannedDate === null
                ? backlogLeadingSortKey + destinationIndex * SORT_KEY_STEP
                : plannedLeadingSortKey + destinationIndex * SORT_KEY_STEP;
            const [updated] = await transaction
              .update(tasks)
              .set({
                rolloverCount: task.rolloverCount + overdueDayCount + overdueWeekCount,
                plannedDate: task.plannedDate === null ? null : today,
                backlogWeekStart: task.backlogWeekStart === null ? null : currentWeekStart,
                plannedStartMinutes: null,
                sortKey: destinationSortKey,
                positionKey: positionKeyFromLegacySortKey(destinationSortKey),
                revision,
                ...(task.version === undefined
                  ? {}
                  : { version: sql`coalesce(${tasks.version}, 0) + 1` }),
                updatedAt: now
              })
              .where(and(eq(tasks.ownerId, userId), eq(tasks.id, task.id)))
              .returning({ id: tasks.id, updatedAt: tasks.updatedAt });
            if (!updated) throw new Error("A task disappeared during rollover.");
            updatedTasks.push(updated);
          }

          await recordOwnerTaskChanges(
            transaction,
            userId,
            revision,
            updatedTasks.map((task) => ({
              taskId: task.id,
              changeKind: "upsert",
              changedAt: task.updatedAt
            })),
            now
          );
          return updatedTasks.length;
        },
        {
          isolationLevel: "read committed",
          accessMode: "read write"
        }
      );
    }
  };
}

export type ProfileRepository = ReturnType<typeof createProfileRepository>;
