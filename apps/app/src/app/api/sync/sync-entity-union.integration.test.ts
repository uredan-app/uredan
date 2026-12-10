import { createHmac, randomUUID } from "node:crypto";

import {
  allocateOwnerRevision,
  createProfileRepository,
  createTaskReminderRepository,
  createTaskRepository,
  createTaskSyncRetentionRepository,
  listOwnerChanges,
  lockTaskSyncOwner,
  OwnerRevisionIsolationError,
  ownerEntityChanges,
  positionKeyFromLegacySortKey,
  readOwnerTaskSyncPosition,
  recordOwnerEntityChanges,
  TASK_SYNC_CHANGE_RETENTION_MS,
  taskChanges,
  tasks
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { SYNC_CONTINUATION_ENTITY_TASK_ID } from "@/lib/planner-sync-protocol";
import { plannerSyncCursorAnchor, snapshotContinuationRevision } from "@/lib/planner-sync-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * ADR 0055 Release A against a disposable PostgreSQL: one owner revision
 * sequence across `task_changes` and `owner_entity_changes`, a union head,
 * cursor anchor, and pull that revision-2 clients cross without ever seeing an
 * entity change, the `afterEntity` continuation a rollback from Release B can
 * send, the union page order entity-serving releases will use, and pruning.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-entity-union-auth-secret-at-least-32-chars";
const rateLimitSecret = "sync-entity-union-rate-limit-secret-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000e1";
const sessionId = "session-sync-entity-union";
const clientId = "30000000-0000-4000-8000-0000000000e1";
const now = new Date("2026-11-28T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const DAY_MS = 24 * 60 * 60 * 1000;

type Change =
  | { kind: "upsert"; revision: string; task: { id: string; revision: string } }
  | { kind: "delete"; revision: string; taskId: string };
type Continuation = {
  revision: string;
  afterTaskId: string;
  afterEntity?: { kind: string; id: string };
};
type SyncBody = {
  results: Array<{ mutationId: string; status: string; reason?: string }>;
  changes: Change[];
  cursor: string;
  continuation: Continuation | null;
  hasMore: boolean;
};
type Statement = { text: string };

let harness: PostgresTestHarness;
let recording = false;
let statements: Statement[] = [];
let restoreQuery: (() => void) | null = null;

function headers(anchor: string | null, clientRevision: number): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-entity-union@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(clientRevision),
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (anchor) result.set("x-uredan-sync-cursor-anchor", anchor);
  return result;
}

async function post(input: {
  cursor: string | null;
  continuation?: Continuation | null;
  mutations?: unknown[];
  anchor?: string | null;
  clientRevision?: number;
}): Promise<Response> {
  return POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(input.anchor ?? null, input.clientRevision ?? 2),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: input.cursor,
        continuation: input.continuation ?? null,
        mutations: input.mutations ?? []
      })
    })
  );
}

async function sync(input: Parameters<typeof post>[0]) {
  const response = await post(input);
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    anchor: response.headers.get("x-uredan-sync-cursor-anchor")
  };
}

async function expectCursorReset(input: Parameters<typeof post>[0]) {
  const response = await post(input);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "cursor-reset" });
}

/** The anchor the ADR defines: the first task row by ID, else the first entity row by kind and ID. */
async function anchorFor(revision: bigint | string): Promise<string> {
  const [task] = await harness.queryRows<{
    taskId: string;
    changeKind: string;
    changedAt: Date;
  }>(
    `select task_id::text as "taskId", change_kind as "changeKind", changed_at as "changedAt"
     from task_changes
     where owner_id = $1 and revision = $2
     order by task_id
     limit 1`,
    [ownerId, String(revision)]
  );
  if (task) return plannerSyncCursorAnchor({ revision: BigInt(revision), ...task });
  const [entity] = await harness.queryRows<{
    entityKind: string;
    entityId: string;
    changeKind: string;
    changedAt: Date;
  }>(
    `select entity_kind as "entityKind", entity_id::text as "entityId",
            change_kind as "changeKind", changed_at as "changedAt"
     from owner_entity_changes
     where owner_id = $1 and revision = $2
     order by entity_kind collate "C", entity_id
     limit 1`,
    [ownerId, String(revision)]
  );
  return plannerSyncCursorAnchor({ revision: BigInt(revision), ...entity! });
}

async function createTask(title: string, sortKey = 1024) {
  return createTaskRepository(harness.database).create(ownerId, {
    title,
    plannedDate: "2026-11-28",
    backlogWeekStart: null,
    sortKey
  });
}

/** Records entity changes the way a Release B writer will: owner lock, union revision, one transaction. */
async function recordEntities(
  changes: Array<{ entityKind: string; entityId: string; changeKind?: "upsert" | "delete" }>
): Promise<bigint> {
  return harness.database.transaction(async (transaction) => {
    await lockTaskSyncOwner(transaction, ownerId);
    const revision = await allocateOwnerRevision(transaction, ownerId);
    await recordOwnerEntityChanges(
      transaction,
      ownerId,
      revision,
      changes.map((change) => ({ ...change, changeKind: change.changeKind ?? "upsert" })),
      now
    );
    return revision;
  });
}

/** One atomic revision group of `count` tasks plus entity rows at the same revision. */
async function seedMixedGroup(input: {
  revision: bigint;
  count: number;
  entities: Array<{ entityKind: string; entityId: string }>;
}) {
  const ids = Array.from({ length: input.count }, () => randomUUID()).sort();
  await harness.database.insert(tasks).values(
    ids.map((id, index) => ({
      id,
      ownerId,
      title: `Grouped task ${index}`,
      plannedDate: "2026-11-28",
      sortKey: (index + 1) * 1024,
      positionKey: positionKeyFromLegacySortKey((index + 1) * 1024),
      revision: input.revision,
      version: 1,
      createdAt: now,
      updatedAt: now
    }))
  );
  await harness.database.insert(taskChanges).values(
    ids.map((taskId) => ({
      ownerId,
      revision: input.revision,
      taskId,
      changeKind: "upsert",
      changedAt: now
    }))
  );
  await harness.database.insert(ownerEntityChanges).values(
    input.entities.map((entity) => ({
      ownerId,
      revision: input.revision,
      ...entity,
      changeKind: "upsert",
      changedAt: now
    }))
  );
  return ids;
}

async function record<T>(
  operation: () => Promise<T>
): Promise<{ value: T; recorded: Statement[] }> {
  statements = [];
  recording = true;
  try {
    return { value: await operation(), recorded: statements };
  } finally {
    recording = false;
  }
}

function taskIds(changes: Change[]): string[] {
  return changes.map((change) => (change.kind === "upsert" ? change.task.id : change.taskId));
}

describePostgres("one owner revision sequence across task and entity changes", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
    const pool = harness.database.$client as unknown as {
      connect(): Promise<{ release(): void }>;
    };
    const client = await pool.connect();
    const prototype = Object.getPrototypeOf(client) as { query: (...args: unknown[]) => unknown };
    client.release();
    const original = prototype.query;
    prototype.query = function query(this: unknown, ...args: unknown[]) {
      const config = args[0];
      const text =
        typeof config === "string"
          ? config
          : typeof config === "object" && config !== null && "text" in config
            ? String((config as { text: unknown }).text)
            : "";
      if (recording && text) statements.push({ text });
      return original.apply(this, args);
    };
    restoreQuery = () => {
      prototype.query = original;
    };
  }, 30_000);

  afterAll(async () => {
    restoreQuery?.();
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
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  it("allocates task and entity revisions from one sequence, also under concurrency", async () => {
    const first = await createTask("First");
    expect(first.revision).toBe(1n);
    expect(await recordEntities([{ entityKind: "list", entityId: randomUUID() }])).toBe(2n);
    // A task writer allocates above the entity row, so neither log reuses a revision.
    const second = await createTask("Second");
    expect(second.revision).toBe(3n);
    expect(await recordEntities([{ entityKind: "label", entityId: randomUUID() }])).toBe(4n);
    expect(await readOwnerTaskSyncPosition(harness.database, ownerId)).toEqual({
      headRevision: 4n,
      horizonRevision: 0n
    });

    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        index % 2 === 0
          ? createTask(`Concurrent ${index}`)
          : recordEntities([{ entityKind: "saved-view", entityId: randomUUID() }])
      )
    );
    const revisions = await harness.queryRows<{ revision: string; source: string }>(
      `select revision::text as revision, 'task' as source from task_changes where owner_id = $1
       union all
       select distinct revision::text, 'entity' from owner_entity_changes where owner_id = $1
       order by 1`,
      [ownerId]
    );
    const sorted = revisions.map(({ revision }) => Number(revision)).sort((a, b) => a - b);
    expect(sorted).toEqual(Array.from({ length: 16 }, (_, index) => index + 1));
    expect(revisions.filter(({ source }) => source === "entity")).toHaveLength(8);
    expect((await readOwnerTaskSyncPosition(harness.database, ownerId))?.headRevision).toBe(16n);
  });

  it("refuses to allocate a revision outside READ COMMITTED", async () => {
    await createTask("Existing");
    for (const isolationLevel of ["repeatable read", "serializable"] as const) {
      await expect(
        harness.database.transaction(
          async (transaction) => {
            await lockTaskSyncOwner(transaction, ownerId);
            return allocateOwnerRevision(transaction, ownerId);
          },
          { isolationLevel }
        )
      ).rejects.toThrow(OwnerRevisionIsolationError);
    }
    expect(
      await harness.database.transaction(
        async (transaction) => {
          await lockTaskSyncOwner(transaction, ownerId);
          return allocateOwnerRevision(transaction, ownerId);
        },
        { isolationLevel: "read committed" }
      )
    ).toBe(2n);
    // The default isolation of an unconfigured transaction is READ COMMITTED.
    expect(await recordEntities([{ entityKind: "list", entityId: randomUUID() }])).toBe(2n);
  });

  it("allocates a timezone change's reminder revision above the writer it waited for", async () => {
    const task = await createTask("Reminder");
    const reminderId = "41000000-0000-4000-8000-0000000000e1";
    await createTaskReminderRepository(harness.database).save(
      ownerId,
      {
        id: reminderId,
        taskId: task.id,
        version: 1,
        scheduleVersion: 1,
        localDate: "2026-11-30",
        localTime: "09:00",
        timezone: "UTC",
        resolvedAt: new Date("2026-11-30T09:00:00.000Z"),
        resolution: "exact",
        status: "scheduled",
        deliveryKey: `${reminderId}:v1`,
        deliveredAt: null,
        suspensionReason: null,
        cancellationReason: null
      },
      null
    );
    const [before] = await harness.queryRows<{ head: string }>(
      `select max(revision)::text as head from task_changes where owner_id = $1`,
      [ownerId]
    );

    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      signalReady = resolve;
    });
    const entityWriter = harness.database.transaction(async (transaction) => {
      await lockTaskSyncOwner(transaction, ownerId);
      const revision = await allocateOwnerRevision(transaction, ownerId);
      await recordOwnerEntityChanges(
        transaction,
        ownerId,
        revision,
        [{ entityKind: "list", entityId: randomUUID(), changeKind: "upsert" }],
        now
      );
      signalReady();
      await hold;
      return revision;
    });
    let timezoneChange: Promise<unknown> | null = null;
    try {
      await ready;
      timezoneChange = createProfileRepository(harness.database).updateTimezoneAndSchedules(
        ownerId,
        "Europe/Zagreb",
        () => ({ instant: new Date("2026-11-30T08:00:00.000Z"), resolution: "exact" })
      );
      let waiting = false;
      for (let attempt = 0; attempt < 100 && !waiting; attempt += 1) {
        const [state] = await harness.queryRows<{ waiting: boolean }>(
          `select exists (
             select 1 from pg_locks where locktype = 'advisory' and not granted
           ) as waiting`
        );
        waiting = state?.waiting ?? false;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
    } finally {
      release();
    }

    const entityRevision = await entityWriter;
    expect(entityRevision).toBe(BigInt(before!.head) + 1n);
    await timezoneChange;
    // A SERIALIZABLE snapshot taken before the lock was granted would reuse the
    // entity writer's revision for the reminder's task.
    const [after] = await harness.queryRows<{ revision: string }>(
      `select max(revision)::text as revision from task_changes
       where owner_id = $1 and task_id = $2`,
      [ownerId, task.id]
    );
    expect(BigInt(after!.revision)).toBe(entityRevision + 1n);
  });

  it("moves a revision-2 cursor across entity-only revisions without serving them", async () => {
    const first = await createTask("First", 1024);
    const second = await createTask("Second", 2048);
    const listId = "50000000-0000-4000-8000-000000000001";
    const labelId = "50000000-0000-4000-8000-000000000002";
    expect(await recordEntities([{ entityKind: "list", entityId: listId }])).toBe(3n);
    expect(
      await recordEntities([
        { entityKind: "list", entityId: listId, changeKind: "delete" },
        { entityKind: "label", entityId: labelId }
      ])
    ).toBe(4n);
    const entityAnchor = await anchorFor(4n);
    // "label" sorts before "list": the label row anchors revision 4.
    expect(entityAnchor).toBe(
      plannerSyncCursorAnchor({
        revision: 4n,
        entityKind: "label",
        entityId: labelId,
        changeKind: "upsert",
        changedAt: now
      })
    );

    // A snapshot ends at the union head, with the entity anchor and no entity change.
    const snapshot = await sync({ cursor: null });
    expect(snapshot.body).toMatchObject({ cursor: "4", continuation: null, hasMore: false });
    expect(snapshot.anchor).toBe(entityAnchor);
    expect(snapshot.body.changes.map((change) => change.kind)).toEqual(["upsert", "upsert"]);
    expect(new Set(taskIds(snapshot.body.changes))).toEqual(new Set([first.id, second.id]));

    // A forward pull reaches the head in one round trip, past revisions it does not receive.
    const forward = await sync({ cursor: "1", anchor: await anchorFor(1n) });
    expect(forward.body).toMatchObject({ cursor: "4", continuation: null, hasMore: false });
    expect(taskIds(forward.body.changes)).toEqual([second.id]);
    expect(forward.anchor).toBe(entityAnchor);

    // A pull that starts after the last task revision serves nothing and still reaches the head.
    const entitiesOnly = await sync({ cursor: "2", anchor: await anchorFor(2n) });
    expect(entitiesOnly.body).toMatchObject({ changes: [], cursor: "4", hasMore: false });
    expect(entitiesOnly.anchor).toBe(entityAnchor);

    // The up-to-date poll at an entity-only head stays a lock-free head-and-anchor read.
    const { value: poll, recorded } = await record(() =>
      sync({ cursor: "4", anchor: entityAnchor })
    );
    expect(poll.body).toMatchObject({ changes: [], cursor: "4", hasMore: false });
    expect(poll.anchor).toBe(entityAnchor);
    expect(
      recorded.filter(({ text }) => /pg_advisory_xact_lock|\bfor update\b/i.test(text))
    ).toEqual([]);
    expect(recorded.filter(({ text }) => /later\.revision/i.test(text))).toEqual([]);
    expect(recorded.filter(({ text }) => /^\s*(insert|update|delete)\b/i.test(text))).toEqual([]);
    // One more statement than a task head: the entity anchor is read only when no task row exists.
    expect(recorded.length).toBeLessThanOrEqual(9);

    // Another history at the same revision, or a cursor past the head, resets.
    await expectCursorReset({
      cursor: "4",
      anchor: plannerSyncCursorAnchor({
        revision: 4n,
        taskId: labelId,
        changeKind: "upsert",
        changedAt: now
      })
    });
    await expectCursorReset({ cursor: "5" });

    // Pulling read the entity log and left it as the test recorded it.
    const [{ rows }] = await harness.queryRows<{ rows: number }>(
      `select count(*)::int as rows from owner_entity_changes where owner_id = $1`,
      [ownerId]
    );
    expect(rows).toBe(3);
  });

  it("anchors a revision that holds task and entity rows to its first task row", async () => {
    await createTask("Before");
    const task = await createTask("Mixed");
    await harness.database.insert(ownerEntityChanges).values({
      ownerId,
      revision: task.revision!,
      entityKind: "label",
      entityId: "00000000-0000-4000-8000-000000000001",
      changeKind: "upsert",
      changedAt: now
    });
    const [taskRow] = await harness.database
      .select()
      .from(taskChanges)
      .where(and(eq(taskChanges.ownerId, ownerId), eq(taskChanges.revision, task.revision!)));
    const taskAnchor = plannerSyncCursorAnchor(taskRow!);

    const pulled = await sync({ cursor: "1", anchor: await anchorFor(1n) });
    expect(pulled.body).toMatchObject({ cursor: String(task.revision), hasMore: false });
    expect(taskIds(pulled.body.changes)).toEqual([task.id]);
    expect(pulled.anchor).toBe(taskAnchor);
    expect(await anchorFor(task.revision!)).toBe(taskAnchor);
  });

  it("pages a large mixed revision group for a revision-2 client without entity continuations", async () => {
    await createTask("Before the group");
    const ids = await seedMixedGroup({
      revision: 2n,
      count: 150,
      entities: [
        { entityKind: "list", entityId: randomUUID() },
        { entityKind: "label", entityId: randomUUID() },
        { entityKind: "saved-view", entityId: randomUUID() }
      ]
    });
    const anchor1 = await anchorFor(1n);

    const first = await sync({ cursor: "1", anchor: anchor1 });
    expect(first.body).toMatchObject({
      cursor: "1",
      continuation: { revision: "2", afterTaskId: ids[99] },
      hasMore: true
    });
    // A revision-2 browser parses the continuation strictly.
    expect(Object.keys(first.body.continuation!).sort()).toEqual(["afterTaskId", "revision"]);
    expect(first.anchor).toBe(anchor1);
    expect(taskIds(first.body.changes)).toEqual(ids.slice(0, 100));

    const second = await sync({
      cursor: first.body.cursor,
      continuation: first.body.continuation,
      anchor: first.anchor
    });
    expect(second.body).toMatchObject({ cursor: "2", continuation: null, hasMore: false });
    expect(taskIds(second.body.changes)).toEqual(ids.slice(100));
    expect(second.anchor).toBe(await anchorFor(2n));
  });

  it("continues a group after an entity position, as a rollback from Release B requires", async () => {
    await createTask("Before the group");
    const listId = "60000000-0000-4000-8000-000000000001";
    await seedMixedGroup({
      revision: 2n,
      count: 3,
      entities: [
        { entityKind: "label", entityId: "60000000-0000-4000-8000-000000000002" },
        { entityKind: "list", entityId: listId }
      ]
    });
    await createTask("After the group");
    const anchor1 = await anchorFor(1n);
    const entityContinuation = {
      revision: "2",
      afterTaskId: SYNC_CONTINUATION_ENTITY_TASK_ID,
      afterEntity: { kind: "label", id: "60000000-0000-4000-8000-000000000002" }
    };

    // Release A serves no entities: the group's task rows were already served, so it is complete.
    for (const clientRevision of [3, 2]) {
      const continued = await sync({
        cursor: "1",
        continuation: entityContinuation,
        anchor: anchor1,
        clientRevision
      });
      expect(continued.body).toMatchObject({
        changes: [],
        cursor: "2",
        continuation: null,
        hasMore: true
      });
      expect(continued.anchor).toBe(await anchorFor(2n));
    }

    // A position that names no entity change at that revision belongs to another history.
    await expectCursorReset({
      cursor: "1",
      continuation: { ...entityContinuation, afterEntity: { kind: "list", id: randomUUID() } },
      anchor: anchor1,
      clientRevision: 3
    });
    await expectCursorReset({
      cursor: "1",
      continuation: { ...entityContinuation, revision: "3" },
      anchor: anchor1,
      clientRevision: 3
    });
    // A task snapshot never pages by entity.
    await expectCursorReset({
      cursor: "0",
      continuation: { ...entityContinuation, revision: snapshotContinuationRevision(3n) },
      clientRevision: 3
    });
  });

  it("reads the union change log in pull order for the entity kinds a caller serves", async () => {
    const id = (suffix: number) => `70000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
    const taskRows: Array<[number, number, "upsert" | "delete"]> = [
      [1, 1, "upsert"],
      [2, 2, "upsert"],
      [6, 4, "upsert"],
      [6, 3, "upsert"]
    ];
    await harness.database.insert(taskChanges).values(
      taskRows.map(([revision, task, changeKind]) => ({
        ownerId,
        revision: BigInt(revision),
        taskId: id(task),
        changeKind,
        changedAt: now
      }))
    );
    const entityRows: Array<[number, string, number, "upsert" | "delete"]> = [
      [2, "list", 10, "upsert"],
      [2, "label", 11, "upsert"],
      [3, "list", 10, "upsert"],
      [4, "saved-view", 12, "upsert"],
      [5, "label", 11, "delete"],
      [6, "list", 22, "upsert"],
      [6, "label", 21, "upsert"],
      [6, "list", 20, "upsert"],
      // Byte order puts "x-b" before "xa"; a natural-language collation would not.
      [7, "xa", 30, "upsert"],
      [7, "x-b", 31, "upsert"]
    ];
    await harness.database.insert(ownerEntityChanges).values(
      entityRows.map(([revision, entityKind, entity, changeKind]) => ({
        ownerId,
        revision: BigInt(revision),
        entityKind,
        entityId: id(entity),
        changeKind,
        changedAt: now
      }))
    );
    const read = (input: Partial<Parameters<typeof listOwnerChanges>[1]>) =>
      listOwnerChanges(harness.database, {
        ownerId,
        afterRevision: 0n,
        position: null,
        entityKinds: [],
        limit: 50,
        ...input
      });
    const label = (change: Awaited<ReturnType<typeof read>>[number]) =>
      change.source === "task"
        ? `${change.revision}:task:${change.taskId.slice(-2)}:${change.changeKind}`
        : `${change.revision}:${change.entityKind}:${change.entityId.slice(-2)}:${change.changeKind}`;

    // Without entity kinds the page is the task log alone.
    expect((await read({})).map(label)).toEqual([
      "1:task:01:upsert",
      "2:task:02:upsert",
      "6:task:03:upsert",
      "6:task:04:upsert"
    ]);
    // Superseded entity rows are skipped, and only the served kinds appear.
    const all = ["list", "label", "xa", "x-b"];
    expect((await read({ entityKinds: all })).map(label)).toEqual([
      "1:task:01:upsert",
      "2:task:02:upsert",
      "3:list:10:upsert",
      "5:label:11:delete",
      "6:task:03:upsert",
      "6:task:04:upsert",
      "6:label:21:upsert",
      "6:list:20:upsert",
      "6:list:22:upsert",
      "7:x-b:31:upsert",
      "7:xa:30:upsert"
    ]);
    expect((await read({ entityKinds: all, afterRevision: 5n, limit: 3 })).map(label)).toEqual([
      "6:task:03:upsert",
      "6:task:04:upsert",
      "6:label:21:upsert"
    ]);
    // Continuing a group: after a task row the group's entity rows follow.
    expect(
      (
        await read({
          entityKinds: all,
          position: { revision: 6n, afterTaskId: id(3) }
        })
      ).map(label)
    ).toEqual(["6:task:04:upsert", "6:label:21:upsert", "6:list:20:upsert", "6:list:22:upsert"]);
    expect(
      (
        await read({
          entityKinds: all,
          position: { revision: 6n, afterEntity: { kind: "label", id: id(21) } }
        })
      ).map(label)
    ).toEqual(["6:list:20:upsert", "6:list:22:upsert"]);
    expect(
      (
        await read({
          entityKinds: all,
          position: { revision: 6n, afterEntity: { kind: "list", id: id(20) } }
        })
      ).map(label)
    ).toEqual(["6:list:22:upsert"]);
    expect(
      (
        await read({
          entityKinds: all,
          position: { revision: 7n, afterEntity: { kind: "x-b", id: id(31) } }
        })
      ).map(label)
    ).toEqual(["7:xa:30:upsert"]);
    // A caller that serves no entities finds an entity position complete.
    expect(
      await read({ position: { revision: 6n, afterEntity: { kind: "label", id: id(21) } } })
    ).toEqual([]);
    await expect(read({ entityKinds: ["List"] })).rejects.toThrow(/invalid entity kind/);
  });

  it("prunes superseded entity changes below the horizon and keeps each entity's latest", async () => {
    const list = randomUUID();
    const label = randomUUID();
    await recordEntities([{ entityKind: "list", entityId: list }]);
    await recordEntities([
      { entityKind: "list", entityId: list },
      { entityKind: "label", entityId: label }
    ]);
    await recordEntities([{ entityKind: "list", entityId: list, changeKind: "delete" }]);
    await createTask("Head");
    await harness.queryRows(
      `insert into task_sync_retention (owner_id, checkpoint_revision, checkpoint_at, next_run_at)
       values ($1, 3, $2, $3)`,
      [ownerId, new Date(now.getTime() - TASK_SYNC_CHANGE_RETENTION_MS - DAY_MS), now]
    );

    const result = await createTaskSyncRetentionRepository(harness.database).pruneOwner(ownerId, {
      now
    });
    expect(result).toMatchObject({
      horizonRevision: 3n,
      prunedTaskChanges: 0,
      prunedEntityChanges: 2,
      backlogLimited: false
    });
    const remaining = await harness.queryRows<{ revision: string; entityKind: string }>(
      `select revision::text as revision, entity_kind as "entityKind"
       from owner_entity_changes where owner_id = $1 order by revision, entity_kind`,
      [ownerId]
    );
    // The list's tombstone and the label's only change survive.
    expect(remaining).toEqual([
      { revision: "2", entityKind: "label" },
      { revision: "3", entityKind: "list" }
    ]);
  });

  it("records only the Trash entity change, and no entity receipt, while syncing tasks", async () => {
    const taskId = randomUUID();
    const created = await sync({
      cursor: null,
      mutations: [
        {
          schemaVersion: 1,
          mutationId: randomUUID(),
          clientId,
          clientSequence: "1",
          taskId,
          baseRevision: null,
          kind: "create",
          task: {
            id: taskId,
            title: "Synced task",
            notes: null,
            plannedMinutes: null,
            plannedStartMinutes: null,
            priority: "none",
            plannedDate: "2026-11-28",
            backlogWeekStart: null,
            dueDate: null,
            dueTime: null,
            positionKey: positionKeyFromLegacySortKey(1024)
          }
        }
      ]
    });
    expect(created.body.results.map(({ status }) => status)).toEqual(["applied"]);
    const deleted = await sync({
      cursor: created.body.cursor,
      anchor: created.anchor,
      mutations: [
        {
          schemaVersion: 1,
          mutationId: randomUUID(),
          clientId,
          clientSequence: "2",
          taskId,
          baseRevision: created.body.cursor,
          kind: "delete"
        }
      ]
    });
    expect(deleted.body.results.map(({ status }) => status)).toEqual(["applied"]);

    const [counts] = await harness.queryRows<{ entities: number; entityReceipts: number }>(
      `select
         (select count(*)::int from owner_entity_changes where owner_id = $1) as entities,
         (select count(*)::int from sync_mutation_receipts
          where owner_id = $1 and entity_kind is not null) as "entityReceipts"`,
      [ownerId]
    );
    expect(counts).toEqual({ entities: 1, entityReceipts: 0 });
    // Release B: the deletion moved the task to Trash, a `trashed-task` change
    // in the task change's own revision.
    expect(
      await harness.queryRows(
        `select entity.entity_kind as "entityKind", entity.change_kind as "changeKind",
                entity.revision = task.revision as "sameRevision"
         from owner_entity_changes entity
         join task_changes task
           on task.owner_id = entity.owner_id and task.task_id = entity.entity_id
         where entity.owner_id = $1 and task.change_kind = 'delete'`,
        [ownerId]
      )
    ).toEqual([{ entityKind: "trashed-task", changeKind: "upsert", sameRevision: true }]);
  });
});
