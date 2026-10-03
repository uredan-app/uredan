import {
  describe,
  expect,
  it,
  vi,
  createPlannerReplica,
  options,
  response,
  jsonResponse,
  task,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import { SyncActivityTracker } from "./sync-activity";

describe("actual replica sync activity", () => {
  it("counts acknowledged mutations and received pages without finishing between pages", async () => {
    const tracker = new SyncActivityTracker();
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(tracker.getSnapshot()[0]?.status).toBe("syncing");
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      call += 1;
      return jsonResponse(
        response({
          results: request.mutations.map((mutation) => ({
            mutationId: mutation.mutationId,
            status: "applied" as const,
            revision: "2"
          })),
          changes: [{ kind: "upsert", revision: "2", task: task({ revision: "2" }) }],
          hasMore: call === 1,
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(`activity-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch,
        syncActivity: tracker
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Local change" });
    await replica.sync();
    expect(tracker.getSnapshot()).toHaveLength(1);
    expect(tracker.getSnapshot()[0]).toMatchObject({
      label: "Tasks",
      status: "succeeded",
      counts: [{ value: 1 }, { value: 2 }, { value: 2 }]
    });
    await replica.purge();
    replica.close();
  });

  it("keeps one start across retries and reports failure without losing pending work", async () => {
    const tracker = new SyncActivityTracker();
    const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
    const replica = createPlannerReplica(
      options(`activity-error-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch,
        retryDelaysMs: [0, 0],
        syncActivity: tracker
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Retain local change" });
    await expect(replica.sync()).rejects.toThrow("unavailable");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(tracker.getSnapshot()).toHaveLength(1);
    expect(tracker.getSnapshot()[0]).toMatchObject({
      status: "failed",
      counts: [{ value: 0 }, { value: 0 }, { value: 0 }]
    });
    expect(replica.getSnapshot().pendingCount).toBe(1);
    await replica.purge();
    replica.close();
  });
});
