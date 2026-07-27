import { eq, sql } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { profiles, type Profile } from "../schema";
import { ianaTimezoneSchema } from "../timezone";
import { createTrialWindow } from "../trial";

export interface EnsureProfileInput {
  userId: string;
  timezone?: string;
  locale?: string;
  now?: Date;
}

function resultRows(result: unknown): unknown[] {
  if (Array.isArray(result)) {
    return result;
  }

  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: unknown[] }).rows;
  }

  return [];
}

export function createProfileRepository(database: Database = getDb()) {
  return {
    async ensureWithTrial(input: EnsureProfileInput): Promise<Profile> {
      const now = input.now ?? new Date();
      const trial = createTrialWindow(now);
      const requestedTimezone =
        input.timezone === undefined ? undefined : ianaTimezoneSchema.safeParse(input.timezone);
      const timezone = requestedTimezone?.success ? requestedTimezone.data : "UTC";
      const updatedProfile = {
        trialStartedAt: sql`coalesce(${profiles.trialStartedAt}, excluded.trial_started_at)`,
        trialEndsAt: sql`coalesce(${profiles.trialEndsAt}, excluded.trial_ends_at)`,
        updatedAt: now,
        ...(input.locale ? { locale: input.locale } : {})
      };
      await database
        .insert(profiles)
        .values({
          userId: input.userId,
          timezone,
          locale: input.locale ?? "en",
          trialStartedAt: trial.startedAt,
          trialEndsAt: trial.endsAt,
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

    async updatePreferences(
      userId: string,
      preferences: { timezone?: string; locale?: string }
    ): Promise<Profile> {
      const timezone =
        preferences.timezone === undefined
          ? undefined
          : ianaTimezoneSchema.parse(preferences.timezone);
      if (timezone === undefined && !preferences.locale) {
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

      const [profile] = await database
        .update(profiles)
        .set({
          ...(timezone === undefined ? {} : { timezone }),
          ...(preferences.locale ? { locale: preferences.locale } : {}),
          updatedAt: new Date()
        })
        .where(eq(profiles.userId, userId))
        .returning();

      if (!profile) {
        throw new Error(`Profile ${userId} was not found.`);
      }

      return profile;
    },

    /**
     * Atomically claims the owner's local date and rolls every overdue,
     * incomplete task forward. Concurrent requests can only claim a date once.
     */
    async rolloverIncompleteTasks(
      userId: string,
      today: string,
      now = new Date()
    ): Promise<number> {
      const result = await database.execute(sql`
        with claimed_profile as (
          update profiles
          set rollover_checkpoint = ${today}::date,
              updated_at = ${now}
          where user_id = ${userId}
            and (
              rollover_checkpoint is null
              or rollover_checkpoint < ${today}::date
            )
          returning user_id
        )
        update tasks
        set rollover_count = rollover_count + (${today}::date - planned_date),
            planned_date = ${today}::date,
            updated_at = ${now}
        from claimed_profile
        where tasks.owner_id = claimed_profile.user_id
          and tasks.completed_at is null
          and tasks.planned_date < ${today}::date
        returning tasks.id
      `);

      return resultRows(result).length;
    }
  };
}

export type ProfileRepository = ReturnType<typeof createProfileRepository>;
