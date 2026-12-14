import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  IDBKeyRange,
  indexedDB,
  instant,
  it,
  options,
  ownerId,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import { positionKeyFromLegacySortKey } from "./planner-position";
import type { PlannerReplica } from "./planner-replica";
import { renameRefusedCreate, useExistingEntity } from "./planner-replica/page-replica";
import { ReplicaDatabase, syncLockName } from "./planner-replica/storage";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncEntityPayloads } from "./planner-sync-protocol";
import { TakenNameResolutionError } from "./planner-sync-protocol/entity-name-collision";

/**
 * Use existing and Rename for a label or saved-view create the server refused because its name
 * is taken (ADR 0055, Track B step B3b): the real page replica against a scripted `/api/sync`
 * that serves labels and saved views, and, like the server since #910, leaves every change of
 * the request that names the refused label unsettled, without a receipt.
 */

const taskId = "d0000000-0000-4000-8000-00000000000d";
const existing = "b0000000-0000-4000-8000-000000000001";
const created = "b0000000-0000-4000-8000-000000000002";
const view = "c0000000-0000-4000-8000-000000000001";

const advertised = [
  "v1",
  "entity:list",
  "entity:label",
  "entity:saved-view",
  "mutation:label-create",
  "mutation:label-update",
  "mutation:label-move",
  "mutation:label-set-archived",
  "mutation:saved-view-create",
  "mutation:saved-view-update",
  "mutation:saved-view-move",
  "mutation:saved-view-set-archived",
  "mutation:split-duration"
].join(", ");

type Label = SyncEntityPayloads["label"];
type SavedView = SyncEntityPayloads["saved-view"];

function savedView(id: string, name: string): SavedView {
  return {
    id,
    name,
    definition: { filters: [] },
    sortKey: 1024,
    archivedAt: null,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };
}

function label(id: string, name: string, overrides: Partial<Label> = {}): Label {
  return {
    id,
    listId: null,
    name,
    normalizedName: name.toLowerCase(),
    icon: null,
    colorToken: "teal",
    sortKey: null,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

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

function snapshot(entityKind: string, entities: { id: string }[]) {
  return {
    entityKind,
    revision: "5",
    entities: entities.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
    next: null
  };
}

const databases: string[] = [];
afterEach(async () => {
  resetTabCoordination();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

type Mutation = PlannerSyncRequest["mutations"][number] & Record<string, unknown>;

/**
 * The server: it applies the task's create; answers a label create named like a label it has
 * with `conflict/already-exists` and leaves the rest of that request unsettled; and applies
 * everything else.
 */
function scriptedServer(labels: Label[], views: SavedView[] = []) {
  const uploads: Mutation[][] = [];
  /** Label IDs the server already has, so it refuses their create whatever the name. */
  const refusedIds = new Set<string>();
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const headers = init?.headers as Record<string, string>;
    const mutations = request.mutations as Mutation[];
    let reply = body(
      headers["x-uredan-sync-entity-snapshot"]
        ? {
            entitySnapshots: [
              snapshot("list", []),
              snapshot("label", labels),
              snapshot("saved-view", views)
            ]
          }
        : {}
    );
    if (mutations.length > 0) {
      uploads.push(mutations);
      const taken = mutations.find(
        (mutation) =>
          (mutation.kind === "label-create" &&
            (refusedIds.has(mutation.entityId as string) ||
              labels.some(
                ({ normalizedName }) =>
                  normalizedName === (mutation.label as { name: string }).name.trim().toLowerCase()
              ))) ||
          (mutation.kind === "saved-view-create" &&
            views.some(
              ({ name }) =>
                name.toLowerCase() === (mutation.view as { name: string }).name.trim().toLowerCase()
            ))
      );
      reply = body({
        cursor: "6",
        results: taken
          ? [
              {
                mutationId: taken.mutationId,
                status: "conflict",
                reason: "already-exists",
                fields: [],
                serverTask: null
              }
            ]
          : mutations.map(({ mutationId }) => ({ mutationId, status: "applied", revision: "6" })),
        changes: mutations.some(({ kind }) => kind === "create")
          ? [{ kind: "upsert", revision: "6", task: task({ id: taskId, revision: "6" }) }]
          : []
      });
    }
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  return { fetcher, uploads, refusedIds };
}

async function replicaWith(labels: Label[], views: SavedView[] = []) {
  const locks = installTabCoordination(new TestLockManager());
  const server = scriptedServer(labels, views);
  const databaseName = `replica-taken-name-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const open = () =>
    createPlannerReplica(
      options(databaseName, {
        fetch: server.fetcher as typeof fetch,
        syncLeadership: false
      } as never)
    );
  const replica = open();
  await replica.initialize();
  // The first sync learns the advertisement, the next bootstraps the labels and saved views.
  await replica.sync();
  await replica.sync();
  await replica.create({
    id: taskId,
    title: "Call the plumber",
    plannedDate: "2026-07-28",
    backlogWeekStart: null
  });
  await replica.sync();
  server.uploads.length = 0;
  return { replica, open, locks, databaseName, ...server };
}

async function queueLabelCreate(replica: PlannerReplica, name = "calls") {
  const { result } = await replica.write((write) =>
    write.appendEntity({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "label",
      entityId: created,
      baseRevision: null,
      kind: "label-create",
      label: { listId: null, name, icon: null, colorToken: "rose" }
    } as never)
  );
  return result;
}

async function queueOwnRename(replica: PlannerReplica, from: string, to: string) {
  await replica.write((write) =>
    write.appendEntity({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "label",
      entityId: created,
      baseRevision: "0",
      kind: "label-update",
      values: { name: to },
      expected: { name: from }
    } as never)
  );
}

async function queueViewNaming(replica: PlannerReplica, labelId: string) {
  await replica.write((write) =>
    write.appendEntity({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "saved-view",
      entityId: view,
      baseRevision: null,
      kind: "saved-view-create",
      view: {
        name: "Phone calls",
        definition: { filters: [{ field: "label", ids: [labelId] }] },
        sortKey: 1024
      }
    } as never)
  );
}

async function storedQueue(databaseName: string) {
  const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
  const records = (await database.outbox.where("ownerId").equals(ownerId).toArray()).sort(
    (left, right) => left.sequenceKey.localeCompare(right.sequenceKey)
  );
  database.close();
  return records.map(({ mutationId, sequenceKey, mutation }) => ({
    mutationId,
    sequenceKey,
    mutation: mutation as unknown as Mutation
  }));
}

/** A label create refused for its name, and its waiting changes, as Review shows them. */
async function refusedCreate(replica: PlannerReplica, withView: boolean) {
  const create = await queueLabelCreate(replica);
  await replica.setLabels(taskId, [{ id: created, name: "calls" }] as never);
  await queueOwnRename(replica, "calls", "Phone");
  await replica.patch(taskId, { title: "Plumber" });
  if (withView) await queueViewNaming(replica, created);
  await replica.sync();
  const snapshot = replica.getSnapshot();
  expect(snapshot.syncError).toBeNull();
  expect(snapshot.conflicts).toEqual([
    expect.objectContaining({ mutationId: create.mutationId, reason: "already-exists" })
  ]);
  expect(snapshot.queuedChanges.every(({ heldBy }) => heldBy === create.mutationId)).toBe(true);
  return create;
}

describe("Use existing for a label create refused for its name (B3b)", () => {
  it("points the waiting changes at the existing label in place, sets aside the new label's own edit, and syncs the rest in order", async () => {
    const { replica, databaseName, uploads } = await replicaWith([label(existing, "Calls")]);
    const create = await refusedCreate(replica, true);
    const before = await storedQueue(databaseName);
    expect(before.map(({ mutation }) => mutation.kind)).toEqual([
      "set-labels",
      "label-update",
      "patch",
      "saved-view-create"
    ]);
    uploads.length = 0;

    await useExistingEntity(replica, create.mutationId, existing);

    const after = await storedQueue(databaseName);
    // The waiting changes keep their identity and their place in the queue.
    expect(after.map(({ mutationId, sequenceKey }) => [mutationId, sequenceKey])).toEqual(
      before
        .filter(({ mutation }) => mutation.kind !== "label-update")
        .map(({ mutationId, sequenceKey }) => [mutationId, sequenceKey])
    );
    expect(after[0]!.mutation).toMatchObject({
      kind: "set-labels",
      labels: [{ id: existing, name: "Calls" }]
    });
    expect(after[2]!.mutation).toMatchObject({
      kind: "saved-view-create",
      view: { definition: { filters: [{ field: "label", ids: [existing] }] } }
    });
    // The new label's own rename has nothing to apply to: it is set aside, restorable.
    const snapshot = replica.getSnapshot();
    expect(snapshot.conflicts).toEqual([
      expect.objectContaining({
        status: "paused",
        reason: "set-aside",
        taskTitle: "Phone",
        mutation: expect.objectContaining({ kind: "label-update", entityId: created }),
        queuedRecord: expect.objectContaining({ sequenceKey: before[1]!.sequenceKey })
      })
    ]);
    expect(snapshot.queuedChanges.map(({ heldBy }) => heldBy ?? null)).toEqual([null, null, null]);
    expect(replica.getTask(taskId)).toMatchObject({ labels: ["Calls"], labelIds: [existing] });

    await replica.sync();
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.map(({ mutationId, kind }) => [mutationId, kind])).toEqual(
      after.map(({ mutationId, mutation }) => [mutationId, mutation.kind])
    );
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    replica.close();
  });

  it("points a waiting split's copy at the existing label, so the copy shows it before the next pull", async () => {
    const { replica, databaseName } = await replicaWith([label(existing, "Calls")]);
    const copy = "d0000000-0000-4000-8000-00000000000e";
    const create = await queueLabelCreate(replica);
    await replica.setLabels(taskId, [{ id: created, name: "calls" }] as never);
    // As the split command queues it: the copy takes the source's labels on this device.
    await replica.write((write) =>
      write.append({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        taskId,
        baseRevision: "6",
        kind: "split-duration",
        createdTaskId: copy,
        originalPlannedMinutes: 40,
        createdPlannedMinutes: 20,
        expectedPlannedMinutes: 60,
        created: {
          title: "Call the plumber",
          notes: null,
          priority: "none",
          plannedDate: "2026-07-28",
          backlogWeekStart: null,
          plannedStartMinutes: null,
          positionKey: positionKeyFromLegacySortKey(1536),
          organizationSortKey: 1536,
          listId: null,
          dueDate: null,
          dueTime: null,
          labels: [{ id: created, name: "calls" }]
        },
        affectedTaskIds: [copy]
      } as never)
    );
    await replica.sync();
    expect(replica.getSnapshot().queuedChanges.map(({ heldBy }) => heldBy)).toEqual([
      create.mutationId,
      create.mutationId
    ]);

    await useExistingEntity(replica, create.mutationId, existing);

    const [, split] = await storedQueue(databaseName);
    expect(split!.mutation).toMatchObject({
      kind: "split-duration",
      created: { labels: [{ id: existing, name: "Calls" }] }
    });
    expect(replica.getTask(copy)).toMatchObject({ labels: ["Calls"], labelIds: [existing] });
    replica.close();
  });

  it("refuses a label that is no longer the usable match, and changes nothing", async () => {
    const { replica, databaseName } = await replicaWith([
      label(existing, "Calls"),
      label("b0000000-0000-4000-8000-000000000009", "Errands")
    ]);
    const create = await refusedCreate(replica, false);
    const before = await storedQueue(databaseName);
    await expect(
      useExistingEntity(replica, create.mutationId, "b0000000-0000-4000-8000-000000000009")
    ).rejects.toThrow(
      new TakenNameResolutionError(
        "Your labels changed since Review opened. Check this change again."
      )
    );
    expect(await storedQueue(databaseName)).toEqual(before);
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: create.mutationId })
    ]);
    replica.close();
  });

  it("refuses an archived same-named label, which Review offers only Rename for", async () => {
    const { replica } = await replicaWith([label(existing, "Calls", { archivedAt: instant })]);
    const create = await refusedCreate(replica, false);
    await expect(useExistingEntity(replica, create.mutationId, existing)).rejects.toBeInstanceOf(
      TakenNameResolutionError
    );
    replica.close();
  });

  it("waits for a sync that holds the lock, and refuses once the wait runs out", async () => {
    const { replica, locks, databaseName } = await replicaWith([label(existing, "Calls")]);
    const create = await refusedCreate(replica, false);
    let release!: () => void;
    const held = locks.request(
      syncLockName(`${databaseName}:${ownerId}`),
      () => new Promise<void>((resolve) => (release = resolve))
    );
    await expect(
      useExistingEntity(replica, create.mutationId, existing, { lockWaitMs: 20 })
    ).rejects.toThrow("Another tab is still syncing. Try again in a moment.");
    expect(replica.getSnapshot().conflicts).toHaveLength(1);

    let settled = false;
    const used = useExistingEntity(replica, create.mutationId, existing).finally(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled, "Use existing waits for the sync").toBe(false);
    release();
    await held;
    await used;
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ status: "paused" })
    ]);
    replica.close();
  });

  it("refuses without Web Locks, since another tab could upload halfway through", async () => {
    const { replica } = await replicaWith([label(existing, "Calls")]);
    const create = await refusedCreate(replica, false);
    vi.stubGlobal("navigator", { onLine: true });
    await expect(useExistingEntity(replica, create.mutationId, existing)).rejects.toThrow(
      "This browser cannot safely coordinate queue recovery."
    );
    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    replica.close();
  });
});

describe("Rename for a label create refused for its name (B3b)", () => {
  it("queues the create again ahead of every waiting change, also after another tab queued more", async () => {
    const { replica, open, databaseName, uploads } = await replicaWith([label(existing, "Calls")]);
    const create = await refusedCreate(replica, false);
    // Another tab queues a change of the same task after the refusal; it waits too.
    const tab = open();
    await tab.initialize();
    await tab.patch(taskId, { title: "Plumber, Tuesday" });
    tab.close();
    const before = await storedQueue(databaseName);
    uploads.length = 0;

    await renameRefusedCreate(replica, create.mutationId, " Clients ");

    const after = await storedQueue(databaseName);
    const [renamed, ...waiting] = after;
    expect(renamed!.mutation).toMatchObject({
      kind: "label-create",
      entityId: created,
      label: { name: "Clients", colorToken: "rose" }
    });
    // A new mutation with a new client sequence, so neither the refused one's receipt nor the
    // server's receipt horizon answers for it; its queue position is ahead of the waiting ones.
    expect(renamed!.mutationId).not.toBe(create.mutationId);
    expect(BigInt(renamed!.mutation.clientSequence as string)).toBeGreaterThan(
      BigInt(before.at(-1)!.mutation.clientSequence as string)
    );
    expect(renamed!.sequenceKey < before[0]!.sequenceKey).toBe(true);
    expect(waiting.map(({ mutationId, sequenceKey }) => [mutationId, sequenceKey])).toEqual(
      before.map(({ mutationId, sequenceKey }) => [mutationId, sequenceKey])
    );
    // The new label's queued rename expected the refused name; it expects the new one now.
    expect(waiting[1]!.mutation).toMatchObject({
      kind: "label-update",
      values: { name: "Phone" },
      expected: { name: "Clients" }
    });
    expect(replica.getSnapshot().conflicts).toEqual([]);

    await replica.sync();
    expect(uploads[0]!.map(({ kind }) => kind)).toEqual([
      "label-create",
      "set-labels",
      "label-update",
      "patch",
      "patch"
    ]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    replica.close();
  });

  it("refuses a name the server would refuse, at the field, and changes nothing", async () => {
    const { replica, databaseName } = await replicaWith([label(existing, "Calls")]);
    const create = await refusedCreate(replica, false);
    const before = await storedQueue(databaseName);
    for (const [name, message] of [
      ["CALLS", "A label with that name already exists."],
      ["  ", "A label name must have 1 to 100 characters."]
    ] as const) {
      const refusal = await renameRefusedCreate(replica, create.mutationId, name).catch(
        (error: unknown) => error
      );
      expect(refusal).toBeInstanceOf(TakenNameResolutionError);
      expect(refusal).toMatchObject({ message, field: "name" });
    }
    expect(await storedQueue(databaseName)).toEqual(before);
    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    replica.close();
  });

  it("leaves only Discard for a renamed create the server refuses again for its identity", async () => {
    const { replica, refusedIds } = await replicaWith([label(existing, "Calls")]);
    const create = await refusedCreate(replica, false);
    await renameRefusedCreate(replica, create.mutationId, "Clients");
    // The server refuses the ID itself now; no label has the new name.
    refusedIds.add(created);
    await replica.sync();
    const [again] = replica.getSnapshot().conflicts;
    expect(again).toMatchObject({ reason: "already-exists" });
    expect(again!.mutationId).not.toBe(create.mutationId);
    const changed = "Your labels changed since Review opened. Check this change again.";
    await expect(renameRefusedCreate(replica, again!.mutationId, "Other")).rejects.toThrow(changed);
    await expect(useExistingEntity(replica, again!.mutationId, existing)).rejects.toThrow(changed);
    await expect(renameRefusedCreate(replica, create.mutationId, "Other")).rejects.toThrow(
      "This change was already resolved. Check Review again."
    );
    replica.close();
  });

  it("skips a position a set-aside change holds, so Restore to queue puts it back after the create", async () => {
    const { replica, databaseName } = await replicaWith([label(existing, "Calls")]);
    const create = await queueLabelCreate(replica);
    await replica.setLabels(taskId, [{ id: created, name: "calls" }] as never);
    await queueViewNaming(replica, created);
    await replica.sync();
    const [setLabels, viewCreate] = await storedQueue(databaseName);
    expect([setLabels!.mutation.kind, viewCreate!.mutation.kind]).toEqual([
      "set-labels",
      "saved-view-create"
    ]);
    // Remove from queue sets the task's change aside, right before the view, which still waits.
    await replica.setAsideQueuedTask(taskId, [setLabels!.mutationId]);
    expect((await storedQueue(databaseName)).map(({ mutationId }) => mutationId)).toEqual([
      viewCreate!.mutationId
    ]);

    await renameRefusedCreate(replica, create.mutationId, "Clients");

    const [renamed, waiting] = await storedQueue(databaseName);
    expect(renamed!.mutation).toMatchObject({ kind: "label-create", label: { name: "Clients" } });
    expect(waiting!.mutationId).toBe(viewCreate!.mutationId);
    // The position before the view belongs to the set-aside change, so the create takes the one
    // before that.
    expect(renamed!.sequenceKey < setLabels!.sequenceKey).toBe(true);

    await replica.restoreQueuedTask(taskId);
    const restored = await storedQueue(databaseName);
    expect(restored.map(({ mutationId }) => mutationId)).toEqual([
      renamed!.mutationId,
      setLabels!.mutationId,
      viewCreate!.mutationId
    ]);
    expect(new Set(restored.map(({ sequenceKey }) => sequenceKey)).size).toBe(3);
    replica.close();
  });
});

describe("Use existing and Rename for a saved-view create refused for its name (B3b)", () => {
  const existingView = "c0000000-0000-4000-8000-000000000009";

  async function refusedView() {
    const setup = await replicaWith([], [savedView(existingView, "Phone calls")]);
    await queueViewNaming(setup.replica, existing);
    await setup.replica.write((write) =>
      write.appendEntity({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        entityKind: "saved-view",
        entityId: view,
        baseRevision: "0",
        kind: "saved-view-update",
        values: { name: "Calls today" },
        expected: { name: "Phone calls" }
      } as never)
    );
    await setup.replica.sync();
    const [conflict] = setup.replica.getSnapshot().conflicts;
    expect(conflict).toMatchObject({ reason: "already-exists" });
    return { ...setup, conflict: conflict! };
  }

  it("Use existing sets aside the new view's own edits, which nothing else names", async () => {
    const { replica, conflict, databaseName } = await refusedView();
    await useExistingEntity(replica, conflict.mutationId, existingView);
    expect(await storedQueue(databaseName)).toEqual([]);
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({
        status: "paused",
        reason: "set-aside",
        mutation: expect.objectContaining({ kind: "saved-view-update", entityId: view })
      })
    ]);
    replica.close();
  });

  it("Rename queues the view again ahead of its rename, which now expects the new name", async () => {
    const { replica, conflict, databaseName, uploads } = await refusedView();
    await expect(
      renameRefusedCreate(replica, conflict.mutationId, "phone CALLS")
    ).rejects.toMatchObject({
      message: "A saved view with that name already exists.",
      field: "name"
    });
    uploads.length = 0;
    await renameRefusedCreate(replica, conflict.mutationId, "Calls");
    expect((await storedQueue(databaseName)).map(({ mutation }) => mutation)).toEqual([
      expect.objectContaining({
        kind: "saved-view-create",
        view: expect.objectContaining({ name: "Calls" })
      }),
      expect.objectContaining({ kind: "saved-view-update", expected: { name: "Calls" } })
    ]);
    await replica.sync();
    expect(uploads[0]!.map(({ kind }) => kind)).toEqual(["saved-view-create", "saved-view-update"]);
    replica.close();
  });
});
