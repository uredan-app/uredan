import { afterEach } from "vitest";

import {
  bootstrap,
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  indexedDB,
  it,
  jsonResponse,
  options,
  ownerId,
  task,
  vi
} from "./planner-replica-test-support";
import {
  ReplicaDatabase,
  SESSION_ACTIVATION_META_KEY,
  TASK_PROJECTION_VERSION
} from "./planner-replica/storage";

/**
 * The opt-in `backgroundDrain` option (ADR 0057 B): the drain's replica skips the session
 * activation it already verified and never migrates or creates stored state. A tab, which never
 * sets it, keeps activating and migrating exactly as before.
 */

const databases: string[] = [];

afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/** A replica a tab of this build left, then stored as `projectionVersion`. */
async function storedReplica(projectionVersion: number) {
  const databaseName = `replica-drain-option-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const tab = createPlannerReplica({
    ...options(databaseName, { bootstrap: bootstrap(), initialTasks: [task()], cursor: "10" }),
    syncLeadership: false
  });
  await tab.initialize();
  tab.close();
  const storage = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
  await storage.meta.update(ownerId, { taskProjectionVersion: projectionVersion });
  return { databaseName, storage };
}

function sessionCheck() {
  return vi.fn(async () => jsonResponse({ ownerId })) as unknown as typeof fetch & {
    mock: { calls: unknown[] };
  };
}

describe("backgroundDrain replica option", () => {
  it.each([
    ["an older", TASK_PROJECTION_VERSION - 1],
    ["a newer", TASK_PROJECTION_VERSION + 1]
  ])("leaves %s stored projection alone, where a tab migrates it", async (_label, version) => {
    const drained = await storedReplica(version);
    const verify = sessionCheck();
    const drain = createPlannerReplica({
      ...options(drained.databaseName, { sessionVerificationFetch: verify }),
      backgroundDrain: true,
      syncLeadership: false
    });
    await expect(drain.initialize()).rejects.toThrow();
    drain.close();
    expect(verify.mock.calls).toHaveLength(0);
    expect(await drained.storage.meta.get(ownerId)).toMatchObject({
      taskProjectionVersion: version,
      cursor: "10"
    });
    drained.storage.close();

    // A tab without the option activates the session and replaces the projection, as before.
    const opened = await storedReplica(version);
    const tabVerify = sessionCheck();
    const tab = createPlannerReplica({
      ...options(opened.databaseName, { sessionVerificationFetch: tabVerify }),
      syncLeadership: false,
      projectionProbeTimeoutMs: 1
    });
    await tab.initialize();
    tab.close();
    expect(tabVerify.mock.calls).toHaveLength(1);
    expect(await opened.storage.meta.get(ownerId)).toMatchObject({
      taskProjectionVersion: TASK_PROJECTION_VERSION,
      cursor: null
    });
    opened.storage.close();
  });

  it("opens this build's projection without activating the session again", async () => {
    const { databaseName, storage } = await storedReplica(TASK_PROJECTION_VERSION);
    const verify = sessionCheck();
    const drain = createPlannerReplica({
      ...options(databaseName, { sessionVerificationFetch: verify }),
      backgroundDrain: true,
      syncLeadership: false
    });
    await drain.initialize();
    expect(drain.getSnapshot().tasks).toHaveLength(1);
    drain.close();
    expect(verify.mock.calls).toHaveLength(0);
    expect(await storage.meta.get(SESSION_ACTIVATION_META_KEY)).toBeUndefined();
    expect(await storage.meta.get(ownerId)).toMatchObject({ cursor: "10" });
    storage.close();
  });

  it("never creates the owner's record", async () => {
    const { databaseName, storage } = await storedReplica(TASK_PROJECTION_VERSION);
    await storage.meta.delete(ownerId);
    const drain = createPlannerReplica({
      ...options(databaseName),
      backgroundDrain: true,
      syncLeadership: false
    });
    await expect(drain.initialize()).rejects.toThrow();
    drain.close();
    expect(await storage.meta.get(ownerId)).toBeUndefined();
    storage.close();
  });
});
