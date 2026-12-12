// @vitest-environment happy-dom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createPlannerReplica,
  PlannerTabReplicaRegistry,
  type PlannerReplica,
  type PlannerTabReplicaOptions
} from "@/lib/planner-replica";
import {
  entitlement,
  indexedDB,
  instant,
  options,
  task,
  type PlannerSyncRequest
} from "@/lib/planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncMutation } from "@/lib/planner-sync-protocol";
import { addChecklistItemsCommand } from "@/lib/task-commands/checklist";

import { PlannerTabReplicaContext, usePlannerTabReplica } from "./use-planner-tab-replica";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * Planner (`use-planner-session.ts`) and Tasks (`tasks-client.tsx`) build their replica only
 * through `usePlannerTabReplica`, inside the product shell's registry or, for an isolated
 * surface, without one; the offline Tasks shell and server rendering call the page-facing
 * `createPlannerReplica` directly. Each must hand Review's Retry the registered rebuilders: the
 * Background Sync drain alone builds a replica without them.
 */

const parentId = "00000000-0000-4000-8000-000000000001";
const advertised = [
  "v1",
  "mutation:checklist-add",
  "mutation:checklist-reorder",
  "mutation:checklist-remove",
  "mutation:checklist-restore"
].join(", ");

function body(values: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "5",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

/** Tab options as Planner and Tasks pass them, with a server that conflicts once asked to. */
function tabOptions() {
  const server = { conflict: false };
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const reply =
      request.mutations.length > 0 && server.conflict
        ? body({
            cursor: "6",
            results: request.mutations.map(({ mutationId }) => ({
              mutationId,
              status: "conflict",
              reason: "changed-field",
              fields: ["checklist"],
              serverTask: task({ id: parentId, revision: "4" })
            }))
          })
        : body();
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `tab-replica-retry-${crypto.randomUUID()}`;
  cleanup.push(() => {
    indexedDB.deleteDatabase(databaseName);
  });
  const { online: _online, ...replicaOptions } = options(databaseName, {
    initialTasks: [task({ id: parentId })],
    fetch: fetcher as typeof fetch
  });
  const tab: PlannerTabReplicaOptions = { ...replicaOptions, syncLeadership: false };
  return { tab, server };
}

/** Renders `usePlannerTabReplica` as Planner and Tasks call it, and returns its replica. */
async function hookReplica(
  tab: PlannerTabReplicaOptions,
  registry: PlannerTabReplicaRegistry | null
): Promise<PlannerReplica> {
  let replica: PlannerReplica | null = null;
  function Surface() {
    replica = usePlannerTabReplica(tab);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      registry ? (
        <PlannerTabReplicaContext.Provider value={registry}>
          <Surface />
        </PlannerTabReplicaContext.Provider>
      ) : (
        <Surface />
      )
    )
  );
  cleanup.push(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  return replica!;
}

/** A checklist add that conflicts, then Review's Retry, which must queue it again. */
async function retriesARegisteredKind(replica: PlannerReplica, server: { conflict: boolean }) {
  cleanup.push(() => replica.close());
  await replica.initialize();
  await replica.sync();
  const result = await addChecklistItemsCommand(
    { replica, online: true },
    { parentId, titles: ["Pack"], createId: () => crypto.randomUUID() }
  );
  expect(result.route).toBe("outbox");
  server.conflict = true;
  await replica.sync();
  server.conflict = false;
  const [conflict] = replica.getSnapshot().conflicts;
  expect(conflict).toMatchObject({ status: "conflict", fields: ["checklist"] });

  await expect(replica.resolveConflict(conflict!.mutationId, "retry")).resolves.toBe(true);

  expect(replica.getSnapshot().conflicts).toEqual([]);
  const queued = replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation);
  expect(queued).toEqual([
    expect.objectContaining({ kind: "checklist-add", taskId: parentId, baseRevision: "4" })
  ]);
  expect((queued[0] as SyncMutation).mutationId).not.toBe(conflict!.mutationId);
}

describe("Review's Retry in the page replicas", () => {
  it("retries a registered kind in the product shell's tab replica", async () => {
    const { tab, server } = tabOptions();
    const replica = await hookReplica(tab, new PlannerTabReplicaRegistry(0));
    await retriesARegisteredKind(replica, server);
  });

  it("retries a registered kind in an isolated surface's replica", async () => {
    const { tab, server } = tabOptions();
    const replica = await hookReplica(tab, null);
    await retriesARegisteredKind(replica, server);
  });

  it("retries a registered kind in a replica from the page-facing factory", async () => {
    const { tab, server } = tabOptions();
    await retriesARegisteredKind(createPlannerReplica(tab), server);
  });
});
