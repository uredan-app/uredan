import {
  createPlannerReplica,
  describe,
  expect,
  it,
  jsonResponse,
  options,
  response,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";

const listId = "00000000-0000-4000-8000-0000000000aa";

describe("retrying a rejected List assignment", () => {
  it("uses the List version this device last read instead of the rejected one", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        response({
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "conflict" as const,
            reason: "changed-field" as const,
            fields: ["listId"],
            serverTask: task()
          })),
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(`replica-assign-retry-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.updateTaskMetadataCatalog({
      lists: [{ id: listId, name: "Work", icon: null, colorToken: null, version: 3 }]
    });
    await replica.assignList(task().id, listId, 3);
    await replica.sync();
    const conflict = replica.getSnapshot().conflicts[0]!;
    expect(conflict).toMatchObject({ fields: ["listId"] });

    // The List changed elsewhere; the device's refreshed catalog has its current version.
    await replica.updateTaskMetadataCatalog({
      lists: [{ id: listId, name: "Work", icon: null, colorToken: null, version: 7 }]
    });
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation)).toEqual([
      expect.objectContaining({ kind: "assign-list", listId, expectedListVersion: 7 })
    ]);

    await replica.purge();
    replica.close();
  });
});
