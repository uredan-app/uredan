import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskSavedViewRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { SYNC_MUTATION_KINDS } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * ADR 0055 Release B against a disposable PostgreSQL: every catalog,
 * preference, and Trash writer records an entity change; a revision-3 client
 * receives entity changes and snapshots only for kinds it lists and the
 * deployment switches on; the feature advertisement; and revision-2 clients
 * keep receiving exactly what they did before.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-entity-release-b-auth-secret-at-least-32";
const rateLimitSecret = "sync-entity-release-b-rate-limit-secret-32";
const ownerId = "10000000-0000-4000-8000-0000000000f1";
const sessionId = "session-sync-entity-release-b";
const clientId = "30000000-0000-4000-8000-0000000000f1";
const now = new Date("2026-11-28T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const NIL = "00000000-0000-0000-0000-000000000000";

type Change = {
  kind: string;
  revision: string;
  task?: { id: string };
  taskId?: string;
  entityKind?: string;
  entityId?: string;
  entity?: Record<string, unknown>;
};
type SnapshotPage = {
  entityKind: string;
  revision: string;
  entities: Array<{ entityId: string; revision: string; entity: Record<string, unknown> }>;
  next: string | null;
};
type SyncBody = {
  results: Array<{ mutationId: string; status: string; reason?: string }>;
  changes: Change[];
  cursor: string;
  continuation: { revision: string; afterTaskId: string; afterEntity?: object } | null;
  hasMore: boolean;
  entitySnapshots?: SnapshotPage[];
};

let harness: PostgresTestHarness;

function headers(input: {
  anchor?: string | null;
  clientRevision: number;
  entities?: string;
  snapshot?: string;
}): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-entity-release-b@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(input.clientRevision),
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (input.anchor) result.set("x-uredan-sync-cursor-anchor", input.anchor);
  if (input.entities !== undefined) result.set("x-uredan-sync-entities", input.entities);
  if (input.snapshot !== undefined) result.set("x-uredan-sync-entity-snapshot", input.snapshot);
  return result;
}

async function sync(input: {
  cursor: string | null;
  anchor?: string | null;
  continuation?: SyncBody["continuation"];
  mutations?: unknown[];
  clientRevision?: number;
  entities?: string;
  snapshot?: string;
}) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers({
        anchor: input.anchor ?? null,
        clientRevision: input.clientRevision ?? 3,
        entities: input.entities,
        snapshot: input.snapshot
      }),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: input.cursor,
        continuation: input.continuation ?? null,
        mutations: input.mutations ?? []
      })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    anchor: response.headers.get("x-uredan-sync-cursor-anchor"),
    features: response.headers.get("x-uredan-sync-features")
  };
}

/**
 * Bootstraps a revision-2 replica and returns its cursor and anchor. A seed
 * task gives the owner a head above zero, so the cursor is a real position.
 */
async function bootstrap() {
  await createTaskRepository(harness.database).create(ownerId, {
    title: "Seed",
    plannedDate: "2026-11-28",
    backlogWeekStart: null,
    sortKey: 512
  });
  let page = await sync({ cursor: null, clientRevision: 2 });
  while (page.body.continuation) {
    page = await sync({ cursor: null, continuation: page.body.continuation, clientRevision: 2 });
  }
  return { cursor: page.body.cursor, anchor: page.anchor };
}

async function entityLog() {
  return harness.queryRows<{
    revision: string;
    entityKind: string;
    entityId: string;
    changeKind: string;
  }>(
    `select revision::text as revision, entity_kind as "entityKind",
            entity_id::text as "entityId", change_kind as "changeKind"
     from owner_entity_changes change
     where owner_id = $1
     order by change.revision, change.entity_kind collate "C", change.entity_id`,
    [ownerId]
  );
}

async function taskLog() {
  return harness.queryRows<{ revision: string; taskId: string; changeKind: string }>(
    `select revision::text as revision, task_id::text as "taskId", change_kind as "changeKind"
     from task_changes change
     where owner_id = $1
     order by change.revision, change.task_id`,
    [ownerId]
  );
}

async function createLabels(count: number) {
  const labels = createTaskLabelRepository(harness.database);
  const created = [];
  for (let index = 0; index < count; index += 1) {
    created.push(
      await labels.create(ownerId, {
        id: randomUUID(),
        name: `Label ${String(index).padStart(3, "0")}`,
        expectedCount: index
      })
    );
  }
  return created;
}

function features(entityKinds: string[]): string {
  return [
    "v1",
    ...entityKinds.map((kind) => `entity:${kind}`),
    ...SYNC_MUTATION_KINDS.map((kind) => `mutation:${kind}`)
  ].join(", ");
}

describePostgres("Release B entity changes and snapshots", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "");
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  it("records one entity change per catalog, preference, and Trash write", async () => {
    const lists = createTaskListRepository(harness.database);
    const parent = await lists.create(ownerId, { name: "Parent" });
    const child = await lists.create(ownerId, { name: "Child", parentListId: parent.id });
    const renamed = await lists.rename(ownerId, parent.id, { name: "Renamed" });
    await lists.archive(ownerId, child.id);
    await lists.restore(ownerId, child.id);
    const labels = createTaskLabelRepository(harness.database);
    const global = await labels.create(ownerId, {
      id: randomUUID(),
      name: "Calls",
      expectedCount: 0
    });
    const scoped = await labels.create(ownerId, {
      id: randomUUID(),
      listId: parent.id,
      name: "Scoped",
      // The bound counts labels in the List's own scope.
      expectedCount: 0
    });
    await labels.rename(ownerId, global.id, "Phone calls", global.version);
    const view = await createTaskSavedViewRepository(harness.database).create(ownerId, {
      id: randomUUID(),
      name: "Everything",
      definition: { base: "all", filters: [], sort: "title_asc" },
      expectedCount: 0
    });
    await createProfileRepository(harness.database).updatePreferences(ownerId, {
      dailyCapacityMinutes: 420
    });
    // A preference outside the planner entity records nothing.
    await createProfileRepository(harness.database).updatePreferences(ownerId, {
      colorMode: "dark"
    });
    const tasks = createTaskRepository(harness.database);
    const task = await tasks.create(ownerId, {
      title: "Trash me",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      sortKey: 1024
    });
    await tasks.trash(ownerId, task.id);
    await tasks.restore(ownerId, task.id);
    await tasks.trash(ownerId, task.id);
    await tasks.permanentlyDelete(ownerId, task.id);
    const before = await entityLog();
    await lists.remove(ownerId, parent.id, { expectedVersion: renamed.version });

    const log = await entityLog();
    const removal = log.slice(before.length);
    // The removal, its promoted child, and its List label share one revision.
    expect(new Set(removal.map(({ revision }) => revision)).size).toBe(1);
    expect(
      removal.map(({ entityKind, entityId, changeKind }) => [entityKind, entityId, changeKind])
    ).toEqual(
      expect.arrayContaining([
        ["label", scoped.id, "delete"],
        ["list", child.id, "upsert"],
        ["list", parent.id, "delete"]
      ])
    );
    expect(removal).toHaveLength(3);

    expect(
      before.map(({ entityKind, entityId, changeKind }) => [entityKind, entityId, changeKind])
    ).toEqual([
      ["list", parent.id, "upsert"],
      ["list", child.id, "upsert"],
      ["list", parent.id, "upsert"],
      ["list", child.id, "upsert"],
      ["list", child.id, "upsert"],
      ["label", global.id, "upsert"],
      ["label", scoped.id, "upsert"],
      ["label", global.id, "upsert"],
      ["saved-view", view.id, "upsert"],
      ["planner-preferences", NIL, "upsert"],
      ["trashed-task", task.id, "upsert"],
      ["trashed-task", task.id, "delete"],
      ["trashed-task", task.id, "upsert"],
      ["trashed-task", task.id, "delete"]
    ]);

    // Each Trash entity change shares its task change's revision.
    const taskRevisions = new Map(
      (await taskLog())
        .filter(({ taskId }) => taskId === task.id)
        .map(({ revision, changeKind }) => [revision, changeKind])
    );
    const trashRows = before.filter(({ entityKind }) => entityKind === "trashed-task");
    expect(trashRows.map(({ revision }) => taskRevisions.get(revision))).toEqual([
      "delete",
      "upsert",
      "delete",
      "delete"
    ]);
    // One sequence: no revision holds rows from two different writes.
    const revisions = [...log.map(({ revision }) => revision)];
    const taskOnly = (await taskLog()).map(({ revision }) => revision);
    const shared = revisions.filter((revision) => taskOnly.includes(revision));
    expect(new Set(shared)).toEqual(new Set(trashRows.map(({ revision }) => revision)));
  });

  it("serves entity changes only to a revision-3 client that lists a switched-on kind", async () => {
    const replica = await bootstrap();
    const list = await createTaskListRepository(harness.database).create(ownerId, {
      name: "Errands"
    });
    const task = await createTaskRepository(harness.database).create(ownerId, {
      title: "After the List",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      sortKey: 1024
    });

    // Switched off: revision 3 still gets task changes only, and an advertisement without kinds.
    const off = await sync({ cursor: replica.cursor, anchor: replica.anchor, entities: "list" });
    expect(off.body.changes.map(({ kind }) => kind)).toEqual(["upsert"]);
    expect(off.features).toBe(features([]));

    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "list,label");
    // Revision 2 never sees an entity change or the advertisement, even when listing kinds.
    const legacy = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      clientRevision: 2,
      entities: "list"
    });
    expect(legacy.body.changes.map(({ kind }) => kind)).toEqual(["upsert"]);
    expect(legacy.body).not.toHaveProperty("entitySnapshots");
    expect(legacy.features).toBeNull();

    const listed = await sync({ cursor: replica.cursor, anchor: replica.anchor, entities: "list" });
    expect(listed.features).toBe(features(["list", "label"]));
    expect(listed.body.cursor).toBe(legacy.body.cursor);
    expect(listed.body.changes).toEqual([
      expect.objectContaining({
        kind: "entity-upsert",
        entityKind: "list",
        entityId: list.id,
        entity: expect.objectContaining({
          id: list.id,
          name: "Errands",
          parentListId: null,
          archivedAt: null,
          hasCustomIcon: false,
          version: 1
        })
      }),
      expect.objectContaining({ kind: "upsert", task: expect.objectContaining({ id: task.id }) })
    ]);
    expect(BigInt(listed.body.changes[0]!.revision)).toBeLessThan(
      BigInt(listed.body.changes[1]!.revision)
    );

    // A kind the client did not list, or that is switched off, is not served.
    const unlisted = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      entities: "label, saved-view"
    });
    expect(unlisted.body.changes.map(({ kind }) => kind)).toEqual(["upsert"]);

    // A removal arrives as a delete.
    await createTaskListRepository(harness.database).remove(ownerId, list.id);
    const removed = await sync({
      cursor: listed.body.cursor,
      anchor: listed.anchor,
      entities: "list"
    });
    expect(removed.body.changes).toEqual([
      { kind: "entity-delete", revision: expect.any(String), entityKind: "list", entityId: list.id }
    ]);
  });

  it("pages a revision group's entity rows with an afterEntity continuation", async () => {
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "label");
    const labels = await createLabels(130);
    const replica = await bootstrap();
    const reordered = await createTaskLabelRepository(harness.database).reorder(ownerId, {
      labelIds: [...labels].reverse().map(({ id }) => id),
      expectedVersions: Object.fromEntries(labels.map(({ id, version }) => [id, version]))
    });
    expect(reordered).toHaveLength(130);

    const first = await sync({ cursor: replica.cursor, anchor: replica.anchor, entities: "label" });
    expect(first.body.changes).toHaveLength(100);
    expect(first.body.cursor).toBe(replica.cursor);
    expect(first.body.continuation).toEqual({
      revision: first.body.changes[0]!.revision,
      afterTaskId: NIL,
      afterEntity: { kind: "label", id: first.body.changes[99]!.entityId }
    });
    const second = await sync({
      cursor: first.body.cursor,
      anchor: first.anchor,
      continuation: first.body.continuation,
      entities: "label"
    });
    expect(second.body.changes).toHaveLength(30);
    expect(second.body.continuation).toBeNull();
    expect(second.body.hasMore).toBe(false);
    const served = [...first.body.changes, ...second.body.changes].map(({ entityId }) => entityId);
    expect(served).toEqual([...labels.map(({ id }) => id)].sort());
  });

  it("serves entity snapshot pages at a floor and continues or restarts them", async () => {
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "label,planner-preferences");
    const labels = await createLabels(130);
    await createProfileRepository(harness.database).updatePreferences(ownerId, {
      workingHoursStartMinutes: 480
    });
    const replica = await bootstrap();

    const first = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      entities: "label, planner-preferences",
      snapshot: "label, planner-preferences"
    });
    expect(first.body.hasMore).toBe(true);
    const [labelPage] = first.body.entitySnapshots!;
    expect(labelPage).toMatchObject({ entityKind: "label", revision: replica.cursor });
    expect(labelPage!.entities).toHaveLength(100);
    // Each entity carries its latest recorded change; the floor is the head.
    const created = new Map(
      (await entityLog()).map(({ entityId, revision }) => [entityId, revision])
    );
    for (const { entityId, revision } of labelPage!.entities) {
      expect(revision).toBe(created.get(entityId));
    }
    expect(labelPage!.next).toBe(`label@${replica.cursor}:${labelPage!.entities.at(-1)!.entityId}`);
    // The budget is spent, so planner preferences wait for the next request.
    expect(first.body.entitySnapshots).toHaveLength(1);

    // A label written between pages keeps the floor; its change arrives by pull.
    const late = await createTaskLabelRepository(harness.database).create(ownerId, {
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      name: "Late",
      expectedCount: 130
    });
    const second = await sync({
      cursor: first.body.cursor,
      anchor: first.anchor,
      entities: "label, planner-preferences",
      snapshot: `${labelPage!.next}, planner-preferences`
    });
    const [rest, preferences] = second.body.entitySnapshots!;
    expect(rest).toMatchObject({ entityKind: "label", revision: replica.cursor, next: null });
    expect(rest!.entities.map(({ entityId }) => entityId)).toEqual(
      [...labels.map(({ id }) => id), late.id].sort().slice(100)
    );
    expect(preferences).toEqual({
      entityKind: "planner-preferences",
      revision: expect.any(String),
      entities: [
        {
          entityId: NIL,
          revision: expect.any(String),
          entity: {
            dailyCapacityMinutes: null,
            workingHoursStartMinutes: 480,
            workingHoursEndMinutes: null,
            planningIncrementMinutes: null
          }
        }
      ],
      next: null
    });
    expect(second.body.changes).toEqual([
      expect.objectContaining({ kind: "entity-upsert", entityKind: "label", entityId: late.id })
    ]);
    expect(second.body.hasMore).toBe(false);

    // A position above the head restarts the kind at the head.
    const restarted = await sync({
      cursor: second.body.cursor,
      anchor: second.anchor,
      entities: "label",
      snapshot: `label@9999:${labels[0]!.id}`
    });
    expect(restarted.body.entitySnapshots![0]).toMatchObject({
      entityKind: "label",
      revision: second.body.cursor
    });
    expect(restarted.body.entitySnapshots![0]!.entities).toHaveLength(100);
  });

  it("serves Trash as trashed-task changes in the task change's revision", async () => {
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "trashed-task");
    const tasks = createTaskRepository(harness.database);
    const task = await tasks.create(ownerId, {
      title: "Old",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      sortKey: 1024
    });
    const replica = await bootstrap();
    await tasks.trash(ownerId, task.id);

    const trashed = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      entities: "trashed-task"
    });
    expect(trashed.body.changes).toEqual([
      { kind: "delete", revision: expect.any(String), taskId: task.id },
      expect.objectContaining({
        kind: "entity-upsert",
        entityKind: "trashed-task",
        entityId: task.id,
        entity: {
          task: expect.objectContaining({ id: task.id, title: "Old" }),
          trashedAt: expect.any(String)
        }
      })
    ]);
    expect(trashed.body.changes[0]!.revision).toBe(trashed.body.changes[1]!.revision);

    await tasks.restore(ownerId, task.id);
    const restored = await sync({
      cursor: trashed.body.cursor,
      anchor: trashed.anchor,
      entities: "trashed-task"
    });
    expect(restored.body.changes.map(({ kind }) => kind)).toEqual(["upsert", "entity-delete"]);
  });

  it("leaves a switched-off entity mutation unsettled and receipts an enabled one", async () => {
    const replica = await bootstrap();
    const entityId = randomUUID();
    const mutation = {
      schemaVersion: 1,
      mutationId: randomUUID(),
      clientId,
      clientSequence: "1",
      entityKind: "list",
      entityId,
      baseRevision: null,
      kind: "list-create",
      values: { name: "Offline" }
    };

    const off = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      mutations: [mutation]
    });
    expect(off.body.results).toEqual([]);
    expect(
      await harness.queryRows(`select 1 from sync_mutation_receipts where owner_id = $1`, [ownerId])
    ).toEqual([]);

    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "list");
    // No entity mutation kind is registered yet, so an enabled kind settles it as invalid.
    const on = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      mutations: [mutation]
    });
    expect(on.body.results).toEqual([
      { mutationId: mutation.mutationId, status: "rejected", reason: "invalid" }
    ]);
    expect(
      await harness.queryRows(
        `select task_id::text as "taskId", entity_kind as "entityKind",
                mutation_kind as "mutationKind", protocol_mutation_kind as "protocolKind"
         from sync_mutation_receipts where owner_id = $1`,
        [ownerId]
      )
    ).toEqual([
      { taskId: entityId, entityKind: "list", mutationKind: "patch", protocolKind: "list-create" }
    ]);
    // A replay returns the stored outcome without loading a task.
    const replay = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      mutations: [mutation]
    });
    expect(replay.body.results).toEqual(on.body.results);
  });
});
