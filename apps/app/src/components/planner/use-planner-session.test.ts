import type { PlannerSyncRequest } from "@/lib/planner-sync-protocol";
import {
  createPlannerReplica,
  describe,
  expect,
  it,
  jsonResponse,
  options,
  response,
  task,
  vi
} from "@/lib/planner-replica-test-support";

import { retryPlannerReplicaSync } from "./use-planner-session";

function acknowledgingFetch() {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    return jsonResponse(
      response({
        results: request.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied" as const,
          revision: "2"
        })),
        cursor: "2"
      })
    );
  }) as typeof fetch;
}

describe("Planner Retry through the replica", () => {
  it("reports a completed user retry from the settled snapshot", async () => {
    const replica = createPlannerReplica(
      options(`planner-retry-success-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: acknowledgingFetch()
      })
    );
    await replica.initialize();
    await replica.setCompletion(task().id, true);

    // `retry()` itself resolves with the snapshot taken while the sync was still running.
    await expect(retryPlannerReplicaSync(replica)).resolves.toBe(true);
    expect(replica.getSnapshot()).toMatchObject({ phase: "idle", pendingCount: 0 });

    await replica.purge();
    replica.close();
  });

  it("reports a failed or offline retry as not completed", async () => {
    const failing = createPlannerReplica(
      options(`planner-retry-failure-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        fetch: vi.fn(async () => new Response(null, { status: 503 })) as typeof fetch
      })
    );
    await failing.initialize();
    await failing.setCompletion(task().id, true);
    await expect(retryPlannerReplicaSync(failing)).resolves.toBe(false);
    expect(failing.getSnapshot().pendingCount).toBe(1);
    await failing.purge();
    failing.close();

    const offline = createPlannerReplica(
      options(`planner-retry-offline-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        online: () => false,
        fetch: acknowledgingFetch()
      })
    );
    await offline.initialize();
    await expect(retryPlannerReplicaSync(offline)).resolves.toBe(false);
    await offline.purge();
    offline.close();
  });
});
