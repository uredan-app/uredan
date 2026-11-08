import { createHmac, randomUUID } from "node:crypto";

import {
  AdvancedEntityNotFoundError,
  createProfileRepository,
  createTaskRepository,
  createTaskStatusRepository,
  createTaskSyncRetentionRepository,
  lockTaskSyncOwner,
  positionKeyFromLegacySortKey,
  SYNC_RECEIPT_RETENTION_MS,
  SYNC_UNRECEIVED_SEQUENCE_LIMIT,
  TASK_SYNC_CHANGE_RETENTION_MS,
  taskChanges,
  tasks,
  taskTrash
} from "@uredan/db";
import { desc, eq } from "drizzle-orm";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import {
  PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET,
  plannerSyncCursorAnchor,
  snapshotContinuationRevision
} from "@/lib/planner-sync-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * LF-31 and LF-32 against a disposable PostgreSQL: snapshot bootstrap, the
 * up-to-date fast path, dense incremental pages, horizon pruning with cursor
 * reset, receipt expiry without stale replays, and concurrency with writers.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-retention-auth-secret-at-least-32-characters";
const rateLimitSecret = "sync-retention-rate-limit-secret-at-least-32-chars";
const ownerId = "10000000-0000-4000-8000-0000000000a1";
const sessionId = "session-sync-retention";
const clientId = "30000000-0000-4000-8000-0000000000a1";
const otherClientId = "30000000-0000-4000-8000-0000000000a2";
const now = new Date("2026-11-08T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const DAY_MS = 24 * 60 * 60 * 1000;

type Change =
  | { kind: "upsert"; revision: string; task: { id: string; title: string; revision: string } }
  | { kind: "delete"; revision: string; taskId: string };
type SyncBody = {
  results: Array<{ mutationId: string; status: string; reason?: string; revision?: string }>;
  changes: Change[];
  cursor: string;
  continuation: { revision: string; afterTaskId: string } | null;
  hasMore: boolean;
};
type Statement = { text: string; rows: number | null };

let harness: PostgresTestHarness;
let recording = false;
let statements: Statement[] = [];
let restoreQuery: (() => void) | null = null;
/** Runs once, after the next statement matching `pattern` returns and before its caller resumes. */
let afterStatement: { pattern: RegExp; run: () => Promise<void> } | null = null;

function headers(anchor: string | null = null): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-retention@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": "2",
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (anchor) result.set("x-uredan-sync-cursor-anchor", anchor);
  return result;
}

async function post(input: {
  cursor: string | null;
  continuation?: SyncBody["continuation"];
  mutations?: unknown[];
  anchor?: string | null;
}): Promise<Response> {
  return POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(input.anchor ?? null),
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

function mutation(
  kind: string,
  taskId: string,
  sequence: number,
  fields: Record<string, unknown>,
  client = clientId,
  mutationId: string = randomUUID()
) {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: client,
    clientSequence: String(sequence),
    taskId,
    baseRevision: kind === "create" ? null : "1",
    kind,
    ...fields
  };
}

async function anchorFor(revision: string): Promise<string> {
  const [row] = await harness.queryRows<{ taskId: string; changeKind: string; changedAt: Date }>(
    `select task_id::text as "taskId", change_kind as "changeKind", changed_at as "changedAt"
     from task_changes
     where owner_id = $1 and revision = $2
     order by task_id
     limit 1`,
    [ownerId, revision]
  );
  return plannerSyncCursorAnchor({
    revision: BigInt(revision),
    taskId: row!.taskId,
    changeKind: row!.changeKind,
    changedAt: row!.changedAt
  });
}

/**
 * Seeds a consistent history directly: each task has `changesPerTask` rows,
 * its latest row matches `tasks.revision` and `updated_at`, and trashed tasks
 * end with a delete. Revisions are interleaved round-robin like real use.
 */
async function seedHistory(input: { live: number; trashed: number; changesPerTask: number }) {
  const total = input.live + input.trashed;
  const ids: string[] = Array.from({ length: total }, () => randomUUID());
  const history: Array<typeof taskChanges.$inferInsert> = [];
  const latest = new Map<string, { revision: bigint; changedAt: Date }>();
  const base = now.getTime() - 60 * DAY_MS;
  for (let revision = 1; revision <= total * input.changesPerTask; revision += 1) {
    const index = (revision - 1) % total;
    const taskId = ids[index]!;
    const last = revision > total * (input.changesPerTask - 1);
    const changedAt = new Date(base + revision * 1000);
    history.push({
      ownerId,
      revision: BigInt(revision),
      taskId,
      changeKind: last && index >= input.live ? "delete" : "upsert",
      changedAt
    });
    latest.set(taskId, { revision: BigInt(revision), changedAt });
  }
  await harness.database.insert(tasks).values(
    ids.map((id, index) => ({
      id,
      ownerId,
      title: `Seeded task ${index}`,
      plannedDate: "2026-11-08",
      sortKey: (index + 1) * 1024,
      positionKey: positionKeyFromLegacySortKey((index + 1) * 1024),
      revision: latest.get(id)!.revision,
      version: input.changesPerTask,
      createdAt: new Date(base),
      updatedAt: latest.get(id)!.changedAt
    }))
  );
  for (let offset = 0; offset < history.length; offset += 1000) {
    await harness.database.insert(taskChanges).values(history.slice(offset, offset + 1000));
  }
  if (input.trashed > 0) {
    await harness.database
      .insert(taskTrash)
      .values(ids.slice(input.live).map((taskId) => ({ taskId, ownerId, deletedAt: now })));
  }
  return {
    live: ids.slice(0, input.live),
    trashed: ids.slice(input.live),
    head: BigInt(total * input.changesPerTask)
  };
}

async function record<T>(
  operation: () => Promise<T>
): Promise<{ value: T; recorded: Statement[] }> {
  statements = [];
  recording = true;
  try {
    const value = await operation();
    return { value, recorded: statements };
  } finally {
    recording = false;
  }
}

const matching = (recorded: Statement[], pattern: RegExp) =>
  recorded.filter(({ text }) => pattern.test(text));

describePostgres("sync server cost and retention with disposable PostgreSQL", () => {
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
      let result = original.apply(this, args);
      const hook = afterStatement;
      if (
        hook &&
        hook.pattern.test(text) &&
        result &&
        typeof (result as Promise<unknown>).then === "function"
      ) {
        afterStatement = null;
        result = (result as Promise<unknown>).then(async (value) => {
          await hook.run();
          return value;
        });
      }
      if (recording && text) {
        const statement: Statement = { text, rows: null };
        statements.push(statement);
        if (result && typeof (result as Promise<unknown>).then === "function") {
          (result as Promise<{ rowCount?: number | null }>).then(
            (value) => {
              statement.rows = value?.rowCount ?? null;
            },
            () => undefined
          );
        }
      }
      return result;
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

  it("bootstraps a device from a paged snapshot at the head, then pulls what changed meanwhile", async () => {
    const seeded = await seedHistory({ live: 230, trashed: 20, changesPerTask: 3 });
    const head = seeded.head.toString();

    const first = await sync({ cursor: null });
    expect(first.body).toMatchObject({
      cursor: "0",
      continuation: { revision: snapshotContinuationRevision(seeded.head) },
      hasMore: true
    });
    expect(first.anchor).toBeNull();
    expect(first.body.changes).toHaveLength(100);

    // Meanwhile: one served task changes, one unserved task is trashed, one is created.
    const repository = createTaskRepository(harness.database);
    const servedIds = first.body.changes.map(
      (change) => (change as { task: { id: string } }).task.id
    );
    const afterTaskId = first.body.continuation!.afterTaskId;
    const unserved = seeded.live.filter((id) => id > afterTaskId).sort()[0]!;
    await repository.setCompletion(ownerId, servedIds[0]!, true, now);
    await repository.trash(ownerId, unserved);
    const created = await repository.create(ownerId, {
      title: "Created during the snapshot",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 99_999
    });

    const pages = [first.body];
    let state = {
      cursor: first.body.cursor,
      continuation: first.body.continuation,
      anchor: first.anchor
    };
    let final = first;
    while (state.continuation) {
      final = await sync(state);
      pages.push(final.body);
      state = {
        cursor: final.body.cursor,
        continuation: final.body.continuation,
        anchor: final.anchor
      };
    }

    expect(pages).toHaveLength(3);
    expect(pages.slice(0, -1).every((page) => page.cursor === "0" && page.hasMore)).toBe(true);
    expect(final.body).toMatchObject({ cursor: head, continuation: null, hasMore: true });
    expect(final.anchor).toBe(await anchorFor(head));
    const snapshotChanges = pages.flatMap((page) => page.changes);
    // Only active tasks, each once, and no tombstones.
    expect(snapshotChanges.every((change) => change.kind === "upsert")).toBe(true);
    const snapshotIds = snapshotChanges.map(
      (change) => (change as { task: { id: string } }).task.id
    );
    expect(new Set(snapshotIds).size).toBe(snapshotIds.length);
    expect(snapshotIds.filter((id) => seeded.trashed.includes(id))).toEqual([]);
    expect(snapshotIds).not.toContain(unserved);
    expect(new Set(snapshotIds.filter((id) => id !== created.id))).toEqual(
      new Set(seeded.live.filter((id) => id !== unserved))
    );

    // The forward pull from the snapshot revision delivers every concurrent change.
    const forward = await sync({ cursor: final.body.cursor, anchor: final.anchor });
    expect(forward.body.hasMore).toBe(false);
    expect(forward.body.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "upsert",
          task: expect.objectContaining({ id: servedIds[0] })
        }),
        { kind: "delete", revision: expect.any(String), taskId: unserved },
        expect.objectContaining({
          kind: "upsert",
          task: expect.objectContaining({ id: created.id })
        })
      ])
    );
    expect(forward.body.changes).toHaveLength(3);
  });

  it("answers an up-to-date poll without owner locks, row locks, history scans, or task writes", async () => {
    await seedHistory({ live: 40, trashed: 4, changesPerTask: 3 });
    let page = await sync({ cursor: null });
    while (page.body.continuation || page.body.hasMore) {
      page = await sync({
        cursor: page.body.cursor,
        continuation: page.body.continuation,
        anchor: page.anchor
      });
    }

    const rateLimitRequests = async () =>
      (
        await harness.queryRows<{ requests: number }>(
          `select coalesce(sum(request_count), 0)::int as requests from rate_limits`
        )
      )[0]!.requests;
    // Snapshot pages are costly pulls, so the bootstrap consumed the pull limit.
    const countedBefore = await rateLimitRequests();
    expect(countedBefore).toBeGreaterThan(0);
    const { value: poll, recorded } = await record(() =>
      sync({ cursor: page.body.cursor, anchor: page.anchor })
    );
    expect(poll.body).toMatchObject({ changes: [], cursor: page.body.cursor, hasMore: false });
    expect(poll.anchor).toBe(page.anchor);
    expect(matching(recorded, /pg_advisory_xact_lock/i)).toEqual([]);
    expect(matching(recorded, /\bfor update\b/i)).toEqual([]);
    expect(matching(recorded, /distinct on/i)).toEqual([]);
    // No write at all: an up-to-date poll does not even consume the pull limit.
    expect(matching(recorded, /^\s*(insert|update|delete)\b/i)).toEqual([]);
    expect(recorded.length).toBeLessThanOrEqual(8);
    expect(await rateLimitRequests()).toBe(countedBefore);
    // A pull that does real work is counted.
    await sync({ cursor: "1" });
    expect(await rateLimitRequests()).toBe(countedBefore + 1);

    // Uploads lock only the tasks they change and never rescan the owner.
    const taskIds = (
      await harness.queryRows<{ id: string }>(
        `select id::text as id from tasks where owner_id = $1 and completed_at is null
         and not exists (select 1 from task_trash where task_id = tasks.id) order by id limit 3`,
        [ownerId]
      )
    ).map(({ id }) => id);
    const { value: upload, recorded: uploadStatements } = await record(() =>
      sync({
        cursor: poll.body.cursor,
        anchor: poll.anchor,
        mutations: taskIds.map((taskId, index) =>
          mutation("set-completion", taskId, index + 1, { completed: true })
        )
      })
    );
    expect(upload.body.results.map(({ status }) => status)).toEqual([
      "applied",
      "applied",
      "applied"
    ]);
    expect(matching(uploadStatements, /distinct on/i)).toEqual([]);
    expect(
      matching(uploadStatements, /\bfor update\b/i).every(({ rows }) => rows === null || rows <= 1)
    ).toBe(true);
  });

  it("fills incremental pages past superseded changes and ends a superseded group", async () => {
    const repository = createTaskRepository(harness.database);
    const anchorTask = await repository.create(ownerId, {
      title: "Synced before",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 512
    });
    const cursor = anchorTask.revision!.toString();
    const busy = await repository.create(ownerId, {
      title: "Edited often",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 1024
    });
    for (let index = 0; index < 120; index += 1) {
      await repository.update(ownerId, busy.id, { title: `Edit ${index}` });
    }
    const quiet = await repository.create(ownerId, {
      title: "Created after the edits",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 2048
    });
    // 122 change rows after the cursor, but only two current tasks: one page.
    const dense = await sync({ cursor, anchor: await anchorFor(cursor) });
    expect(
      dense.body.changes.map((change) => (change as { task: { id: string } }).task.id)
    ).toEqual([busy.id, quiet.id]);
    expect(dense.body).toMatchObject({ continuation: null, hasMore: false });

    // One revision group of 150 tasks, then the unserved part is superseded.
    const groupIds = Array.from({ length: 150 }, () => randomUUID()).sort();
    const groupRevision = BigInt(dense.body.cursor) + 1n;
    await harness.database.transaction(async (transaction) => {
      await lockTaskSyncOwner(transaction, ownerId);
      await transaction.insert(tasks).values(
        groupIds.map((id, index) => ({
          id,
          ownerId,
          title: `Group task ${index}`,
          plannedDate: "2026-11-09",
          sortKey: (index + 1) * 1024,
          positionKey: positionKeyFromLegacySortKey((index + 1) * 1024),
          revision: groupRevision,
          version: 1,
          createdAt: now,
          updatedAt: now
        }))
      );
      await transaction.insert(taskChanges).values(
        groupIds.map((taskId) => ({
          ownerId,
          revision: groupRevision,
          taskId,
          changeKind: "upsert",
          changedAt: now
        }))
      );
    });
    const groupPage = await sync({ cursor: dense.body.cursor, anchor: dense.anchor });
    expect(groupPage.body).toMatchObject({
      cursor: dense.body.cursor,
      continuation: { revision: groupRevision.toString(), afterTaskId: groupIds[99] },
      hasMore: true
    });
    expect(groupPage.body.changes).toHaveLength(100);
    for (const id of groupIds.slice(100)) {
      await repository.update(ownerId, id, { title: "Superseded before the next page" });
    }
    const groupEnd = await sync({
      cursor: groupPage.body.cursor,
      continuation: groupPage.body.continuation,
      anchor: groupPage.anchor
    });
    expect(groupEnd.body).toMatchObject({
      changes: [],
      cursor: groupRevision.toString(),
      continuation: null,
      hasMore: true
    });
    expect(groupEnd.anchor).toBe(await anchorFor(groupRevision.toString()));
    const rest = await sync({ cursor: groupEnd.body.cursor, anchor: groupEnd.anchor });
    expect(rest.body.changes).toHaveLength(50);
    expect(rest.body.hasMore).toBe(false);
  });

  it("prunes superseded history behind the horizon, keeps every latest change, and resets older cursors", async () => {
    const seeded = await seedHistory({ live: 8, trashed: 2, changesPerTask: 5 });
    // Revision 30 was the head 31 days ago.
    await harness.queryRows(
      `insert into task_sync_retention (owner_id, checkpoint_revision, checkpoint_at, next_run_at)
       values ($1, 30, $2, $3)`,
      [ownerId, new Date(now.getTime() - TASK_SYNC_CHANGE_RETENTION_MS - DAY_MS), now]
    );
    const before = await harness.queryRows<{
      revision: string;
      taskId: string;
      changeKind: string;
    }>(
      `select revision::text as revision, task_id::text as "taskId", change_kind as "changeKind"
       from task_changes where owner_id = $1 order by task_changes.revision, task_changes.task_id`,
      [ownerId]
    );
    const latestRevision = new Map<string, string>();
    for (const row of before) latestRevision.set(row.taskId, row.revision);
    const expectedPruned = before.filter(
      (row) => BigInt(row.revision) < 30n && latestRevision.get(row.taskId) !== row.revision
    ).length;
    // Revisions 1-29 are all superseded: every task's latest change is in 41-50.
    expect(expectedPruned).toBe(29);

    const retention = createTaskSyncRetentionRepository(harness.database);
    // A small row limit drains the owner in bounded batches within one run.
    const summary = await retention.run({ now, rowLimit: 6 });
    expect(summary).toMatchObject({
      processed: 5,
      failed: 0,
      prunedTaskChanges: 29,
      prunedSyncReceipts: 0,
      backlogLimited: true,
      healthy: true
    });

    const after = await harness.queryRows<{ revision: string; taskId: string; changeKind: string }>(
      `select revision::text as revision, task_id::text as "taskId", change_kind as "changeKind"
       from task_changes where owner_id = $1 order by task_changes.revision, task_changes.task_id`,
      [ownerId]
    );
    expect(after).toHaveLength(before.length - 29);
    // Every task keeps its latest change, including the two tombstones, and
    // nothing at or above the horizon was touched.
    for (const [taskId, revision] of latestRevision) {
      expect(after).toContainEqual(expect.objectContaining({ taskId, revision }));
    }
    expect(
      after
        .filter((row) => row.changeKind === "delete")
        .map(({ taskId }) => taskId)
        .sort()
    ).toEqual([...seeded.trashed].sort());
    expect(after.filter((row) => BigInt(row.revision) >= 30n)).toEqual(
      before.filter((row) => BigInt(row.revision) >= 30n)
    );
    const [state] = await harness.queryRows<{
      horizon: string;
      checkpointRevision: string;
      nextRunAt: Date;
    }>(
      `select change_horizon_revision::text as horizon, checkpoint_revision::text as "checkpointRevision",
              next_run_at as "nextRunAt"
       from task_sync_retention where owner_id = $1`,
      [ownerId]
    );
    expect(state).toMatchObject({ horizon: "30", checkpointRevision: seeded.head.toString() });
    expect(state!.nextRunAt.getTime()).toBe(now.getTime() + DAY_MS);

    // Below the horizon: a typed cursor reset. At or above it: an ordinary pull.
    const reset = await post({ cursor: "20" });
    expect(reset.status).toBe(409);
    await expect(reset.json()).resolves.toMatchObject({ code: "cursor-reset" });
    const atHorizon = await sync({ cursor: "30", anchor: await anchorFor("30") });
    expect(atHorizon.body.cursor).toBe(seeded.head.toString());
    // The snapshot never passes through a cursor below the horizon.
    let page = await sync({ cursor: null });
    const served: string[] = [];
    for (;;) {
      served.push(
        ...page.body.changes.map((change) => (change as { task: { id: string } }).task.id)
      );
      if (!page.body.continuation) break;
      page = await sync({ cursor: page.body.cursor, continuation: page.body.continuation });
    }
    expect(page.body.cursor).toBe(seeded.head.toString());
    expect(served.sort()).toEqual([...seeded.live].sort());

    // A second run inside the window neither moves the horizon nor revisits the owner.
    await expect(retention.run({ now })).resolves.toMatchObject({
      attempted: 0,
      prunedTaskChanges: 0
    });
  });

  it("never re-applies a mutation whose receipt expired", async () => {
    const taskId = randomUUID();
    const create = mutation("create", taskId, 1, {
      task: {
        id: taskId,
        title: "Receipt expiry",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: "2026-11-08",
        backlogWeekStart: null,
        positionKey: positionKeyFromLegacySortKey(1024)
      }
    });
    const complete = mutation("set-completion", taskId, 2, { completed: true });
    const move = mutation("place", taskId, 3, {
      plannedDate: "2026-11-12",
      backlogWeekStart: null,
      positionKey: positionKeyFromLegacySortKey(2048),
      previousPlannedDate: "2026-11-08",
      previousBacklogWeekStart: null,
      previousPositionKey: positionKeyFromLegacySortKey(1024),
      beforeId: null,
      afterId: null
    });
    const reopen = mutation("set-completion", taskId, 4, { completed: false });
    const moveBack = mutation("place", taskId, 5, {
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      positionKey: positionKeyFromLegacySortKey(1024),
      previousPlannedDate: "2026-11-12",
      previousBacklogWeekStart: null,
      previousPositionKey: positionKeyFromLegacySortKey(2048),
      beforeId: null,
      afterId: null
    });
    let cursor: string | null = null;
    for (const item of [create, complete, move, reopen, moveBack]) {
      const page = await sync({ cursor, mutations: [item] });
      expect(page.body.results).toEqual([expect.objectContaining({ status: "applied" })]);
      cursor = page.body.cursor;
    }

    // The first three receipts age past the TTL and are pruned.
    await harness.queryRows(
      `update sync_mutation_receipts set created_at = $2
       where owner_id = $1 and client_sequence <= 3`,
      [ownerId, new Date(now.getTime() - SYNC_RECEIPT_RETENTION_MS - DAY_MS)]
    );
    await expect(
      createTaskSyncRetentionRepository(harness.database).run({ now })
    ).resolves.toMatchObject({ prunedSyncReceipts: 3, failed: 0 });
    await expect(
      harness.queryRows(
        `select client_id::text as "clientId", pruned_through_sequence::text as sequence
         from sync_client_receipt_horizons where owner_id = $1`,
        [ownerId]
      )
    ).resolves.toEqual([{ clientId, sequence: "3" }]);

    // A late replay of the pruned completion and placement must not reapply them.
    const replay = await sync({ cursor, mutations: [create, complete, move] });
    expect(replay.body.results).toEqual([
      { mutationId: create.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: complete.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: move.mutationId, status: "rejected", reason: "invalid" }
    ]);
    const [current] = await harness.queryRows<{ completedAt: Date | null; plannedDate: string }>(
      `select completed_at as "completedAt", planned_date::text as "plannedDate"
       from tasks where owner_id = $1 and id = $2`,
      [ownerId, taskId]
    );
    expect(current).toEqual({ completedAt: null, plannedDate: "2026-11-08" });
    // The rejection is a durable receipt, so even a server without the
    // horizon check (a rollback) answers the same way.
    await expect(
      harness.queryRows(
        `select status, reason from sync_mutation_receipts where owner_id = $1 and mutation_id = $2`,
        [ownerId, complete.mutationId]
      )
    ).resolves.toEqual([{ status: "rejected", reason: "invalid" }]);
    const again = await sync({ cursor: replay.body.cursor, mutations: [complete] });
    expect(again.body.results).toEqual([
      { mutationId: complete.mutationId, status: "rejected", reason: "invalid" }
    ]);

    // Retained receipts still replay as duplicates; new work still applies.
    const fresh = await sync({
      cursor: again.body.cursor,
      mutations: [
        reopen,
        mutation("set-completion", taskId, 6, { completed: true }),
        mutation(
          "patch",
          taskId,
          1,
          { values: { title: "Other device" }, expected: { title: "Receipt expiry" } },
          otherClientId
        )
      ]
    });
    expect(fresh.body.results.map(({ status }) => status)).toEqual([
      "duplicate",
      "applied",
      "applied"
    ]);
  });

  it("serializes pruning with writers while polls proceed, and never double-claims an owner", async () => {
    await seedHistory({ live: 6, trashed: 0, changesPerTask: 4 });
    await harness.queryRows(
      `insert into task_sync_retention (owner_id, checkpoint_revision, checkpoint_at, next_run_at)
       values ($1, 12, $2, $3)`,
      [ownerId, new Date(now.getTime() - TASK_SYNC_CHANGE_RETENTION_MS - DAY_MS), now]
    );
    const head = (await sync({ cursor: null })).body.cursor;
    const headAnchor = await anchorFor(head);

    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalHeld!: () => void;
    const held = new Promise<void>((resolve) => {
      signalHeld = resolve;
    });
    const writer = harness.database.transaction(async (transaction) => {
      await lockTaskSyncOwner(transaction, ownerId);
      signalHeld();
      await hold;
    });
    const retention = createTaskSyncRetentionRepository(harness.database);
    let pruning: Promise<unknown> | null = null;
    try {
      await held;
      // An up-to-date poll does not wait for the owner lock.
      const poll = await Promise.race([
        sync({ cursor: head, anchor: headAnchor }).then(() => "answered"),
        new Promise((resolve) => setTimeout(() => resolve("blocked"), 2_000))
      ]);
      expect(poll).toBe("answered");

      pruning = retention.pruneOwner(ownerId, { now });
      let waiting = false;
      for (let attempt = 0; attempt < 100 && !waiting; attempt += 1) {
        const [state] = await harness.queryRows<{ waiting: boolean }>(
          `select exists (select 1 from pg_locks where locktype = 'advisory' and not granted) as waiting`
        );
        waiting = state?.waiting ?? false;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
    } finally {
      release();
      await writer;
    }
    // Revisions 1-11 are superseded (each task's latest change is in 19-24).
    await expect(pruning).resolves.toMatchObject({ horizonRevision: 12n, prunedTaskChanges: 11 });

    // Overlapping runs over several owners process each owner exactly once.
    const owners = Array.from(
      { length: 6 },
      (_, index) => `10000000-0000-4000-8000-0000000000b${index}`
    );
    await harness.seedAuthUsers(owners);
    for (const owner of owners) {
      await createProfileRepository(harness.database).ensure({
        userId: owner,
        timezone: "UTC",
        now
      });
    }
    await harness.queryRows(`delete from task_sync_retention`);
    const [left, right] = await Promise.all([
      retention.run({ now, ownersPerRound: 2 }),
      retention.run({ now, ownersPerRound: 2 })
    ]);
    expect(left.attempted + right.attempted).toBe(owners.length + 1);
    expect(left.failed + right.failed).toBe(0);
    await expect(
      harness.queryRows<{ due: number }>(
        `select count(*)::int as due from task_sync_retention where next_run_at <= $1`,
        [now]
      )
    ).resolves.toEqual([{ due: 0 }]);
  });

  it("marks snapshot continuations so a pre-amendment server resets instead of completing them", async () => {
    // One revision group touching every task, like a large rollover: a
    // continuation row (H, afterTaskId) exists, which an unmarked snapshot
    // continuation would let an older server accept as a group continuation.
    const repository = createTaskRepository(harness.database);
    const ids = Array.from({ length: 150 }, () => randomUUID()).sort();
    await harness.database.transaction(async (transaction) => {
      await lockTaskSyncOwner(transaction, ownerId);
      await transaction.insert(tasks).values(
        ids.map((id, index) => ({
          id,
          ownerId,
          title: `Rolled task ${index}`,
          plannedDate: "2026-11-08",
          sortKey: (index + 1) * 1024,
          positionKey: positionKeyFromLegacySortKey((index + 1) * 1024),
          revision: 1n,
          version: 1,
          createdAt: now,
          updatedAt: now
        }))
      );
      await transaction.insert(taskChanges).values(
        ids.map((taskId) => ({
          ownerId,
          revision: 1n,
          taskId,
          changeKind: "upsert",
          changedAt: now
        }))
      );
    });
    await repository.create(ownerId, {
      title: "Later task",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 1
    });

    const first = await sync({ cursor: null });
    const marked = first.body.continuation!;
    const head = (
      await harness.queryRows<{ head: string }>(
        `select max(revision)::text as head from task_changes where owner_id = $1`,
        [ownerId]
      )
    )[0]!.head;
    expect(marked.revision).toBe(snapshotContinuationRevision(BigInt(head)));
    // A pre-amendment server rejects a continuation above the owner head with
    // cursor-reset, and no change row exists at the marked revision.
    expect(BigInt(marked.revision)).toBeGreaterThan(BigInt(head));
    expect(BigInt(marked.revision)).toBeGreaterThanOrEqual(
      PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET
    );
    await expect(
      harness.queryRows(`select 1 from task_changes where owner_id = $1 and revision = $2`, [
        ownerId,
        marked.revision
      ])
    ).resolves.toEqual([]);

    // An unmarked continuation at cursor zero is a pre-amendment replay page,
    // even when its group row exists: the replica rebuilds instead.
    const unmarked = await post({
      cursor: "0",
      continuation: { revision: "1", afterTaskId: ids[99]! }
    });
    expect(unmarked.status).toBe(409);
    await expect(unmarked.json()).resolves.toMatchObject({ code: "cursor-reset" });
    // A marked continuation is only valid at cursor zero.
    const misplaced = await post({ cursor: "1", continuation: marked });
    expect(misplaced.status).toBe(409);
    await expect(misplaced.json()).resolves.toMatchObject({ code: "cursor-reset" });

    const rest = await sync({ cursor: first.body.cursor, continuation: marked });
    expect(rest.body).toMatchObject({ cursor: head, continuation: null, hasMore: false });
    expect(first.body.changes.length + rest.body.changes.length).toBe(151);
  });

  it("serializes statuses without the owner lock and tolerates a task deleted meanwhile", async () => {
    const statuses = createTaskStatusRepository(harness.database);
    const repository = createTaskRepository(harness.database);
    const global = await statuses.listCatalog(ownerId);
    await statuses.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: true },
      global.version
    );
    // Today's first request claims rollover under the owner lock; claim it now.
    await sync({ cursor: null });
    const base = await repository.create(ownerId, {
      title: "Synced before",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 1
    });
    const changed = await repository.create(ownerId, {
      title: "Has a status",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 2
    });
    const cursor = base.revision!.toString();
    const cursorAnchor = await anchorFor(cursor);

    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalHeld!: () => void;
    const held = new Promise<void>((resolve) => {
      signalHeld = resolve;
    });
    const writer = harness.database.transaction(async (transaction) => {
      await lockTaskSyncOwner(transaction, ownerId);
      signalHeld();
      await hold;
    });
    try {
      await held;
      const { value: pull, recorded } = await record(() =>
        Promise.race([
          sync({ cursor, anchor: cursorAnchor }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("The pull waited for the owner lock.")), 2_000)
          )
        ])
      );
      expect(pull.body.changes).toEqual([
        expect.objectContaining({
          kind: "upsert",
          task: expect.objectContaining({ id: changed.id, status: expect.objectContaining({}) })
        })
      ]);
      expect(matching(recorded, /pg_advisory_xact_lock/i)).toEqual([]);
      expect(matching(recorded, /\bfor update\b/i)).toEqual([]);
    } finally {
      release();
      await writer;
    }

    // A task hard-deleted between the pull's task read and its status read is
    // skipped, where the locking read fails the whole call.
    const missing = randomUUID();
    await expect(statuses.readForTasks(ownerId, [changed.id, missing])).resolves.toEqual([
      expect.objectContaining({ taskId: changed.id })
    ]);
    await expect(statuses.getForTasks(ownerId, [changed.id, missing])).rejects.toBeInstanceOf(
      AdvancedEntityNotFoundError
    );
  });

  it("reports more when rows committed after the head read remain unread", async () => {
    const repository = createTaskRepository(harness.database);
    const synced = await repository.create(ownerId, {
      title: "Synced",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 1
    });
    const cursor = synced.revision!.toString();
    const anchor = await anchorFor(cursor);
    const commitAfterHeadRead = (count: number) => async () => {
      await harness.database.transaction(async (transaction) => {
        await lockTaskSyncOwner(transaction, ownerId);
        const [head] = await transaction
          .select({ revision: taskChanges.revision })
          .from(taskChanges)
          .where(eq(taskChanges.ownerId, ownerId))
          .orderBy(desc(taskChanges.revision))
          .limit(1);
        const ids = Array.from({ length: count }, () => randomUUID());
        await transaction.insert(tasks).values(
          ids.map((id, index) => ({
            id,
            ownerId,
            title: `Committed meanwhile ${index}`,
            plannedDate: "2026-11-08",
            sortKey: 2048 + index,
            positionKey: positionKeyFromLegacySortKey(2048 + index),
            revision: head!.revision + BigInt(index + 1),
            version: 1,
            createdAt: now,
            updatedAt: now
          }))
        );
        await transaction.insert(taskChanges).values(
          ids.map((taskId, index) => ({
            ownerId,
            revision: head!.revision + BigInt(index + 1),
            taskId,
            changeKind: "upsert",
            changedAt: now
          }))
        );
      });
    };

    // The head is read first; 150 single-task revisions commit before the rows
    // query, which then sees a full page plus an overflow row past the head.
    await repository.create(ownerId, {
      title: "One new change",
      plannedDate: "2026-11-08",
      backlogWeekStart: null,
      sortKey: 3
    });
    afterStatement = {
      pattern: /"task_sync_retention"/i,
      run: commitAfterHeadRead(150)
    };
    const raced = await sync({ cursor, anchor });
    expect(afterStatement).toBeNull();
    expect(raced.body.changes).toHaveLength(100);
    expect(raced.body).toMatchObject({ continuation: null, hasMore: true });
    const drained = await sync({ cursor: raced.body.cursor, anchor: raced.anchor });
    expect(drained.body.changes).toHaveLength(51);
    expect(drained.body.hasMore).toBe(false);

    // A snapshot's last page re-reads the head: here a write commits right
    // after that page reads the head, which still equals the snapshot revision.
    const firstPage = await sync({ cursor: null });
    expect(firstPage.body.continuation).not.toBeNull();
    afterStatement = { pattern: /"task_sync_retention"/i, run: commitAfterHeadRead(1) };
    const lastPage = await sync({
      cursor: firstPage.body.cursor,
      continuation: firstPage.body.continuation
    });
    expect(afterStatement).toBeNull();
    expect(lastPage.body.continuation).toBeNull();
    expect(lastPage.body.hasMore).toBe(true);
  });

  it("applies a never-uploaded sequence below the receipt horizon but refuses pruned replays", async () => {
    const taskId = randomUUID();
    const patch = (sequence: number, title: string, expected: string) =>
      mutation("patch", taskId, sequence, { values: { title }, expected: { title: expected } });
    const create = mutation("create", taskId, 1, {
      task: {
        id: taskId,
        title: "Gap",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: "2026-11-08",
        backlogWeekStart: null,
        positionKey: positionKeyFromLegacySortKey(1024)
      }
    });
    // Sequence 2 is set aside on the device before upload; 3 and 4 upload.
    const setAside = mutation("set-completion", taskId, 2, { completed: true });
    const third = patch(3, "Third", "Gap");
    const fourth = patch(4, "Fourth", "Third");
    let cursor: string | null = null;
    for (const item of [create, third, fourth]) {
      const page = await sync({ cursor, mutations: [item] });
      expect(page.body.results).toEqual([expect.objectContaining({ status: "applied" })]);
      cursor = page.body.cursor;
    }
    const age = (sequences: string) =>
      harness.queryRows(
        `update sync_mutation_receipts set created_at = $2
         where owner_id = $1 and client_sequence = any($3::bigint[])`,
        [ownerId, new Date(now.getTime() - SYNC_RECEIPT_RETENTION_MS - DAY_MS), sequences]
      );
    const horizon = async () =>
      (
        await harness.queryRows<{ through: string; unreceived: string[] | null }>(
          `select pruned_through_sequence::text as through,
                  array(select value::text from unnest(unreceived_sequences) as value) as unreceived
           from sync_client_receipt_horizons where owner_id = $1 and client_id = $2`,
          [ownerId, clientId]
        )
      )[0];
    const retention = createTaskSyncRetentionRepository(harness.database);
    await age("{1,3,4}");
    await retention.pruneOwner(ownerId, { now });
    await expect(horizon()).resolves.toEqual({ through: "4", unreceived: ["2"] });

    // Restoring the set-aside change uploads its original sequence: it applies.
    const restored = await sync({ cursor, mutations: [setAside, third] });
    expect(restored.body.results).toEqual([
      expect.objectContaining({ mutationId: setAside.mutationId, status: "applied" }),
      { mutationId: third.mutationId, status: "rejected", reason: "invalid" }
    ]);
    await expect(horizon()).resolves.toEqual({ through: "4", unreceived: [] });
    // Once its own receipt expires too, a late replay of it is refused.
    await age("{2}");
    await retention.pruneOwner(ownerId, { now });
    const replay = await sync({ cursor: restored.body.cursor, mutations: [setAside] });
    expect(replay.body.results).toEqual([
      { mutationId: setAside.mutationId, status: "rejected", reason: "invalid" }
    ]);

    // Gaps are bounded: only the newest 512 never-received sequences are kept.
    const far = patch(2000, "Far ahead", "Fourth");
    expect((await sync({ cursor: replay.body.cursor, mutations: [far] })).body.results).toEqual([
      expect.objectContaining({ status: "applied" })
    ]);
    await age("{2000}");
    await retention.pruneOwner(ownerId, { now });
    const bounded = await horizon();
    expect(bounded?.through).toBe("2000");
    expect(bounded?.unreceived).toHaveLength(SYNC_UNRECEIVED_SEQUENCE_LIMIT);
    expect(bounded?.unreceived?.at(0)).toBe(String(2000 - SYNC_UNRECEIVED_SEQUENCE_LIMIT));
    expect(bounded?.unreceived?.at(-1)).toBe("1999");
    const late = await sync({
      cursor: null,
      mutations: [patch(1999, "Restored late", "Far ahead"), patch(100, "Too old", "Far ahead")]
    });
    expect(late.body.results.map(({ status }) => status)).toEqual(["applied", "rejected"]);
  });
});
