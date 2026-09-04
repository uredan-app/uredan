import {
  describe,
  expect,
  it,
  vi,
  formatPositionKey,
  positionKeyFromLegacySortKey,
  createPlannerReplica,
  task,
  options,
  response,
  jsonResponse,
  taskProjectionGroups,
  type PlannerSyncRequest
} from "./planner-replica-test-support";

describe("planner browser replica local mutations and ordering", () => {
  it("persists mock tasks without creating outbox work or using the network", async () => {
    const databaseName = `replica-mock-${crypto.randomUUID()}`;
    const fetcher = vi.fn(() => Promise.reject(new Error("must not fetch")));
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [],
        fetch: fetcher as typeof fetch
      })
    );

    await first.initialize();
    await first.create({
      title: "Offline note",
      plannedDate: null,
      backlogWeekStart: null
    });
    expect(first.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ title: "Offline note", plannedDate: null }]
    });
    first.close();

    const reopened = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [],
        fetch: fetcher as typeof fetch
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot().tasks).toHaveLength(1);
    expect(fetcher).not.toHaveBeenCalled();
    await reopened.purge();
    reopened.close();
  });

  it("creates a task before existing tasks in its Planner destination", async () => {
    const databaseName = `replica-create-first-${crypto.randomUUID()}`;
    const existing = task({
      title: "Existing capture",
      plannedDate: null,
      backlogWeekStart: null
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [existing]
      })
    );

    await replica.initialize();
    const created = await replica.create({
      title: "Newest capture",
      plannedDate: null,
      backlogWeekStart: null
    });

    expect(replica.getSnapshot().tasks.map(({ title }) => title)).toEqual([
      "Newest capture",
      "Existing capture"
    ]);
    expect(created.sortKey).toBeLessThan(
      replica.getSnapshot().tasks.find(({ id }) => id === existing.id)!.sortKey
    );
    expect(
      replica.getSnapshot().syncTasks[0]!.positionKey <
        replica.getSnapshot().syncTasks[1]!.positionKey
    ).toBe(true);

    await replica.purge();
    replica.close();
  });

  it("creates a scheduled day task with its start in the same local snapshot", async () => {
    const databaseName = `replica-scheduled-create-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: []
      })
    );
    await replica.initialize();
    const created = await replica.create({
      title: "Deep work",
      plannedDate: "2026-07-27",
      backlogWeekStart: null,
      plannedMinutes: 45,
      plannedStartMinutes: 840
    });
    expect(created).toMatchObject({
      title: "Deep work",
      plannedDate: "2026-07-27",
      plannedMinutes: 45,
      plannedStartMinutes: 840
    });
    expect(replica.getSnapshot().tasks[0]).toMatchObject({
      plannedStartMinutes: 840,
      plannedMinutes: 45
    });
    await replica.purge();
    replica.close();
  });

  it("queues a scheduled create as create then a timeline start patch", async () => {
    const databaseName = `replica-scheduled-create-outbox-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        online: () => false
      })
    );
    await replica.initialize();
    const created = await replica.create({
      title: "Deep work",
      plannedDate: "2026-07-27",
      backlogWeekStart: null,
      plannedMinutes: 45,
      plannedStartMinutes: 840
    });
    expect(created).toMatchObject({ plannedStartMinutes: 840, plannedMinutes: 45 });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 2,
      pendingCreates: [{ taskId: created.id, title: "Deep work" }],
      tasks: [{ plannedStartMinutes: 840, plannedMinutes: 45 }]
    });
    await replica.purge();
    replica.close();
  });

  it("returns the canonical version when a local-first create finishes syncing", async () => {
    const databaseName = `replica-created-version-${crypto.randomUUID()}`;
    const createdId = "00000000-0000-4000-8000-000000000099";
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      const create = request.mutations[0]!;
      const canonical = task({
        id: createdId,
        title: "Clarify immediately",
        plannedDate: null,
        backlogWeekStart: null,
        positionKey: create.kind === "create" ? create.task.positionKey : task().positionKey,
        version: 1,
        revision: "2"
      });
      return jsonResponse(
        response({
          results: [
            {
              mutationId: create.mutationId,
              status: "applied",
              revision: "2"
            }
          ],
          changes: [{ kind: "upsert", revision: "2", task: canonical }],
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [], fetch: fetcher as typeof fetch })
    );
    await replica.initialize();
    await replica.create({
      id: createdId,
      title: "Clarify immediately",
      plannedDate: null,
      backlogWeekStart: null
    });

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      pendingCreates: [{ taskId: createdId }],
      tasks: [{ id: createdId, version: 0 }]
    });

    const synced = await replica.sync();

    expect(synced).toMatchObject({
      pendingCount: 0,
      pendingCreates: [],
      tasks: [{ id: createdId, version: 1 }]
    });
    await replica.purge();
    replica.close();
  });

  it("commits the projected task and semantic outbox mutation atomically", async () => {
    const databaseName = `replica-atomic-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(options(databaseName, { initialTasks: [task()] }));
    await replica.initialize();

    await replica.patch(task().id, { title: "Local title" });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "Local title" }]
    });
    replica.close();

    const reopened = createPlannerReplica(options(databaseName));
    await reopened.initialize();
    expect(reopened.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "Local title" }]
    });
    await reopened.purge();
    reopened.close();
  });

  it("reports every task whose local projection is ahead of the server", async () => {
    const databaseName = `replica-pending-ids-${crypto.randomUUID()}`;
    const createdId = "00000000-0000-4000-8000-0000000000aa";
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], online: () => false })
    );
    await replica.initialize();

    expect(replica.getSnapshot().pendingTaskIds).toEqual([]);

    await replica.setCompletion(task().id, true);
    await replica.create({
      id: createdId,
      title: "Captured offline",
      plannedDate: null,
      backlogWeekStart: null
    });
    await replica.patch(task().id, { title: "Renamed offline" });

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 3,
      pendingTaskIds: [createdId, task().id].sort()
    });

    await replica.purge();
    replica.close();
  });

  it("commits due, List, and label changes to the local projection before sync", async () => {
    const databaseName = `replica-task-metadata-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], online: () => false })
    );
    await replica.initialize();

    await replica.patch(task().id, { dueDate: "2026-08-12", dueTime: "09:30" });
    await replica.assignList(task().id, "00000000-0000-4000-8000-000000000004", 2);
    await replica.setLabels(task().id, [
      { id: "00000000-0000-4000-8000-000000000005", name: "Focus" }
    ]);

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 3,
      tasks: [
        {
          dueDate: "2026-08-12",
          dueTime: "09:30",
          listId: "00000000-0000-4000-8000-000000000004",
          labelIds: ["00000000-0000-4000-8000-000000000005"],
          labels: ["Focus"]
        }
      ]
    });
    await replica.purge();
    replica.close();
  });

  it("persists timeline starts locally and clears them when a task leaves a day", async () => {
    const databaseName = `replica-timeline-${crypto.randomUUID()}`;
    const initialTask = task({ plannedStartMinutes: null });
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [initialTask], online: () => false })
    );
    await replica.initialize();

    await replica.patch(initialTask.id, { plannedStartMinutes: 555 });
    expect(replica.getSnapshot().tasks[0]).toMatchObject({ plannedStartMinutes: 555 });
    await replica.place(initialTask.id, {
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      index: 0
    });
    expect(replica.getSnapshot().tasks[0]).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      plannedStartMinutes: null
    });
    await replica.purge();
    replica.close();
  });

  it("patches an unplaced checklist child from the offline replica", async () => {
    const databaseName = `replica-checklist-child-${crypto.randomUUID()}`;
    const parentId = "00000000-0000-4000-8000-000000000099";
    const childId = "00000000-0000-4000-8000-000000000098";
    const parent = task({
      id: parentId,
      title: "Prepare launch",
      checklistItems: [
        {
          id: childId,
          taskId: childId,
          title: "Confirm venue",
          completed: false,
          version: 1
        }
      ]
    });
    const child = task({
      id: childId,
      parentTaskId: parentId,
      title: "Confirm venue",
      plannedDate: null,
      plannedMinutes: 15
    });
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [parent, child], online: () => false })
    );
    await replica.initialize();

    await replica.patch(childId, { plannedMinutes: 25, title: "Confirm venue hours" });
    await replica.setCompletion(childId, true);

    expect(replica.getSnapshot().tasks.find(({ id }) => id === childId)).toMatchObject({
      parentTaskId: parentId,
      plannedDate: null,
      plannedMinutes: 25,
      title: "Confirm venue hours",
      completed: true
    });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === parentId)?.checklistTasks).toEqual([
      expect.objectContaining({
        id: childId,
        plannedMinutes: 25,
        title: "Confirm venue hours",
        completed: true
      })
    ]);
    expect(
      taskProjectionGroups(replica.getSnapshot().tasks.find(({ id }) => id === childId)!)
    ).toEqual([]);
    await replica.purge();
    replica.close();
  });

  it("persists a completed Timeline correction as one offline mutation", async () => {
    const databaseName = `replica-completed-timeline-${crypto.randomUUID()}`;
    const initialTask = task({
      plannedStartMinutes: 540,
      plannedMinutes: 30,
      completedAt: "2026-07-28T07:30:00.000Z"
    });
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [initialTask], online: () => false })
    );
    await replica.initialize();

    await replica.correctCompletedTimeline(initialTask.id, {
      plannedStartMinutes: 600,
      plannedMinutes: 45,
      completedAt: "2026-07-28T08:45:00.000Z"
    });

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [
        {
          plannedStartMinutes: 600,
          plannedMinutes: 45,
          completedAt: "2026-07-28T08:45:00.000Z"
        }
      ]
    });
    await replica.purge();
    replica.close();
  });

  it("settles a timeline start queued from a pre-timeline cached task", async () => {
    const databaseName = `replica-timeline-legacy-${crypto.randomUUID()}`;
    const legacyCachedTask = task();
    const uploadedRequests: PlannerSyncRequest[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      uploadedRequests.push(request);
      return jsonResponse(
        response({
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: "2"
          })),
          changes: [
            {
              kind: "upsert",
              revision: "2",
              task: task({ plannedStartMinutes: 545, revision: "2", version: 1 })
            }
          ],
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [legacyCachedTask],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();

    await replica.patch(legacyCachedTask.id, { plannedStartMinutes: 545 });
    await replica.sync();

    expect(uploadedRequests[0]?.mutations[0]).toMatchObject({
      kind: "patch",
      values: { plannedStartMinutes: 545 },
      expected: { plannedStartMinutes: null }
    });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ plannedStartMinutes: 545 }]
    });
    await replica.purge();
    replica.close();
  });

  it("reports offline without calling the sync endpoint", async () => {
    const databaseName = `replica-offline-${crypto.randomUUID()}`;
    const fetcher = vi.fn();
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        online: () => false,
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Queued" });

    await replica.sync();

    expect(replica.getSnapshot()).toMatchObject({ phase: "offline", pendingCount: 1 });
    expect(fetcher).not.toHaveBeenCalled();
    await replica.purge();
    replica.close();
  });

  it("surfaces and safely discards title-only local creates from the shared outbox", async () => {
    const databaseName = `replica-offline-capture-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        online: () => false
      })
    );
    await replica.initialize();
    const created = await replica.create({
      id: "00000000-0000-4000-8000-000000000099",
      title: "Route capture",
      plannedDate: null,
      backlogWeekStart: null
    });

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      pendingCreates: [
        {
          taskId: created.id,
          title: "Route capture",
          status: "waiting",
          reason: null
        }
      ]
    });

    const discarded = await replica.discardPendingCreate(created.id);

    expect(discarded).toMatchObject({
      id: created.id,
      title: "Route capture",
      plannedDate: null,
      backlogWeekStart: null
    });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      pendingCreates: []
    });
    expect(replica.getSnapshot().tasks).not.toContainEqual(
      expect.objectContaining({ id: created.id })
    );
    await replica.purge();
    replica.close();
  });

  it("persists every semantic task command across an offline restart", async () => {
    const databaseName = `replica-commands-${crypto.randomUUID()}`;
    const secondTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second",
      positionKey: positionKeyFromLegacySortKey(2048)
    });
    const first = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task(), secondTask],
        online: () => false
      })
    );
    await first.initialize();

    const created = await first.create({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Created offline",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await first.patch(created.id, { notes: "Retained locally" });
    await first.setCompletion(created.id, true);
    await first.place(created.id, {
      plannedDate: null,
      backlogWeekStart: null,
      index: 0
    });
    await first.delete(secondTask.id);

    expect(first.getSnapshot()).toMatchObject({
      phase: "offline",
      pendingCount: 5,
      tasks: [
        {
          id: created.id,
          notes: "Retained locally",
          completed: true,
          plannedDate: null
        },
        { id: task().id }
      ]
    });
    first.close();

    const reopened = createPlannerReplica(
      options(databaseName, {
        online: () => false
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot()).toMatchObject({
      phase: "offline",
      pendingCount: 5,
      tasks: [
        {
          id: created.id,
          notes: "Retained locally",
          completed: true,
          plannedDate: null
        },
        { id: task().id }
      ]
    });
    await reopened.purge();
    reopened.close();
  });

  it("keeps Braindump and weekly backlog placement distinct across an offline restart", async () => {
    const databaseName = `replica-weekly-backlog-${crypto.randomUUID()}`;
    const weeklyTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Already planned this week",
      plannedDate: null,
      backlogWeekStart: "2026-07-27"
    });
    const braindumpTask = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Still unplanned",
      plannedDate: null,
      backlogWeekStart: null
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [weeklyTask, braindumpTask],
        online: () => false
      })
    );
    await replica.initialize();

    const created = await replica.create({
      id: "00000000-0000-4000-8000-000000000004",
      title: "Planned offline",
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      dueDate: "2026-08-03",
      dueTime: "09:30"
    });
    expect(created).toMatchObject({
      backlogWeekStart: "2026-07-27",
      plannedDate: null,
      dueDate: "2026-08-03",
      dueTime: "09:30"
    });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === created.id)).toMatchObject({
      backlogWeekStart: "2026-07-27",
      plannedDate: null,
      dueDate: "2026-08-03",
      dueTime: "09:30",
      sortKey: 1024
    });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === braindumpTask.id)).toMatchObject({
      backlogWeekStart: null,
      plannedDate: null,
      sortKey: 1024
    });

    await replica.place(created.id, {
      plannedDate: null,
      backlogWeekStart: null,
      index: 1
    });
    expect(replica.getSnapshot()).toMatchObject({ phase: "offline", pendingCount: 2 });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === created.id)).toMatchObject({
      backlogWeekStart: null,
      plannedDate: null,
      sortKey: 2048
    });
    replica.close();

    const reopened = createPlannerReplica(
      options(databaseName, {
        online: () => false
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot().tasks.find(({ id }) => id === weeklyTask.id)).toMatchObject({
      backlogWeekStart: "2026-07-27",
      plannedDate: null,
      sortKey: 1024
    });
    expect(reopened.getSnapshot().tasks.find(({ id }) => id === created.id)).toMatchObject({
      backlogWeekStart: null,
      plannedDate: null,
      sortKey: 2048
    });
    await reopened.purge();
    reopened.close();
  });

  it("rejects invalid weekly backlog placement before writing the outbox", async () => {
    const databaseName = `replica-invalid-backlog-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        online: () => false
      })
    );
    await replica.initialize();

    await expect(
      replica.create({
        title: "Invalid overlap",
        plannedDate: "2026-07-28",
        backlogWeekStart: "2026-07-27"
      })
    ).rejects.toThrow("both a planned day and a weekly backlog");
    await expect(
      replica.create({
        title: "Invalid week",
        plannedDate: null,
        backlogWeekStart: "2026-07-28"
      })
    ).rejects.toThrow("must start on Monday");
    await expect(
      replica.create({
        title: "Invalid day",
        plannedDate: "2026-02-30",
        backlogWeekStart: null
      })
    ).rejects.toThrow("Expected a valid date");
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, tasks: [] });
    await replica.purge();
    replica.close();
  });

  it("atomically compacts an exhausted weekly backlog before placing", async () => {
    const databaseName = `replica-compaction-${crypto.randomUUID()}`;
    const first = task({
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      positionKey: formatPositionKey(100n)
    });
    const second = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second",
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      positionKey: formatPositionKey(101n)
    });
    const moving = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Moving",
      plannedDate: null,
      backlogWeekStart: null,
      positionKey: positionKeyFromLegacySortKey(1024)
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [first, second, moving],
        online: () => false
      })
    );
    await replica.initialize();

    await replica.place(moving.id, {
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      index: 1
    });

    expect(replica.getSnapshot()).toMatchObject({
      phase: "offline",
      pendingCount: 3
    });
    expect(
      replica.getSnapshot().syncTasks.map(({ id, positionKey }) => ({
        id,
        positionKey
      }))
    ).toEqual([
      {
        id: first.id,
        positionKey: positionKeyFromLegacySortKey(1024)
      },
      {
        id: moving.id,
        positionKey: positionKeyFromLegacySortKey(2048)
      },
      {
        id: second.id,
        positionKey: positionKeyFromLegacySortKey(3072)
      }
    ]);
    await replica.purge();
    replica.close();
  });

  it("rejects compaction if another account activates before the fallback transaction", async () => {
    const databaseName = `replica-stale-compaction-${crypto.randomUUID()}`;
    const firstTask = task({ positionKey: formatPositionKey(100n) });
    const secondTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second",
      positionKey: formatPositionKey(101n)
    });
    const moving = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Moving",
      plannedDate: null,
      backlogWeekStart: null,
      positionKey: positionKeyFromLegacySortKey(1024)
    });
    const stale = createPlannerReplica(
      options(databaseName, {
        initialTasks: [firstTask, secondTask, moving],
        online: () => false
      })
    );
    await stale.initialize();

    const current = createPlannerReplica(
      options(databaseName, {
        ownerId: "owner-two",
        initialTasks: [],
        syncScopeToken: "b".repeat(64),
        online: () => false
      })
    );
    await current.initialize();

    const compaction = stale as unknown as {
      compactAndPlace(
        taskId: string,
        input: {
          plannedDate: string | null;
          backlogWeekStart: string | null;
          index: number;
        }
      ): Promise<unknown>;
    };
    await expect(
      compaction.compactAndPlace(moving.id, {
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        index: 1
      })
    ).rejects.toThrow("The planner account changed.");
    expect(stale.getSnapshot()).toMatchObject({ pendingCount: 0 });

    await current.purge();
    current.close();
    await stale.purge();
    stale.close();
  });
});
