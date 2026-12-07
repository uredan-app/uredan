import type { Database } from "../src/client";
import { positionKeyFromLegacySortKey } from "../src/position";
import { profiles, tasks, type Profile, type Task } from "../src/schema";
import { createProfileRepository } from "../src/repositories/profiles";
import { describe, expect, it, vi } from "vitest";

const existingProfile: Profile = {
  userId: "5e2a64a5-1753-4743-a879-8c08635347bd",
  timezone: "Europe/Zagreb",
  locale: "en",
  colorMode: "dark",
  visualTheme: "ocean",
  workingHoursStartMinutes: null,
  workingHoursEndMinutes: null,
  planningIncrementMinutes: null,
  dailyCapacityMinutes: null,
  automaticDurationEnabled: true,
  plannerQuickLinks: null,
  trialStartedAt: new Date("2026-07-27T08:00:00.000Z"),
  trialEndsAt: new Date("2026-07-30T08:00:00.000Z"),
  rolloverCheckpoint: "2026-07-27",
  weeklyReviewCompletedWeekStart: null,
  createdAt: new Date("2026-07-27T08:00:00.000Z"),
  updatedAt: new Date("2026-07-27T08:00:00.000Z")
};

function queryChain(rows: unknown[]): object {
  const promise = Promise.resolve(rows);
  const chain = new Proxy(promise, {
    get(target, property, receiver) {
      if (property === "then") return target.then.bind(target);
      if (property === "limit") return () => promise;
      return () => receiver;
    }
  });
  return chain;
}

describe("profile preferences", () => {
  it("uses the requested timezone for an insert without overwriting an existing preference", async () => {
    let conflictSet: Record<string, unknown> | undefined;
    const onConflictDoUpdate = vi.fn((conflict: { set: Record<string, unknown> }) => {
      conflictSet = conflict.set;
      return Promise.resolve();
    });
    const values = vi.fn((_input: Record<string, unknown>) => ({ onConflictDoUpdate }));
    const database = {
      insert: vi.fn(() => ({ values })),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn().mockResolvedValue([existingProfile])
          }))
        }))
      }))
    } as unknown as Database;

    await createProfileRepository(database).ensure({
      userId: existingProfile.userId,
      timezone: "America/New_York",
      now: new Date("2026-07-28T08:00:00.000Z")
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        timezone: "America/New_York"
      })
    );
    expect(conflictSet).toBeDefined();
    expect(conflictSet).not.toHaveProperty("timezone");
    expect(values.mock.calls[0]?.[0]).not.toHaveProperty("trialStartedAt");
    expect(values.mock.calls[0]?.[0]).not.toHaveProperty("trialEndsAt");
    expect(conflictSet).not.toHaveProperty("trialStartedAt");
    expect(conflictSet).not.toHaveProperty("trialEndsAt");
  });

  it("falls back to UTC when an untrusted bootstrap timezone is invalid", async () => {
    const values = vi.fn(() => ({
      onConflictDoUpdate: vi.fn().mockResolvedValue(undefined)
    }));
    const database = {
      insert: vi.fn(() => ({ values })),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn().mockResolvedValue([{ ...existingProfile, timezone: "UTC" }])
          }))
        }))
      }))
    } as unknown as Database;

    await createProfileRepository(database).ensure({
      userId: existingProfile.userId,
      timezone: "GMT"
    });

    expect(values).toHaveBeenCalledWith(expect.objectContaining({ timezone: "UTC" }));
  });

  it("updates a canonical timezone without changing the rollover checkpoint", async () => {
    const returning = vi
      .fn()
      .mockResolvedValue([{ ...existingProfile, timezone: "America/New_York" }]);
    const where = vi.fn(() => ({ returning }));
    let profileUpdate: Record<string, unknown> | undefined;
    const set = vi.fn((update: Record<string, unknown>) => {
      profileUpdate = update;
      return { where };
    });
    const database = {
      update: vi.fn(() => ({ set }))
    } as unknown as Database;

    const profile = await createProfileRepository(database).updatePreferences(
      existingProfile.userId,
      { timezone: "US/Eastern" }
    );

    expect(profileUpdate).toBeDefined();
    expect(profileUpdate?.timezone).toBe("America/New_York");
    expect(profileUpdate).not.toHaveProperty("rolloverCheckpoint");
    expect(profile.rolloverCheckpoint).toBe("2026-07-27");
  });

  it("updates appearance fields without changing unrelated profile state", async () => {
    const returning = vi.fn().mockResolvedValue([
      {
        ...existingProfile,
        colorMode: "system",
        visualTheme: "time"
      }
    ]);
    const where = vi.fn(() => ({ returning }));
    let profileUpdate: Record<string, unknown> | undefined;
    const set = vi.fn((update: Record<string, unknown>) => {
      profileUpdate = update;
      return { where };
    });
    const database = {
      update: vi.fn(() => ({ set }))
    } as unknown as Database;

    const profile = await createProfileRepository(database).updatePreferences(
      existingProfile.userId,
      {
        colorMode: "system",
        visualTheme: "time"
      }
    );

    expect(profileUpdate).toMatchObject({
      colorMode: "system",
      visualTheme: "time"
    });
    expect(profileUpdate).not.toHaveProperty("timezone");
    expect(profileUpdate).not.toHaveProperty("locale");
    expect(profileUpdate).not.toHaveProperty("rolloverCheckpoint");
    expect(profile).toMatchObject({
      colorMode: "system",
      visualTheme: "time",
      rolloverCheckpoint: "2026-07-27"
    });
  });

  it("persists the owner automatic-duration preference without changing planning fields", async () => {
    const returning = vi.fn().mockResolvedValue([
      {
        ...existingProfile,
        automaticDurationEnabled: false
      }
    ]);
    const where = vi.fn(() => ({ returning }));
    let profileUpdate: Record<string, unknown> | undefined;
    const set = vi.fn((update: Record<string, unknown>) => {
      profileUpdate = update;
      return { where };
    });
    const database = { update: vi.fn(() => ({ set })) } as unknown as Database;

    const profile = await createProfileRepository(database).updatePreferences(
      existingProfile.userId,
      { automaticDurationEnabled: false }
    );

    expect(profileUpdate).toMatchObject({ automaticDurationEnabled: false });
    expect(profileUpdate).not.toHaveProperty("planningIncrementMinutes");
    expect(profileUpdate).not.toHaveProperty("workingHoursStartMinutes");
    expect(profile.automaticDurationEnabled).toBe(false);
  });

  it("persists daily capacity without changing working-hour preferences", async () => {
    const returning = vi.fn().mockResolvedValue([
      {
        ...existingProfile,
        dailyCapacityMinutes: 420
      }
    ]);
    const where = vi.fn(() => ({ returning }));
    let profileUpdate: Record<string, unknown> | undefined;
    const set = vi.fn((update: Record<string, unknown>) => {
      profileUpdate = update;
      return { where };
    });
    const entityChanges: Record<string, unknown>[] = [];
    const execute = vi.fn(async () => undefined);
    const transaction = {
      execute,
      update: vi.fn(() => ({ set })),
      // The owner revision allocator reads the union head and the isolation level.
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ revision: "6", isolation: "read committed" }]
          })
        })
      })),
      insert: vi.fn(() => ({
        values: async (values: Record<string, unknown>[]) => {
          entityChanges.push(...values);
        }
      }))
    };
    const transactionOptions: unknown[] = [];
    const database = {
      transaction: vi.fn(async (run: (value: typeof transaction) => unknown, options: unknown) => {
        transactionOptions.push(options);
        return run(transaction);
      })
    } as unknown as Database;

    const profile = await createProfileRepository(database).updatePreferences(
      existingProfile.userId,
      { dailyCapacityMinutes: 420 }
    );

    expect(profileUpdate).toMatchObject({ dailyCapacityMinutes: 420 });
    expect(profileUpdate).not.toHaveProperty("workingHoursStartMinutes");
    expect(profileUpdate).not.toHaveProperty("workingHoursEndMinutes");
    expect(profile.dailyCapacityMinutes).toBe(420);
    // A planning preference is a replicated entity (ADR 0055): one owner
    // revision under the owner lock, in a READ COMMITTED transaction.
    expect(transactionOptions).toEqual([
      { isolationLevel: "read committed", accessMode: "read write" }
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(entityChanges).toEqual([
      expect.objectContaining({
        ownerId: existingProfile.userId,
        revision: 7n,
        entityKind: "planner-preferences",
        entityId: "00000000-0000-0000-0000-000000000000",
        changeKind: "upsert"
      })
    ]);
  });

  it("validates and writes only a Monday weekly review completion", async () => {
    const returning = vi.fn().mockResolvedValue([{ completedWeekStart: "2026-08-03" }]);
    const where = vi.fn(() => ({ returning }));
    let profileUpdate: Record<string, unknown> | undefined;
    const set = vi.fn((update: Record<string, unknown>) => {
      profileUpdate = update;
      return { where };
    });
    const database = { update: vi.fn(() => ({ set })) } as unknown as Database;
    const repository = createProfileRepository(database);

    await expect(
      repository.completeWeeklyReview(existingProfile.userId, "2026-08-03")
    ).resolves.toBe("2026-08-03");
    expect(profileUpdate).toMatchObject({ weeklyReviewCompletedWeekStart: "2026-08-03" });
    await expect(
      repository.completeWeeklyReview(existingProfile.userId, "2026-08-04")
    ).rejects.toThrow();
    expect(set).toHaveBeenCalledTimes(1);
  });
});

describe("profile task rollover", () => {
  it("records the rollover revision without reconciling unrelated legacy drift", async () => {
    const now = new Date("2026-07-29T08:00:00.000Z");
    const overdueTask: Task = {
      id: "11111111-1111-4111-8111-111111111111",
      ownerId: existingProfile.userId,
      title: "Prepare",
      notes: null,
      originKind: null,
      originUrl: null,
      originEventId: null,
      plannedMinutes: null,
      plannedStartMinutes: 555,
      priority: "none",
      plannedDate: "2026-07-27",
      backlogWeekStart: null,
      sortKey: 1024,
      positionKey: positionKeyFromLegacySortKey(512),
      revision: 8n,
      completedAt: null,
      rolloverCount: 1,
      createdAt: new Date("2026-07-27T07:00:00.000Z"),
      updatedAt: new Date("2026-07-27T07:00:00.000Z")
    };
    const insertedChanges: Record<string, unknown>[] = [];
    const taskUpdates: Record<string, unknown>[] = [];
    let headRevision = 8n;
    let profileUpdate: Record<string, unknown> | undefined;
    const execute = vi.fn(async () => undefined);
    const transaction = {
      execute,
      insert: vi.fn(() => ({
        values: async (values: Record<string, unknown>[]) => {
          insertedChanges.push(...values);
          for (const value of values) {
            if (typeof value.revision === "bigint" && value.revision > headRevision) {
              headRevision = value.revision;
            }
          }
        }
      })),
      select: vi.fn((selection?: Record<string, unknown>) =>
        queryChain(
          selection && "revision" in selection && "isolation" in selection
            ? [{ revision: headRevision, isolation: "read committed" }]
            : [overdueTask]
        )
      ),
      selectDistinctOn: vi.fn(() =>
        queryChain([
          {
            taskId: overdueTask.id,
            revision: 8n,
            changeKind: "upsert",
            changedAt: new Date("2026-07-27T06:00:00.000Z")
          }
        ])
      ),
      update: vi.fn((table: unknown) => ({
        set: (values: Record<string, unknown>) => {
          if (table === profiles) profileUpdate = values;
          if (table === tasks) taskUpdates.push(values);
          return {
            where: () => ({
              returning: async () => {
                if (table === profiles) return [{ userId: existingProfile.userId }];
                if (!("updatedAt" in values)) {
                  Object.assign(overdueTask, values);
                  return [{ id: overdueTask.id }];
                }
                return [{ id: overdueTask.id, updatedAt: values.updatedAt }];
              }
            })
          };
        }
      }))
    };
    const database = {
      select: vi.fn(() => queryChain([{ rolloverCheckpoint: "2026-07-28" }])),
      transaction: vi.fn(async (callback: (taskDatabase: typeof transaction) => Promise<unknown>) =>
        callback(transaction)
      )
    } as unknown as Database;

    await expect(
      createProfileRepository(database).rolloverIncompleteTasks(
        existingProfile.userId,
        "2026-07-29",
        now
      )
    ).resolves.toBe(1);

    // Only the owner lock: per-request reconciliation is retired, so the
    // stale legacy marker (changedAt before updatedAt) is left for the next
    // snapshot bootstrap instead of costing every rollover an owner scan.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(transaction.selectDistinctOn).not.toHaveBeenCalled();
    expect(profileUpdate).toEqual(
      expect.objectContaining({
        rolloverCheckpoint: "2026-07-29",
        updatedAt: now
      })
    );
    expect(taskUpdates).toEqual([
      {
        backlogWeekStart: null,
        plannedStartMinutes: null,
        rolloverCount: 3,
        plannedDate: "2026-07-29",
        positionKey: positionKeyFromLegacySortKey(0),
        revision: 9n,
        sortKey: 0,
        updatedAt: now
      }
    ]);
    expect(insertedChanges).toEqual([
      {
        ownerId: existingProfile.userId,
        revision: 9n,
        taskId: overdueTask.id,
        changeKind: "upsert",
        changedAt: now
      }
    ]);
  });

  it("answers an already-claimed day without a transaction or the owner lock", async () => {
    const transaction = vi.fn();
    const database = {
      select: vi.fn(() => queryChain([{ rolloverCheckpoint: "2026-07-29" }])),
      transaction
    } as unknown as Database;

    await expect(
      createProfileRepository(database).rolloverIncompleteTasks(
        existingProfile.userId,
        "2026-07-29",
        new Date("2026-07-29T08:00:00.000Z")
      )
    ).resolves.toBe(0);
    // A local date earlier than the checkpoint (a westward timezone change)
    // never claims a second rollover either.
    await expect(
      createProfileRepository(database).rolloverIncompleteTasks(
        existingProfile.userId,
        "2026-07-28",
        new Date("2026-07-29T08:00:00.000Z")
      )
    ).resolves.toBe(0);
    expect(transaction).not.toHaveBeenCalled();
  });
});
