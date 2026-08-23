import {
  describe,
  expect,
  it,
  vi,
  IDBKeyRange,
  indexedDB,
  createPlannerReplica,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  purgePlannerReplicaCalendarEventRanges,
  reconcilePlannerReplicaCalendarProjectionEpoch,
  recoverPlannerReplicaSession,
  ownerId,
  instant,
  calendarProjectionEpochA,
  calendarProjectionEpochB,
  calendarProjectionEpochBConflict,
  calendarProjectionEpochC,
  task,
  options,
  bootstrap,
  calendarEvent,
  jsonResponse
} from "./planner-replica-test-support";

describe("planner browser replica calendar projection cache", () => {
  it("keeps read-only calendar ranges in owner partitions without creating outbox work", async () => {
    const databaseName = `replica-calendar-owner-${crypto.randomUUID()}`;
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        initialTasks: []
      })
    );
    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: "owner-two",
        mode: "mock",
        syncScopeToken: null,
        initialTasks: []
      })
    );
    await Promise.all([first.initialize(), second.initialize()]);

    await first.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });
    await second.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [
        calendarEvent({
          id: "00000000-0000-4000-8000-000000000102",
          title: "Second owner's event"
        })
      ]
    });

    await expect(first.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject({
      events: [{ title: "Calendar focus block" }]
    });
    await expect(second.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject({
      events: [{ title: "Second owner's event" }]
    });
    expect(first.getSnapshot().pendingCount).toBe(0);
    expect(second.getSnapshot().pendingCount).toBe(0);

    await first.purge();
    await expect(first.loadCalendarEventRange("2026-07-28", "2026-07-28")).rejects.toThrow(
      "Planner replica has not been initialized."
    );
    await expect(second.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject({
      events: [{ title: "Second owner's event" }]
    });

    await second.purge();
    first.close();
    second.close();
  });

  it("evicts the oldest owner calendar ranges at the bounded cache limit", async () => {
    const databaseName = `replica-calendar-eviction-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        initialTasks: []
      })
    );
    await replica.initialize();
    const dates = Array.from(
      { length: PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT + 1 },
      (_, index) => new Date(Date.UTC(2026, 6, index + 1)).toISOString().slice(0, 10)
    );

    for (const date of dates) {
      await replica.cacheCalendarEventRange({
        startDate: date,
        endDate: date,
        projectionEpoch: calendarProjectionEpochA,
        events: [calendarEvent()]
      });
    }

    await expect(replica.loadCalendarEventRange(dates[0]!, dates[0]!)).resolves.toBeNull();
    await expect(replica.loadCalendarEventRange(dates[1]!, dates[1]!)).resolves.toMatchObject({
      startDate: dates[1]
    });
    await expect(
      replica.loadCalendarEventRange(dates.at(-1)!, dates.at(-1)!)
    ).resolves.toMatchObject({ startDate: dates.at(-1) });
    expect(replica.getSnapshot().pendingCount).toBe(0);

    await replica.purge();
    replica.close();
  });

  it("purges changed calendar projections and rejects late responses from older epochs", async () => {
    const databaseName = `replica-calendar-epoch-${crypto.randomUUID()}`;
    const sessionBinding = "a".repeat(64);
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        bootstrap: bootstrap(),
        syncScopeToken: sessionBinding,
        initialTasks: []
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent({ title: "Retired event" })]
    });
    const purgeListener = vi.fn();
    const unsubscribe = replica.subscribeCalendarEventPurges(purgeListener);

    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-29",
        endDate: "2026-07-29",
        projectionEpoch: calendarProjectionEpochB,
        events: [calendarEvent({ title: "Current event" })]
      })
    ).resolves.toMatchObject({ projectionEpoch: calendarProjectionEpochB });
    expect(purgeListener).toHaveBeenCalledTimes(1);
    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();

    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-28",
        endDate: "2026-07-28",
        projectionEpoch: calendarProjectionEpochA,
        events: [calendarEvent({ title: "Late retired event" })]
      })
    ).resolves.toBeNull();
    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-28",
        endDate: "2026-07-28",
        projectionEpoch: calendarProjectionEpochBConflict,
        events: [calendarEvent({ title: "Conflicting same-generation event" })]
      })
    ).resolves.toBeNull();
    await expect(replica.loadCalendarEventRange("2026-07-29", "2026-07-29")).resolves.toMatchObject(
      { events: [{ title: "Current event" }] }
    );

    await expect(
      reconcilePlannerReplicaCalendarProjectionEpoch(ownerId, calendarProjectionEpochC, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        sessionBinding
      })
    ).resolves.toBe(true);
    await expect(replica.loadCalendarEventRange("2026-07-29", "2026-07-29")).resolves.toBeNull();
    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-29",
        endDate: "2026-07-29",
        projectionEpoch: calendarProjectionEpochB,
        events: [calendarEvent({ title: "Late second epoch" })]
      })
    ).resolves.toBeNull();

    unsubscribe();
    await replica.purge();
    replica.close();
  });

  it("removes calendar projections that have not been confirmed for 30 days", async () => {
    const databaseName = `replica-calendar-retention-${crypto.randomUUID()}`;
    let now = new Date(instant);
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        initialTasks: [],
        now: () => now
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [
        calendarEvent({
          id: "00000000-0000-4000-8000-000000000104",
          title: "Expired event",
          lastConfirmedAt: "2026-06-27T12:00:00.000Z"
        }),
        calendarEvent({ title: "Fresh event" })
      ]
    });

    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject(
      { events: [{ title: "Fresh event" }] }
    );
    now = new Date("2026-08-28T12:00:00.001Z");
    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();

    await replica.purge();
    replica.close();
  });

  it("clears calendar ranges after disconnect without purging canonical tasks", async () => {
    const databaseName = `replica-calendar-disconnect-${crypto.randomUUID()}`;
    const sessionBinding = "a".repeat(64);
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        syncScopeToken: sessionBinding
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });

    await expect(
      purgePlannerReplicaCalendarEventRanges(ownerId, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        sessionBinding
      })
    ).resolves.toBe(true);
    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();
    expect(replica.getSnapshot()).toMatchObject({
      tasks: [{ title: "Original" }],
      pendingCount: 0
    });
    await expect(
      purgePlannerReplicaCalendarEventRanges(ownerId, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        sessionBinding
      })
    ).resolves.toBe(false);

    await replica.purge();
    replica.close();
  });

  it("fences calendar range reads and writes to the verified active session", async () => {
    const databaseName = `replica-calendar-session-${crypto.randomUUID()}`;
    const firstSession = createPlannerReplica(
      options(databaseName, { initialTasks: [], syncScopeToken: "a".repeat(64) })
    );
    await firstSession.initialize();
    await firstSession.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });

    const secondSession = createPlannerReplica(
      options(databaseName, { initialTasks: [], syncScopeToken: "b".repeat(64) })
    );
    await secondSession.initialize();

    await expect(
      secondSession.loadCalendarEventRange("2026-07-28", "2026-07-28")
    ).resolves.toMatchObject({ events: [{ title: "Calendar focus block" }] });
    await expect(firstSession.loadCalendarEventRange("2026-07-28", "2026-07-28")).rejects.toThrow();
    await expect(
      firstSession.cacheCalendarEventRange({
        startDate: "2026-07-28",
        endDate: "2026-07-28",
        projectionEpoch: calendarProjectionEpochA,
        events: [calendarEvent({ title: "Stale session write" })]
      })
    ).rejects.toThrow();
    expect(secondSession.getSnapshot().pendingCount).toBe(0);

    await secondSession.purge();
    firstSession.close();
    secondSession.close();
  });

  it("purges calendar ranges during session cleanup before verified recovery", async () => {
    const databaseName = `replica-calendar-session-cleanup-${crypto.randomUUID()}`;
    const sessionBinding = "d".repeat(64);
    const verifier = vi.fn(async () => jsonResponse({ ownerId })) as typeof fetch;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });
    await expect(replica.prepareForSessionEnd()).resolves.toMatchObject({
      status: "cleared",
      fenced: true
    });
    replica.close();

    await recoverPlannerReplicaSession(ownerId, sessionBinding, {
      databaseName,
      indexedDB,
      IDBKeyRange,
      fetch: verifier
    });
    const recovered = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await recovered.initialize();
    await expect(recovered.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();

    await recovered.purge();
    recovered.close();
  });
});
