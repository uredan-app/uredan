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

/**
 * ADR 0055 "Delete wins" on the device: a List or label removed elsewhere settles the change that
 * named it as a `deleted` conflict that keeps the active task. The rollback restores the server's
 * copy, so the task keeps its List, labels, and due date, and discarding the change keeps them.
 */
const keptListId = "00000000-0000-4000-8000-0000000000a1";
const goneListId = "00000000-0000-4000-8000-0000000000a2";
const kept = { id: "00000000-0000-4000-8000-0000000000b1", name: "Kept" };
const gone = { id: "00000000-0000-4000-8000-0000000000b2", name: "Gone" };
const serverTask = task({
  listId: keptListId,
  labels: [kept],
  dueDate: "2026-07-30",
  revision: "4",
  version: 4
});

/** A server that settles every uploaded change as a `deleted` conflict on `field`. */
function removedReferenceServer(field: "listId" | "labels") {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    return jsonResponse(
      response({
        results: request.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "conflict" as const,
          reason: "deleted" as const,
          fields: [field],
          serverTask
        })),
        cursor: "5"
      })
    );
  });
}

describe("a change to a List or label removed elsewhere", () => {
  it.each([
    {
      field: "listId" as const,
      change: (replica: ReturnType<typeof createPlannerReplica>) =>
        replica.assignList(serverTask.id, goneListId, 2),
      local: { listId: goneListId }
    },
    {
      field: "labels" as const,
      change: (replica: ReturnType<typeof createPlannerReplica>) =>
        replica.setLabels(serverTask.id, [kept, gone]),
      local: { labelIds: [kept.id, gone.id] }
    }
  ])(
    "rolls a $field change back to the server's task and keeps it when discarded",
    async ({ field, change, local }) => {
      const replica = createPlannerReplica(
        options(`replica-removed-reference-${crypto.randomUUID()}`, {
          initialTasks: [serverTask],
          fetch: removedReferenceServer(field) as typeof fetch
        })
      );
      await replica.initialize();
      await change(replica);
      expect(replica.getSnapshot().tasks).toEqual([expect.objectContaining(local)]);

      await replica.sync();
      const snapshot = replica.getSnapshot();
      expect(snapshot.conflicts).toEqual([
        expect.objectContaining({
          taskId: serverTask.id,
          status: "conflict",
          reason: "deleted",
          fields: [field],
          serverTask: expect.objectContaining({ listId: keptListId, labels: [kept] })
        })
      ]);
      // The task is still active, with the server's List, labels, and due date.
      const rolledBack = {
        id: serverTask.id,
        listId: keptListId,
        labelIds: [kept.id],
        labels: [kept.name],
        dueDate: "2026-07-30"
      };
      expect(snapshot.tasks).toEqual([expect.objectContaining(rolledBack)]);
      expect(snapshot.queuedChanges).toEqual([]);

      await expect(
        replica.resolveConflict(snapshot.conflicts[0]!.mutationId, "discard")
      ).resolves.toBe(true);
      expect(replica.getSnapshot().conflicts).toEqual([]);
      expect(replica.getSnapshot().tasks).toEqual([expect.objectContaining(rolledBack)]);
      expect(replica.getSnapshot().queuedChanges).toEqual([]);

      await replica.purge();
      replica.close();
    }
  );
});
