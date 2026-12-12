import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskStatusRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { BASELINE_SYNC_MUTATION_KINDS } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * The read-only `status-catalog` entity kind (ADR 0032, 2026-11-08 amendment)
 * against a disposable PostgreSQL: every writer of a catalog, its definitions,
 * or its scope settings records one change; reads record none; and a
 * revision-3 client receives catalogs as snapshots and changes only while
 * `UREDAN_SYNC_ENTITY_KINDS` lists the kind.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-status-catalog-auth-secret-at-least-32";
const rateLimitSecret = "sync-status-catalog-rate-limit-secret-32";
const ownerId = "10000000-0000-4000-8000-0000000000c5";
const sessionId = "session-sync-status-catalog";
const now = new Date("2026-12-12T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type CatalogEntity = {
  id: string;
  listId: string | null;
  inherited: boolean;
  enabled: boolean;
  assignByDefault: boolean;
  version: number;
  statuses: Array<{ id: string; name: string; category: string; position: number }>;
};
type Change = {
  kind: string;
  revision: string;
  entityKind?: string;
  entityId?: string;
  entity?: CatalogEntity;
};
type SnapshotPage = {
  entityKind: string;
  revision: string;
  entities: Array<{ entityId: string; revision: string; entity: CatalogEntity }>;
  next: string | null;
};
type SyncBody = {
  changes: Change[];
  cursor: string;
  continuation: object | null;
  entitySnapshots?: SnapshotPage[];
};

let harness: PostgresTestHarness;

function headers(input: { clientRevision: number; entities?: string; snapshot?: string }) {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-status-catalog@example.test",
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
  if (input.entities !== undefined) result.set("x-uredan-sync-entities", input.entities);
  if (input.snapshot !== undefined) result.set("x-uredan-sync-entity-snapshot", input.snapshot);
  return result;
}

async function sync(input: {
  cursor: string | null;
  anchor?: string | null;
  clientRevision?: number;
  entities?: string;
  snapshot?: string;
}) {
  const requestHeaders = headers({
    clientRevision: input.clientRevision ?? 3,
    entities: input.entities,
    snapshot: input.snapshot
  });
  if (input.anchor) requestHeaders.set("x-uredan-sync-cursor-anchor", input.anchor);
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: input.cursor,
        continuation: null,
        mutations: []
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

function features(entityKinds: string[]): string {
  return [
    "v1",
    ...entityKinds.map((kind) => `entity:${kind}`),
    ...BASELINE_SYNC_MUTATION_KINDS.map((kind) => `mutation:${kind}`)
  ].join(", ");
}

/** A revision-2 replica's cursor and anchor, above a seed task. */
async function bootstrap() {
  await createTaskRepository(harness.database).create(ownerId, {
    title: "Seed",
    plannedDate: "2026-12-12",
    backlogWeekStart: null,
    sortKey: 512
  });
  const page = await sync({ cursor: null, clientRevision: 2 });
  expect(page.body.continuation).toBeNull();
  return { cursor: page.body.cursor, anchor: page.anchor };
}

async function catalogLog() {
  return harness.queryRows<{ revision: string; entityId: string; changeKind: string }>(
    `select revision::text as revision, entity_id::text as "entityId", change_kind as "changeKind"
     from owner_entity_changes
     where owner_id = $1 and entity_kind = 'status-catalog'
     order by revision, entity_id`,
    [ownerId]
  );
}

describePostgres("the status-catalog entity kind through /api/sync", () => {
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
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "");
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "");
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  it("records one change per catalog, definition, or scope write, and none for a read", async () => {
    const statuses = createTaskStatusRepository(harness.database);
    const list = await createTaskListRepository(harness.database).create(ownerId, {
      id: randomUUID(),
      name: "Launch"
    });
    const task = await createTaskRepository(harness.database).create(ownerId, {
      title: "Draft",
      plannedDate: "2026-12-12",
      backlogWeekStart: null,
      sortKey: 1024
    });
    expect(await catalogLog()).toEqual([]);

    // The first read creates the owner's default global catalog: a write.
    const global = await statuses.listCatalog(ownerId);
    expect(await catalogLog()).toEqual([
      { revision: expect.any(String), entityId: global.id, changeKind: "upsert" }
    ]);
    // Later reads, locked or not, record nothing.
    await statuses.listCatalog(ownerId);
    await statuses.listCatalog(ownerId, list.id);
    await statuses.getForTasks(ownerId, [task.id]);
    await statuses.readForTasks(ownerId, [task.id]);
    expect(await catalogLog()).toHaveLength(1);

    const enabled = await statuses.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: false },
      global.version
    );
    // A List's first setting creates its inheriting catalog row; later List writes reuse it.
    await statuses.setListSettings(
      ownerId,
      list.id,
      { enabled: true, assignByDefault: true },
      enabled.version
    );
    const listCatalog = await statuses.listCatalog(ownerId, list.id);
    const custom = await statuses.setListMode(ownerId, list.id, false, listCatalog.version);
    await statuses.replaceCatalog(
      ownerId,
      list.id,
      custom.version,
      custom.statuses.map(({ id, name, colorToken, category, isDefault }) => ({
        id,
        name: name === "Doing" ? "In review" : name,
        colorToken,
        category,
        isDefault
      }))
    );
    // A task's status assignment is a task change, not a catalog change.
    const doing = custom.statuses.find(({ name }) => name === "Doing")!;
    await createTaskListRepository(harness.database).assignTasks(ownerId, {
      taskIds: [task.id],
      listId: list.id
    });
    const assigned = (await statuses.getForTasks(ownerId, [task.id]))[0]!;
    await statuses.assign(ownerId, task.id, doing.id, assigned.taskVersion);

    const log = await catalogLog();
    expect(log.map(({ entityId, changeKind }) => [entityId, changeKind])).toEqual([
      [global.id, "upsert"],
      [global.id, "upsert"],
      [custom.id, "upsert"],
      [custom.id, "upsert"],
      [custom.id, "upsert"]
    ]);
    // Each write is its own revision.
    expect(new Set(log.map(({ revision }) => revision)).size).toBe(log.length);
  });

  it("serves catalogs as snapshots and changes only while the kind is switched on", async () => {
    const statuses = createTaskStatusRepository(harness.database);
    const list = await createTaskListRepository(harness.database).create(ownerId, {
      id: randomUUID(),
      name: "Launch"
    });
    const global = await statuses.listCatalog(ownerId);
    const enabled = await statuses.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: true },
      global.version
    );
    await statuses.setListSettings(
      ownerId,
      list.id,
      { enabled: true, assignByDefault: false },
      enabled.version
    );
    const inheriting = await statuses.listCatalog(ownerId, list.id);
    const custom = await statuses.setListMode(ownerId, list.id, false, inheriting.version);
    const replica = await bootstrap();

    // Switched off: no catalog snapshot or change, and no advertisement of the kind.
    const off = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      entities: "status-catalog",
      snapshot: "status-catalog"
    });
    expect(off.features).toBe(features([]));
    expect(off.body.entitySnapshots ?? []).toEqual([]);
    expect(off.body.changes.filter(({ entityKind }) => entityKind === "status-catalog")).toEqual(
      []
    );

    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "status-catalog");
    const first = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      entities: "status-catalog",
      snapshot: "status-catalog"
    });
    expect(first.features).toBe(features(["status-catalog"]));
    const [page] = first.body.entitySnapshots!;
    expect(page).toMatchObject({ entityKind: "status-catalog", next: null });
    const latest = new Map(
      (await catalogLog()).map(({ entityId, revision }) => [entityId, revision])
    );
    const entities = new Map(page!.entities.map((entry) => [entry.entityId, entry]));
    expect([...entities.keys()].sort()).toEqual([global.id, custom.id].sort());
    for (const [entityId, entry] of entities) expect(entry.revision).toBe(latest.get(entityId));
    expect(entities.get(global.id)!.entity).toMatchObject({
      id: global.id,
      listId: null,
      inherited: false,
      enabled: true,
      assignByDefault: true,
      version: enabled.version
    });
    expect(entities.get(global.id)!.entity.statuses.map(({ name }) => name)).toEqual([
      "New",
      "To Do",
      "Doing",
      "Done"
    ]);
    expect(entities.get(custom.id)!.entity).toMatchObject({
      id: custom.id,
      listId: list.id,
      inherited: false,
      enabled: true,
      assignByDefault: false,
      version: custom.version
    });
    expect(entities.get(custom.id)!.entity.statuses.map(({ id }) => id)).toEqual(
      custom.statuses.map(({ id }) => id)
    );

    // A rename in the List workflow arrives as a change with the new definition text.
    const renamed = await statuses.replaceCatalog(
      ownerId,
      list.id,
      custom.version,
      custom.statuses.map(({ id, name, colorToken, category, isDefault }) => ({
        id,
        name: name === "Doing" ? "In review" : name,
        colorToken,
        category,
        isDefault
      }))
    );
    const next = await sync({
      cursor: first.body.cursor,
      anchor: first.anchor,
      entities: "status-catalog"
    });
    expect(next.body.changes).toEqual([
      expect.objectContaining({
        kind: "entity-upsert",
        entityKind: "status-catalog",
        entityId: custom.id,
        entity: expect.objectContaining({
          version: renamed.version,
          statuses: expect.arrayContaining([expect.objectContaining({ name: "In review" })])
        })
      })
    ]);

    // Returning the List to the global workflow keeps its row, now inheriting.
    await statuses.setListMode(ownerId, list.id, true, renamed.version);
    const inherited = await sync({
      cursor: next.body.cursor,
      anchor: next.anchor,
      entities: "status-catalog"
    });
    expect(inherited.body.changes).toEqual([
      expect.objectContaining({
        entityId: custom.id,
        entity: expect.objectContaining({ listId: list.id, inherited: true })
      })
    ]);

    // A revision-2 client never receives catalogs.
    const legacy = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      clientRevision: 2,
      entities: "status-catalog"
    });
    expect(legacy.body.changes.some(({ kind }) => kind.startsWith("entity-"))).toBe(false);
  });

  it("records a List's catalog delete with the List delete, and nothing for a List without one", async () => {
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "status-catalog");
    const lists = createTaskListRepository(harness.database);
    const statuses = createTaskStatusRepository(harness.database);
    const withCatalog = await lists.create(ownerId, { id: randomUUID(), name: "Launch" });
    const withoutCatalog = await lists.create(ownerId, { id: randomUUID(), name: "Errands" });
    const global = await statuses.listCatalog(ownerId);
    await statuses.setListSettings(
      ownerId,
      withCatalog.id,
      { enabled: true, assignByDefault: false },
      global.version
    );
    // The List's own row, which inherits the global workflow.
    const [listCatalog] = await harness.queryRows<{ id: string }>(
      `select id::text as id from task_status_catalogs where owner_id = $1 and list_id = $2`,
      [ownerId, withCatalog.id]
    );
    expect(listCatalog).toBeDefined();
    const replica = await bootstrap();
    const before = await sync({
      cursor: replica.cursor,
      anchor: replica.anchor,
      entities: "status-catalog"
    });

    const deletes = () =>
      harness.queryRows<{ revision: string; entityKind: string; entityId: string }>(
        `select revision::text as revision, entity_kind as "entityKind", entity_id::text as "entityId"
         from owner_entity_changes
         where owner_id = $1 and change_kind = 'delete'
         order by revision, entity_kind`,
        [ownerId]
      );

    await lists.remove(ownerId, withCatalog.id);
    const [listDelete, catalogDelete, ...others] = await deletes();
    expect(others).toEqual([]);
    expect(listDelete).toEqual(
      expect.objectContaining({ entityKind: "list", entityId: withCatalog.id })
    );
    // One revision group: the catalog goes in the List delete's own revision.
    expect(catalogDelete).toEqual({
      revision: listDelete!.revision,
      entityKind: "status-catalog",
      entityId: listCatalog!.id
    });

    // A List that never had a catalog row records only its own delete.
    await lists.remove(ownerId, withoutCatalog.id);
    expect((await deletes()).map(({ entityKind, entityId }) => [entityKind, entityId])).toEqual([
      ["list", withCatalog.id],
      ["status-catalog", listCatalog!.id],
      ["list", withoutCatalog.id]
    ]);

    // A client with the kind on receives the catalog delete.
    const after = await sync({
      cursor: before.body.cursor,
      anchor: before.anchor,
      entities: "status-catalog"
    });
    expect(after.body.changes.filter(({ kind }) => kind.startsWith("entity-"))).toEqual([
      {
        kind: "entity-delete",
        revision: listDelete!.revision,
        entityKind: "status-catalog",
        entityId: listCatalog!.id
      }
    ]);
  });
});
