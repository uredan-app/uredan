import {
  describe,
  expect,
  it,
  vi,
  IDBKeyRange,
  indexedDB,
  activatePlannerReplicaSession,
  createPlannerReplica,
  loadPlannerReplicaTaskCreationDrafts,
  loadLatestPlannerReplicaBootstrap,
  purgePlannerReplica,
  recoverPlannerReplicaSession,
  savePlannerReplicaTaskCreationDraft,
  ownerId,
  instant,
  task,
  options,
  bootstrap,
  response,
  jsonResponse
} from "./planner-replica-test-support";
import {
  isRetryablePlannerReplicaActivationError,
  plannerReplicaActivationRetryDelay
} from "./planner-replica";

describe("planner browser replica sessions and ownership", () => {
  it("persists unfinished task creation values only for the active owner and session", async () => {
    const databaseName = `replica-task-draft-${crypto.randomUUID()}`;
    const sessionBinding = "a".repeat(64);
    const replica = createPlannerReplica(options(databaseName, { syncScopeToken: sessionBinding }));
    await replica.initialize();
    const draft = {
      kind: "quick_add" as const,
      value: {
        title: "Book the venue",
        priority: "high",
        plannedMinutes: 45,
        listId: "planning",
        plannedDestination: "2026-07-29",
        dueDate: "2026-07-30",
        dueTime: "14:30",
        labelIds: ["events"]
      },
      operation: null,
      updatedAt: instant
    };
    const storage = { databaseName, indexedDB, IDBKeyRange };

    await savePlannerReplicaTaskCreationDraft(ownerId, sessionBinding, "quick-add", draft, storage);

    await expect(
      loadPlannerReplicaTaskCreationDrafts(ownerId, sessionBinding, storage)
    ).resolves.toEqual({ "quick-add": draft });
    await expect(
      loadPlannerReplicaTaskCreationDrafts(ownerId, "b".repeat(64), storage)
    ).resolves.toEqual({});
    await expect(
      savePlannerReplicaTaskCreationDraft(ownerId, "b".repeat(64), "quick-add", draft, storage)
    ).rejects.toThrow("active planner session changed");

    await replica.prepareForSessionEnd({ discardPending: true });
    await expect(
      loadPlannerReplicaTaskCreationDrafts(ownerId, sessionBinding, storage)
    ).resolves.toEqual({});
    replica.close();
  });

  it("retains only task-free launch metadata needed by the offline planner shell", async () => {
    const databaseName = `replica-bootstrap-${crypto.randomUUID()}`;
    const launchMetadata = bootstrap(ownerId, {
      mode: "live"
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        bootstrap: launchMetadata,
        fetch: vi.fn(async () => jsonResponse(response())) as typeof fetch
      })
    );
    await replica.initialize();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await replica.sync();
    replica.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toEqual({
      ownerId,
      bootstrap: launchMetadata,
      entitlement: {
        state: "active",
        canWrite: true
      }
    });

    const reopened = createPlannerReplica(options(databaseName));
    await reopened.initialize();
    await reopened.purge();
    reopened.close();
  });

  it("refuses an expired offline bootstrap lease", async () => {
    const databaseName = `replica-expired-bootstrap-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: bootstrap(ownerId, {
          offlineAccessEndsAt: "2026-07-28T11:59:59.999Z"
        })
      })
    );
    await replica.initialize();
    replica.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("refuses corrupt offline bootstrap metadata", async () => {
    const databaseName = `replica-corrupt-bootstrap-${crypto.randomUUID()}`;
    const validBootstrap = bootstrap(ownerId);
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: {
          ...validBootstrap,
          user: {
            ...validBootstrap.user,
            timeZone: "Not/A-Timezone"
          }
        }
      })
    );
    await replica.initialize();
    replica.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("keeps the latest owner active without falling back after owner-scoped purges", async () => {
    const databaseName = `replica-active-owner-${crypto.randomUUID()}`;
    const secondOwnerId = "owner-two";
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: bootstrap(ownerId)
      })
    );
    await first.initialize();
    first.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId });

    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "mock",
        initialTasks: [task({ id: "00000000-0000-4000-8000-000000000002", title: "Second" })],
        bootstrap: bootstrap(secondOwnerId)
      })
    );
    await second.initialize();
    second.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId: secondOwnerId });

    await expect(
      purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange })
    ).resolves.toBe(true);
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId: secondOwnerId });

    await expect(
      purgePlannerReplica(secondOwnerId, { databaseName, indexedDB, IDBKeyRange })
    ).resolves.toBe(true);
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();
  });

  it("quarantines the previous owner while a new live owner is not fully synchronized", async () => {
    const databaseName = `replica-incomplete-owner-switch-${crypto.randomUUID()}`;
    const secondOwnerId = "owner-two";
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task({ title: "First owner task" })],
        bootstrap: bootstrap(ownerId)
      })
    );
    await first.initialize();
    first.close();

    const failedSecond = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "live",
        initialTasks: [],
        bootstrap: bootstrap(secondOwnerId, { mode: "live" }),
        sessionVerificationFetch: vi.fn(
          async () => new Response(null, { status: 503 })
        ) as typeof fetch
      })
    );
    await expect(failedSecond.initialize()).rejects.toThrow(
      "The authenticated planner session could not be verified."
    );
    failedSecond.close();
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    const incompleteSecond = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "live",
        initialTasks: [
          task({
            id: "00000000-0000-4000-8000-000000000002",
            title: "Second owner task"
          })
        ],
        bootstrap: bootstrap(secondOwnerId, { mode: "live" }),
        online: () => false
      })
    );
    await incompleteSecond.initialize();
    incompleteSecond.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    const completedSecond = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "live",
        bootstrap: bootstrap(secondOwnerId, { mode: "live" }),
        fetch: vi.fn(async () => jsonResponse(response())) as typeof fetch
      })
    );
    await completedSecond.initialize();
    await completedSecond.sync();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId: secondOwnerId });

    await completedSecond.purge();
    completedSecond.close();
    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("does not fall back to an older owner when the active owner is purged", async () => {
    const databaseName = `replica-no-owner-fallback-${crypto.randomUUID()}`;
    const secondOwnerId = "owner-two";
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: bootstrap(ownerId)
      })
    );
    await first.initialize();
    first.close();

    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "mock",
        initialTasks: [task({ id: "00000000-0000-4000-8000-000000000002", title: "Second" })],
        bootstrap: bootstrap(secondOwnerId)
      })
    );
    await second.initialize();
    second.close();

    await expect(
      purgePlannerReplica(secondOwnerId, { databaseName, indexedDB, IDBKeyRange })
    ).resolves.toBe(true);
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("keeps owner partitions isolated and purges only the selected owner", async () => {
    const databaseName = `replica-owner-${crypto.randomUUID()}`;
    const first = createPlannerReplica(
      options(databaseName, { mode: "mock", initialTasks: [task()] })
    );
    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: "owner-two",
        mode: "mock",
        initialTasks: [task({ id: "00000000-0000-4000-8000-000000000002", title: "Second" })]
      })
    );
    await first.initialize();
    await second.initialize();

    await first.purge();
    expect(second.getSnapshot().tasks).toEqual([expect.objectContaining({ title: "Second" })]);

    await second.purge();
    first.close();
    second.close();
  });

  it("atomically fences cross-tab writes while preparing a session to end", async () => {
    const blockedDatabaseName = `replica-session-end-blocked-${crypto.randomUUID()}`;
    const first = createPlannerReplica(options(blockedDatabaseName, { initialTasks: [task()] }));
    const second = createPlannerReplica(options(blockedDatabaseName, { initialTasks: [task()] }));
    await Promise.all([first.initialize(), second.initialize()]);

    const patchPromise = first.patch(task().id, { title: "Pending in another tab" });
    const blockedPromise = second.prepareForSessionEnd();
    const [, blocked] = await Promise.all([patchPromise, blockedPromise]);

    expect(blocked).toEqual({
      status: "blocked",
      pendingCount: 1,
      conflictCount: 0
    });
    expect(second.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "Pending in another tab" }]
    });
    await second.prepareForSessionEnd({ discardPending: true });
    await expect(first.patch(task().id, { title: "Too late" })).rejects.toThrow(
      "The planner session is ending."
    );
    first.close();
    second.close();
    await purgePlannerReplica(ownerId, {
      databaseName: blockedDatabaseName,
      indexedDB,
      IDBKeyRange
    });

    const clearedDatabaseName = `replica-session-end-cleared-${crypto.randomUUID()}`;
    const writer = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task()],
        syncScopeToken: "b".repeat(64)
      })
    );
    const terminator = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task()],
        syncScopeToken: "b".repeat(64)
      })
    );
    const staleInitializer = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task()],
        syncScopeToken: "b".repeat(64)
      })
    );
    await Promise.all([writer.initialize(), terminator.initialize()]);
    const clearPromise = terminator.prepareForSessionEnd();
    // Assert as soon as each starts: the fenced write may reject before the session end settles.
    const latePatch = expect(writer.patch(task().id, { title: "Racing write" })).rejects.toThrow(
      "The planner session is ending."
    );
    const staleInitialize = expect(staleInitializer.initialize()).rejects.toThrow(
      "The planner session is ending."
    );

    await expect(clearPromise).resolves.toMatchObject({ status: "cleared" });
    await latePatch;
    await staleInitialize;
    writer.close();
    terminator.close();
    staleInitializer.close();

    const olderSession = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task({ title: "Stale older session" })],
        syncScopeToken: "a".repeat(64),
        sessionVerificationFetch: vi.fn(
          async () => new Response(null, { status: 409 })
        ) as typeof fetch
      })
    );
    await expect(olderSession.initialize()).rejects.toThrow(
      "The authenticated planner session could not be verified."
    );
    olderSession.close();

    const nextSession = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task({ title: "Restored in a new session" })],
        syncScopeToken: "c".repeat(64)
      })
    );
    await expect(nextSession.initialize()).resolves.toMatchObject({
      tasks: [{ title: "Restored in a new session" }]
    });
    await nextSession.purge();
    nextSession.close();
  });

  it("requires explicit server-verified recovery before reopening an ending session", async () => {
    const databaseName = `replica-session-recovery-${crypto.randomUUID()}`;
    const sessionBinding = "d".repeat(64);
    const verifier = vi.fn(async () => jsonResponse({ ownerId })) as typeof fetch;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await replica.initialize();
    await expect(replica.prepareForSessionEnd()).resolves.toMatchObject({
      status: "cleared",
      fenced: true
    });
    replica.close();

    await expect(
      activatePlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        fetch: verifier
      })
    ).rejects.toThrow("The planner session is ending.");

    await expect(
      recoverPlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        fetch: verifier
      })
    ).resolves.toBeUndefined();

    const recovered = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task({ title: "Recovered only after session verification" })],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await expect(recovered.initialize()).resolves.toMatchObject({
      tasks: [{ title: "Recovered only after session verification" }]
    });
    await recovered.purge();
    recovered.close();
  });

  it("keeps the cold offline shell through a transient session-verification failure", async () => {
    const databaseName = `replica-transient-activation-${crypto.randomUUID()}`;
    const launchMetadata = bootstrap(ownerId, { mode: "live" });
    const storage = { databaseName, indexedDB, IDBKeyRange, now: () => new Date(instant) };
    const verified = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        bootstrap: launchMetadata,
        fetch: vi.fn(async () => jsonResponse(response())) as typeof fetch
      })
    );
    await verified.initialize();
    await verified.sync();
    verified.close();
    await expect(loadLatestPlannerReplicaBootstrap(storage)).resolves.toMatchObject({ ownerId });

    for (const failure of [
      async () => {
        throw new TypeError("Failed to fetch");
      },
      async () => new Response(null, { status: 503 }),
      async () => new Response(null, { status: 429 })
    ]) {
      const replica = createPlannerReplica(
        options(databaseName, {
          bootstrap: launchMetadata,
          sessionVerificationFetch: vi.fn(failure) as typeof fetch
        })
      );
      const activation = replica.initialize();
      await expect(activation).rejects.toThrow(
        "The authenticated planner session could not be verified. Uredan will retry automatically."
      );
      expect(isRetryablePlannerReplicaActivationError(await activation.catch((e) => e))).toBe(true);
      replica.close();
      await expect(loadLatestPlannerReplicaBootstrap(storage)).resolves.toMatchObject({ ownerId });
    }

    let attempts = 0;
    const recovering = createPlannerReplica(
      options(databaseName, {
        bootstrap: launchMetadata,
        sessionVerificationFetch: vi.fn(async () => {
          attempts += 1;
          return attempts === 1 ? new Response(null, { status: 502 }) : jsonResponse({ ownerId });
        }) as typeof fetch
      })
    );
    await expect(recovering.initialize()).rejects.toThrow("Uredan will retry automatically.");
    await expect(recovering.initialize()).resolves.toMatchObject({
      initialized: true,
      storageError: null
    });
    recovering.close();

    const rejected = createPlannerReplica(
      options(databaseName, {
        bootstrap: launchMetadata,
        sessionVerificationFetch: vi.fn(
          async () => new Response(null, { status: 401 })
        ) as typeof fetch
      })
    );
    const rejection = rejected.initialize();
    await expect(rejection).rejects.toThrow(
      "The authenticated planner session could not be verified."
    );
    expect(isRetryablePlannerReplicaActivationError(await rejection.catch((e) => e))).toBe(false);
    rejected.close();
    await expect(loadLatestPlannerReplicaBootstrap(storage)).resolves.toBeNull();

    // A later transient failure for the same session must not erase the recorded rejection.
    const afterRejection = createPlannerReplica(
      options(databaseName, {
        bootstrap: launchMetadata,
        sessionVerificationFetch: vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        }) as typeof fetch
      })
    );
    await expect(afterRejection.initialize()).rejects.toThrow("Uredan will retry automatically.");
    afterRejection.close();
    await expect(loadLatestPlannerReplicaBootstrap(storage)).resolves.toBeNull();

    const cleanup = createPlannerReplica(options(databaseName));
    await cleanup.initialize();
    await cleanup.purge();
    cleanup.close();
  });

  it("backs activation retries off exponentially with bounded jitter", () => {
    expect(plannerReplicaActivationRetryDelay(0, () => 0.5)).toBe(1_000);
    expect(plannerReplicaActivationRetryDelay(3, () => 0.5)).toBe(8_000);
    expect(plannerReplicaActivationRetryDelay(20, () => 0.5)).toBe(60_000);
    expect(plannerReplicaActivationRetryDelay(0, () => 0)).toBe(800);
    expect(plannerReplicaActivationRetryDelay(0, () => 1)).toBe(1_200);
  });
});
