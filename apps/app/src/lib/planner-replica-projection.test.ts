import {
  describe,
  expect,
  it,
  vi,
  IDBKeyRange,
  indexedDB,
  taskProjectionGroups,
  createPlannerReplica,
  loadLatestPlannerReplicaBootstrap,
  syncTasksToPlannerTasks,
  ownerId,
  instant,
  task,
  options,
  bootstrap,
  response,
  jsonResponse,
  removeTaskProjectionVersion,
  type PlannerSyncRequest
} from "./planner-replica-test-support";

describe("planner browser replica projections and hydration", () => {
  it("joins locally replicated checklist relationships to full child tasks", () => {
    const parentId = "00000000-0000-4000-8000-000000000099";
    const childId = "00000000-0000-4000-8000-000000000098";
    const projected = syncTasksToPlannerTasks([
      task({
        id: parentId,
        title: "Prepare launch",
        checklistItems: [
          {
            id: "00000000-0000-4000-8000-000000000097",
            taskId: childId,
            title: "Confirm venue",
            completed: false,
            version: 1
          }
        ]
      }),
      task({
        id: childId,
        parentTaskId: parentId,
        title: "Confirm venue",
        plannedMinutes: 45,
        notes: "Call the venue manager"
      })
    ]);

    expect(projected.find(({ id }) => id === parentId)?.checklistTasks).toEqual([
      expect.objectContaining({
        id: childId,
        parentTaskId: parentId,
        title: "Confirm venue",
        plannedMinutes: 45,
        notes: "Call the venue manager"
      })
    ]);
  });

  it("keeps unplaced checklist children out of Braindump after hydration", () => {
    const parentTaskId = "00000000-0000-4000-8000-000000000099";
    const unplannedChildId = "00000000-0000-4000-8000-000000000097";
    const plannedChildId = "00000000-0000-4000-8000-000000000098";
    const hydrated = syncTasksToPlannerTasks([
      task({
        id: unplannedChildId,
        parentTaskId,
        plannedDate: null
      }),
      task({
        id: plannedChildId,
        parentTaskId,
        plannedDate: "2026-07-29"
      })
    ]);
    const unplanned = hydrated.find(({ id }) => id === unplannedChildId)!;
    const planned = hydrated.find(({ id }) => id === plannedChildId)!;

    expect(unplanned).toMatchObject({ parentTaskId, plannedDate: null });
    expect(taskProjectionGroups(unplanned)).toEqual([]);
    expect(planned).toMatchObject({ parentTaskId, plannedDate: "2026-07-29" });
    expect(taskProjectionGroups(planned)).toEqual(["2026-07-29"]);
  });

  it("fully rehydrates an older cached projection before a property edit can reveal parent metadata", async () => {
    const databaseName = `replica-task-projection-${crypto.randomUUID()}`;
    const parentTaskId = "00000000-0000-4000-8000-000000000099";
    const child = task({
      id: "00000000-0000-4000-8000-000000000097",
      parentTaskId: undefined,
      plannedDate: null,
      revision: "2"
    });
    const absent = task({
      id: "00000000-0000-4000-8000-000000000096",
      title: "Removed elsewhere",
      plannedDate: null,
      revision: "1"
    });
    const initialFetch = vi.fn(async () => jsonResponse(response({ cursor: "9" })));
    let online = true;
    const legacyReplica = createPlannerReplica(
      options(databaseName, {
        cursor: "8",
        initialTasks: [child, absent],
        bootstrap: bootstrap(),
        fetch: initialFetch as typeof fetch,
        online: () => online
      })
    );
    await legacyReplica.initialize();
    await legacyReplica.sync();
    expect(legacyReplica.getSnapshot().tasks.map(({ id }) => id)).toEqual([absent.id, child.id]);
    expect(legacyReplica.getSnapshot().tasks.find(({ id }) => id === child.id)).not.toHaveProperty(
      "parentTaskId"
    );

    online = false;
    await legacyReplica.patch(child.id, { plannedMinutes: 5 });
    expect(legacyReplica.getSnapshot()).toMatchObject({ pendingCount: 1 });
    legacyReplica.close();
    await removeTaskProjectionVersion(databaseName);

    let recoveryRequest: PlannerSyncRequest | null = null;
    const recoveryFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      recoveryRequest = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      const pending = recoveryRequest.mutations[0]!;
      return jsonResponse(
        response({
          results: [
            {
              mutationId: pending.mutationId,
              status: "applied",
              revision: "3"
            }
          ],
          changes: [
            {
              kind: "upsert",
              revision: "3",
              task: task({
                ...child,
                parentTaskId,
                plannedMinutes: 5,
                revision: "3"
              })
            }
          ],
          cursor: "10"
        })
      );
    });
    const recovered = createPlannerReplica(
      options(databaseName, { fetch: recoveryFetch as typeof fetch })
    );
    await recovered.initialize();
    expect(recovered.getSnapshot().tasks.map(({ id }) => id)).toEqual([absent.id, child.id]);
    expect(recovered.getSnapshot().tasks.find(({ id }) => id === child.id)).toMatchObject({
      plannedMinutes: 5
    });
    expect(recovered.getSnapshot().tasks.find(({ id }) => id === child.id)).not.toHaveProperty(
      "parentTaskId"
    );
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId, bootstrap: bootstrap() });

    await recovered.sync();

    expect(recoveryRequest).toMatchObject({
      cursor: null,
      continuation: null,
      mutations: [
        expect.objectContaining({
          kind: "patch",
          taskId: child.id,
          values: { plannedMinutes: 5 }
        })
      ]
    });
    expect(recovered.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [expect.objectContaining({ id: child.id, parentTaskId, plannedMinutes: 5 })]
    });
    expect(taskProjectionGroups(recovered.getSnapshot().tasks[0]!)).toEqual([]);
    recovered.close();

    let incrementalRequest: PlannerSyncRequest | null = null;
    const incrementalFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      incrementalRequest = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(response({ cursor: "10" }));
    });
    const reopened = createPlannerReplica(
      options(databaseName, { fetch: incrementalFetch as typeof fetch })
    );
    await reopened.initialize();
    await reopened.sync();
    expect(incrementalRequest).toMatchObject({ cursor: "10", continuation: null });
    reopened.close();
  });

  it("keeps synchronized Google Calendar provenance on planner tasks", () => {
    const origin = {
      kind: "google_calendar" as const,
      externalHref: "https://calendar.google.com/calendar/event?eid=focus-block"
    };

    expect(syncTasksToPlannerTasks([task({ origin })])[0]).toMatchObject({ origin });
  });
});
