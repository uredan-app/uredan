import { IDBFactory } from "fake-indexeddb";
import { afterEach, vi } from "vitest";

vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const { withTestEntityMutations } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutations(await importOriginal());
});
vi.mock("./planner-sync-protocol/entity-schemas", async (importOriginal) => {
  const { withTestEntityMutationSchemas } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutationSchemas(await importOriginal());
});

import {
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  it,
  options,
  response,
  task,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  networkSessionVerification,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import type { PlannerReplica } from "./planner-replica";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";

/**
 * ADR 0055 entity mutations across tabs (PR #806 review): an entity-only write commits no task
 * row, yet a follower's queued change reaches its peers and the sync leader uploads it.
 */

afterEach(() => resetTabCoordination());

const listA = "a0000000-0000-4000-8000-00000000000a";
type Tab = { replica: PlannerReplica; fetch: ReturnType<typeof vi.fn> };

function acknowledgingFetch() {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    return new Response(
      JSON.stringify(
        response({
          cursor: "2",
          results: body.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied" as const,
            revision: "2"
          }))
        })
      ),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-uredan-sync-features": "v1, entity:list, mutation:list-create"
        }
      }
    );
  });
}

async function openTabs(count: number, databaseName: string, factory = new IDBFactory()) {
  const tabs: Tab[] = [];
  for (let index = 0; index < count; index += 1) {
    const fetcher = acknowledgingFetch();
    const replica = createPlannerReplica({
      ...options(databaseName, {
        indexedDB: factory,
        IDBKeyRange,
        initialTasks: [task()],
        cursor: "1",
        fetch: fetcher as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
      }),
      syncLeadership: true
    });
    await replica.initialize();
    tabs.push({ replica, fetch: fetcher });
  }
  await Promise.all(
    tabs.map(({ replica }) =>
      (replica as unknown as { leadership: { start(): Promise<void> } | null }).leadership?.start()
    )
  );
  await vi.waitFor(() => {
    expect(tabs.filter(({ replica }) => replica.isSyncLeader)).toHaveLength(1);
  });
  return tabs.sort(
    (left, right) => Number(right.replica.isSyncLeader) - Number(left.replica.isSyncLeader)
  );
}

function uploadedKinds(fetcher: Tab["fetch"]): string[] {
  return fetcher.mock.calls.flatMap(([, init]) =>
    (
      JSON.parse(String((init as RequestInit | undefined)?.body)) as PlannerSyncRequest
    ).mutations.map(({ kind }) => kind)
  );
}

describe("entity mutations across tabs (ADR 0055)", () => {
  it("shows a follower's entity mutation to peers and lets the leader upload it", async () => {
    installTabCoordination(new TestLockManager());
    const [leader, follower, other] = await openTabs(
      3,
      `replica-entity-tabs-${crypto.randomUUID()}`
    );
    // The leader's sync stores the advertisement every tab's writes read.
    await leader!.replica.sync();
    await follower!.replica.write((write) =>
      write.appendEntity({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        entityKind: "list",
        entityId: listA,
        baseRevision: null,
        kind: "list-create",
        name: "Errands"
      })
    );
    expect(follower!.replica.getSnapshot().pendingCount).toBe(1);
    // The leader learns of the write from the follower's notice, though no task row changed.
    await vi.waitFor(() => {
      expect(uploadedKinds(leader!.fetch)).toEqual(["list-create"]);
    });
    await vi.waitFor(() => {
      for (const tab of [leader, follower, other]) {
        expect(tab!.replica.getSnapshot().pendingCount).toBe(0);
      }
    });
    expect(follower!.fetch).not.toHaveBeenCalled();
    for (const tab of [leader, follower, other]) tab!.replica.close();
  });
});
