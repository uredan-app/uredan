import {
  describe,
  expect,
  it,
  vi,
  formatPositionKey,
  positionKeyFromLegacySortKey,
  createPlannerReplica,
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  instant,
  task,
  seededPlannerTask,
  options,
  response,
  jsonResponse,
  type PlannerSyncRequest
} from "./planner-replica-test-support";

describe("planner browser replica synchronization and conflicts", () => {
  it("rebases server changes and replays newer pending work", async () => {
    const databaseName = `replica-rebase-${crypto.randomUUID()}`;
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      call += 1;
      if (call === 1) {
        return jsonResponse(
          response({
            results: [
              {
                mutationId: request.mutations[0]!.mutationId,
                status: "applied",
                revision: "2"
              }
            ],
            changes: [
              {
                kind: "upsert",
                revision: "2",
                task: task({ title: "Server title", revision: "2" })
              }
            ],
            cursor: "2"
          })
        );
      }
      return jsonResponse(
        response({
          results: [
            {
              mutationId: request.mutations[0]!.mutationId,
              status: "applied",
              revision: "3"
            }
          ],
          changes: [
            {
              kind: "upsert",
              revision: "3",
              task: task({
                title: "Server title",
                notes: "Newer local notes",
                revision: "3"
              })
            }
          ],
          cursor: "3"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Server title" });
    await replica.patch(task().id, { notes: "Newer local notes" });

    await replica.sync();

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ title: "Server title", notes: "Newer local notes" }],
      lastSyncedAt: instant
    });
    await replica.purge();
    replica.close();
  });

  it("retains authoritative task-system metadata after a sync rebase", async () => {
    const databaseName = `replica-task-system-metadata-${crypto.randomUUID()}`;
    const listId = "00000000-0000-4000-8000-000000000101";
    const labelId = "00000000-0000-4000-8000-000000000102";
    const authoritative = task({
      revision: "2",
      version: 7,
      listId,
      organizationSortKey: 4096,
      dueDate: "2026-07-29",
      dueTime: "09:30",
      checklistProgress: { completed: 1, total: 3 },
      labels: [{ id: labelId, name: "Focus" }],
      recurrenceStatus: "paused",
      reminder: {
        localDate: "2026-07-29",
        localTime: "09:15",
        timezone: "Europe/Zagreb",
        status: "scheduled"
      }
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: vi.fn(async () =>
          jsonResponse(
            response({
              changes: [{ kind: "upsert", revision: "2", task: authoritative }],
              cursor: "2"
            })
          )
        ) as typeof fetch
      })
    );
    await replica.initialize();

    await replica.sync();

    expect(replica.getSnapshot().tasks).toEqual([
      expect.objectContaining({
        version: 7,
        listId,
        organizationSortKey: 4096,
        dueDate: "2026-07-29",
        dueTime: "09:30",
        checklistProgress: { completed: 1, total: 3 },
        labels: ["Focus"],
        labelIds: [labelId],
        recurrenceStatus: "paused",
        reminder: authoritative.reminder
      })
    ]);
    await replica.purge();
    replica.close();
  });

  it("splits valid pending changes below the synchronization byte limit", async () => {
    const databaseName = `replica-byte-limit-${crypto.randomUUID()}`;
    const originalNotes = "a".repeat(10_000);
    const nextNotes = "b".repeat(10_000);
    const initialTasks = Array.from({ length: 25 }, (_, index) =>
      task({
        id: `00000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
        title: `Task ${index + 1}`,
        notes: originalNotes,
        positionKey: formatPositionKey(BigInt(index + 1))
      })
    );
    const requestByteLengths: number[] = [];
    const uploadedMutationIds: string[] = [];
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = String(init?.body);
      const request = JSON.parse(body) as PlannerSyncRequest;
      requestByteLengths.push(new TextEncoder().encode(body).byteLength);
      uploadedMutationIds.push(...request.mutations.map(({ mutationId }) => mutationId));
      call += 1;
      return jsonResponse(
        response({
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: String(call + 1)
          })),
          cursor: String(call + 1)
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks,
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    for (const initialTask of initialTasks) {
      await replica.patch(initialTask.id, { notes: nextNotes });
    }

    await replica.sync();

    expect(fetcher.mock.calls.length).toBeGreaterThan(1);
    expect(requestByteLengths.every((length) => length <= PLANNER_SYNC_MAX_REQUEST_BYTES)).toBe(
      true
    );
    expect(new Set(uploadedMutationIds).size).toBe(25);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: initialTasks.map(({ id }) => ({ id, notes: nextNotes }))
    });
    await replica.purge();
    replica.close();
  });

  it("prunes an SSR seed deleted before the first authoritative sync", async () => {
    const databaseName = `replica-initial-snapshot-delete-${crypto.randomUUID()}`;
    const deletedBeforeSync = seededPlannerTask();
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [deletedBeforeSync],
        fetch: vi.fn(async () =>
          jsonResponse(
            response({
              changes: [],
              cursor: "0",
              continuation: null,
              hasMore: false
            })
          )
        ) as typeof fetch
      })
    );
    await replica.initialize();
    expect(replica.getSnapshot().tasks).toEqual([
      expect.objectContaining({ id: deletedBeforeSync.id })
    ]);

    await replica.sync();

    expect(replica.getSnapshot()).toMatchObject({
      tasks: [],
      syncTasks: [],
      pendingCount: 0
    });
    await replica.purge();
    replica.close();
  });

  it("waits for the complete initial snapshot before pruning absent SSR seeds", async () => {
    const databaseName = `replica-initial-snapshot-pages-${crypto.randomUUID()}`;
    const presentSeed = seededPlannerTask();
    const absentSeed = seededPlannerTask({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Deleted before sync",
      sortKey: 1024
    });
    const firstRemoteTask = task({
      id: presentSeed.id,
      title: "Authoritative first task",
      revision: "4"
    });
    const secondRemoteTask = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Authoritative second task",
      positionKey: positionKeyFromLegacySortKey(3072),
      revision: "4"
    });
    let call = 0;
    let releaseSecondPage: ((value: Response) => void) | undefined;
    let markSecondPageStarted: (() => void) | undefined;
    const secondPageStarted = new Promise<void>((resolve) => {
      markSecondPageStarted = resolve;
    });
    const fetcher = vi.fn(async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse(
          response({
            changes: [{ kind: "upsert", revision: "4", task: firstRemoteTask }],
            cursor: "0",
            continuation: {
              revision: "4",
              afterTaskId: firstRemoteTask.id
            },
            hasMore: true
          })
        );
      }
      markSecondPageStarted?.();
      return new Promise<Response>((resolve) => {
        releaseSecondPage = resolve;
      });
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [presentSeed, absentSeed],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();

    const syncPromise = replica.sync();
    await secondPageStarted;
    const observer = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        online: () => false
      })
    );
    await observer.initialize();
    expect(new Set(observer.getSnapshot().tasks.map(({ id }) => id))).toEqual(
      new Set([presentSeed.id, absentSeed.id])
    );
    observer.close();

    releaseSecondPage?.(
      jsonResponse(
        response({
          changes: [{ kind: "upsert", revision: "4", task: secondRemoteTask }],
          cursor: "4",
          continuation: null,
          hasMore: false
        })
      )
    );
    await syncPromise;

    expect(replica.getSnapshot().syncTasks).toEqual([
      expect.objectContaining({ id: firstRemoteTask.id, title: "Authoritative first task" }),
      expect.objectContaining({ id: secondRemoteTask.id, title: "Authoritative second task" })
    ]);
    await replica.purge();
    replica.close();
  });

  it("does not prune SSR seeds when synchronization starts from an existing cursor", async () => {
    const databaseName = `replica-noninitial-snapshot-${crypto.randomUUID()}`;
    const seeded = seededPlannerTask();
    const replica = createPlannerReplica(
      options(databaseName, {
        cursor: "9",
        initialTasks: [seeded],
        fetch: vi.fn(async () =>
          jsonResponse(
            response({
              changes: [],
              cursor: "9",
              continuation: null,
              hasMore: false
            })
          )
        ) as typeof fetch
      })
    );
    await replica.initialize();

    await replica.sync();

    expect(replica.getSnapshot().tasks).toEqual([expect.objectContaining({ id: seeded.id })]);
    await replica.purge();
    replica.close();
  });

  it("stages a continued revision until every page can be applied atomically", async () => {
    const databaseName = `replica-continuation-${crypto.randomUUID()}`;
    const firstRemoteTask = task({
      title: "First remote task",
      revision: "2"
    });
    const secondRemoteTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second remote task",
      revision: "2"
    });
    let firstAttemptCall = 0;
    const interruptedFetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      firstAttemptCall += 1;
      if (firstAttemptCall === 1) {
        expect(request).toMatchObject({
          cursor: "1",
          continuation: null,
          mutations: []
        });
        return jsonResponse(
          response({
            changes: [{ kind: "upsert", revision: "2", task: firstRemoteTask }],
            cursor: "1",
            continuation: {
              revision: "2",
              afterTaskId: firstRemoteTask.id
            },
            hasMore: true
          })
        );
      }

      expect(request).toMatchObject({
        cursor: "1",
        continuation: {
          revision: "2",
          afterTaskId: firstRemoteTask.id
        },
        mutations: []
      });
      throw new Error("Page two unavailable");
    });
    const first = createPlannerReplica(
      options(databaseName, {
        cursor: "1",
        initialTasks: [],
        fetch: interruptedFetcher as typeof fetch
      })
    );
    await first.initialize();

    // A transport failure is classified, and the original failure stays as its cause.
    await expect(first.sync()).rejects.toMatchObject({
      name: "PlannerSyncTransientError",
      message: "Planner sync could not reach the server.",
      cause: expect.objectContaining({ message: "Page two unavailable" })
    });
    expect(first.getSnapshot()).toMatchObject({
      tasks: [],
      syncTasks: []
    });
    first.close();

    const resumedFetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      expect(request).toMatchObject({
        cursor: "1",
        continuation: {
          revision: "2",
          afterTaskId: firstRemoteTask.id
        },
        mutations: []
      });
      return jsonResponse(
        response({
          changes: [{ kind: "upsert", revision: "2", task: secondRemoteTask }],
          cursor: "2",
          continuation: null,
          hasMore: false
        })
      );
    });
    const reopened = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        fetch: resumedFetcher as typeof fetch
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot()).toMatchObject({
      tasks: [],
      syncTasks: []
    });

    await reopened.sync();

    expect(resumedFetcher).toHaveBeenCalledTimes(1);
    expect(reopened.getSnapshot()).toMatchObject({
      pendingCount: 0,
      syncTasks: [
        { id: firstRemoteTask.id, title: "First remote task", revision: "2" },
        { id: secondRemoteTask.id, title: "Second remote task", revision: "2" }
      ]
    });
    await reopened.purge();
    reopened.close();
  });

  it("retains a recoverable conflict while restoring server state", async () => {
    const databaseName = `replica-conflict-${crypto.randomUUID()}`;
    const serverTask = task({ title: "Other device", revision: "2" });
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        response({
          results: [
            {
              mutationId: request.mutations[0]!.mutationId,
              status: "conflict",
              reason: "changed-field",
              fields: ["title"],
              serverTask
            }
          ],
          changes: [{ kind: "upsert", revision: "2", task: serverTask }],
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "My change" });

    await replica.sync();

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ title: "Other device" }],
      conflicts: [
        {
          taskTitle: "My change",
          fields: ["title"],
          localTask: { title: "My change" },
          serverTask: { title: "Other device" }
        }
      ]
    });
    const mutationId = replica.getSnapshot().conflicts[0]!.mutationId;
    await expect(replica.resolveConflict(mutationId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "My change" }],
      conflicts: []
    });
    await replica.purge();
    replica.close();
  });

  it("can retry a read-only rejected create after entitlement is restored", async () => {
    const databaseName = `replica-entitlement-${crypto.randomUUID()}`;
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      call += 1;
      if (call === 1) {
        return jsonResponse(
          response({
            results: [
              {
                mutationId: request.mutations[0]!.mutationId,
                status: "rejected",
                reason: "read-only"
              }
            ],
            entitlement: {
              state: "expired",
              canWrite: false,
              writeEndsAt: instant
            }
          })
        );
      }
      return jsonResponse(response());
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    const created = await replica.create({
      id: "00000000-0000-4000-8000-000000000009",
      title: "Created while offline",
      plannedDate: null,
      backlogWeekStart: null
    });

    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({
      tasks: [],
      conflicts: [{ reason: "read-only", taskTitle: "Created while offline" }],
      entitlement: { canWrite: false }
    });

    await replica.sync();
    const conflictId = replica.getSnapshot().conflicts[0]!.mutationId;
    await expect(replica.resolveConflict(conflictId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      conflicts: [],
      tasks: [{ id: created.id, title: "Created while offline" }],
      entitlement: { canWrite: true }
    });
    await replica.purge();
    replica.close();
  });

  it("retries a rejected placement into its exact weekly backlog", async () => {
    const databaseName = `replica-backlog-conflict-${crypto.randomUUID()}`;
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      call += 1;
      if (call === 1) {
        expect(request.mutations[0]).toMatchObject({
          kind: "place",
          plannedDate: null,
          backlogWeekStart: "2026-07-27",
          previousPlannedDate: "2026-07-28",
          previousBacklogWeekStart: null
        });
        return jsonResponse(
          response({
            results: [
              {
                mutationId: request.mutations[0]!.mutationId,
                status: "rejected",
                reason: "read-only"
              }
            ],
            entitlement: {
              state: "expired",
              canWrite: false,
              writeEndsAt: instant
            }
          })
        );
      }
      return jsonResponse(response());
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.place(task().id, {
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      index: 0
    });

    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({
      tasks: [{ plannedDate: "2026-07-28", backlogWeekStart: null }],
      conflicts: [
        {
          mutation: {
            kind: "place",
            plannedDate: null,
            backlogWeekStart: "2026-07-27"
          }
        }
      ]
    });

    await replica.sync();
    const conflictId = replica.getSnapshot().conflicts[0]!.mutationId;
    await expect(replica.resolveConflict(conflictId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      conflicts: [],
      tasks: [
        {
          plannedDate: null,
          backlogWeekStart: "2026-07-27"
        }
      ]
    });
    await replica.purge();
    replica.close();
  });
});
