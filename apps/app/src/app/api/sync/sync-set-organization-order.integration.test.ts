import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskListRepository,
  createTaskRepository,
  legacySortKeyFromPositionKey,
  positionKeyFromLegacySortKey
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Track B step B5 (ADR 0055, "Ordering keys") against a disposable PostgreSQL:
 * `set-organization-order` through `/api/sync` calls `tasks.move_in_list`. The task takes the
 * midpoint of its anchors' List keys, or the List is renumbered when none fits, and the List's
 * tasks on its planned day trade their Planner slots, writing `sort_key` and `position_key`. It
 * runs only while the deployment lists the kind; until then the server holds it, and the tasks
 * its `plannerSlots` name, with no receipt.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-organization-order-auth-secret-at-least-32";
const rateLimitSecret = "sync-organization-order-rate-limit-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000f5";
const sessionId = "session-sync-organization-order";
const clientId = "30000000-0000-4000-8000-0000000000f5";
const now = new Date("2026-12-14T10:00:00.000Z");
const instant = now.toISOString();
const day = "2026-12-14";
const otherDay = "2026-12-15";
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type SyncResult = {
  mutationId: string;
  status: string;
  reason?: string;
  fields?: string[];
  revision?: string | null;
};
type SyncBody = { results: SyncResult[]; cursor: string };

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-organization-order@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(PLANNER_SYNC_ENTITY_CLIENT_REVISION),
    [TEST_NOW_HEADER]: instant,
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
}

async function sync(mutations: unknown[]) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: "0",
        continuation: null,
        mutations
      })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    features: response.headers.get("x-uredan-sync-features")
  };
}

async function taskHead(taskId: string): Promise<string> {
  const [row] = await harness.queryRows<{ revision: string | null }>(
    `select max(revision)::text as revision from task_changes
      where owner_id = $1 and task_id = $2`,
    [ownerId, taskId]
  );
  return row?.revision ?? "0";
}

async function receiptCount(): Promise<number> {
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from sync_mutation_receipts where owner_id = $1`,
    [ownerId]
  );
  return row?.count ?? 0;
}

type Seed = {
  title: string;
  /** Its List key; tasks are created in this order. */
  key: number;
  plannedDate?: string | null;
  /** Its Planner slot on its day. */
  sortKey?: number;
  completed?: boolean;
  /** Outside the List, as another task on the same Planner day. */
  outside?: boolean;
};

/** A List with these tasks, at exactly these List keys and Planner slots. */
async function listWith(seeds: Seed[]) {
  const lists = createTaskListRepository(harness.database);
  const tasks = createTaskRepository(harness.database);
  const list = await lists.create(ownerId, { name: "Errands" });
  const ids: Record<string, string> = {};
  for (const seed of seeds) {
    const task = await tasks.create(ownerId, {
      title: seed.title,
      plannedDate: seed.plannedDate === undefined ? day : seed.plannedDate,
      backlogWeekStart: null,
      sortKey: seed.sortKey ?? seed.key
    });
    ids[seed.title] = task.id;
    if (!seed.outside) {
      await lists.assignTasks(ownerId, { taskIds: [task.id], listId: list.id });
      await harness.queryRows(
        `update task_organization set sort_key = $3 where owner_id = $1 and task_id = $2
          returning task_id`,
        [ownerId, task.id, seed.key]
      );
    }
    if (seed.completed) await tasks.setCompletion(ownerId, task.id, true, now);
  }
  // A first sync tracks every task, so each has a head revision to base a change on.
  await sync([]);
  return { listId: list.id, ids };
}

type Row = {
  id: string;
  title: string;
  listKey: number | null;
  sortKey: number;
  positionKey: string | null;
  version: number;
};

/** Every task of the owner, by title. */
async function rows(): Promise<Record<string, Row>> {
  const result = await harness.queryRows<Row>(
    `select t.id, t.title, o.sort_key as "listKey", t.sort_key as "sortKey",
            t.position_key as "positionKey", t.version
       from tasks t
       left join task_organization o on o.task_id = t.id and o.owner_id = t.owner_id
      where t.owner_id = $1`,
    [ownerId]
  );
  return Object.fromEntries(result.map((row) => [row.title, row]));
}

/** The List's tasks in their List order, by title. */
async function listOrder(listId: string): Promise<string[]> {
  const result = await harness.queryRows<{ title: string }>(
    `select t.title from tasks t
       join task_organization o on o.task_id = t.id and o.owner_id = t.owner_id
      where t.owner_id = $1 and o.list_id = $2
      order by o.sort_key, t.created_at, t.id`,
    [ownerId, listId]
  );
  return result.map(({ title }) => title);
}

type Order = {
  taskId: string;
  listId: string;
  beforeId: string | null;
  afterId: string | null;
  plannerSlots?: { taskId: string; positionKey: string }[];
};

async function move(order: Order) {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: randomUUID(),
    clientId,
    clientSequence: String(sequence),
    taskId: order.taskId,
    baseRevision: await taskHead(order.taskId),
    kind: "set-organization-order",
    listId: order.listId,
    beforeId: order.beforeId,
    afterId: order.afterId,
    organizationSortKey: 1,
    previousOrganizationSortKey: 2,
    previousBeforeId: null,
    previousAfterId: null,
    plannerSlots: order.plannerSlots ?? []
  };
}

function switchOn() {
  vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-organization-order");
}

describePostgres(
  "set-organization-order (ADR 0055, Track B step B5) with disposable PostgreSQL",
  () => {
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
      vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "");
      sequence = 0;
      await harness.reset();
      await harness.seedAuthUsers([ownerId]);
      await createProfileRepository(harness.database).ensure({
        userId: ownerId,
        timezone: "UTC",
        now
      });
    });

    it("holds the move, and later changes of the tasks its Planner slots name, without a receipt, until the kind is listed", async () => {
      const { listId, ids } = await listWith([
        { title: "A", key: 1024 },
        { title: "B", key: 2048 },
        { title: "C", key: 3072 },
        { title: "Outside", key: 4096, outside: true }
      ]);
      const queued = await move({
        taskId: ids.C!,
        listId,
        beforeId: ids.A!,
        afterId: null,
        plannerSlots: [{ taskId: ids.A!, positionKey: positionKeyFromLegacySortKey(2048) }]
      });
      sequence += 1;
      const slotted = {
        schemaVersion: 1,
        mutationId: randomUUID(),
        clientId,
        clientSequence: String(sequence),
        taskId: ids.A!,
        baseRevision: await taskHead(ids.A!),
        kind: "patch",
        values: { title: "A, renamed" },
        expected: { title: "A" }
      };
      sequence += 1;
      const unrelated = {
        ...slotted,
        mutationId: randomUUID(),
        clientSequence: String(sequence),
        taskId: ids.Outside!,
        baseRevision: await taskHead(ids.Outside!),
        values: { title: "Outside, renamed" },
        expected: { title: "Outside" }
      };

      const held = await sync([queued, slotted, unrelated]);
      expect(held.features).not.toContain("mutation:set-organization-order");
      expect(held.body.results).toEqual([
        { mutationId: queued.mutationId, status: "deferred", reason: "gate-closed" },
        { mutationId: slotted.mutationId, status: "deferred", reason: "gate-closed" },
        expect.objectContaining({ mutationId: unrelated.mutationId, status: "applied" })
      ]);
      expect(await listOrder(listId)).toEqual(["A", "B", "C"]);
      expect((await rows()).A!.title).toBe("A");
      expect(await receiptCount()).toBe(1);

      switchOn();
      const applied = await sync([queued, slotted]);
      expect(applied.features).toContain("mutation:set-organization-order");
      expect(applied.body.results.map(({ status }) => status)).toEqual(["applied", "applied"]);
      expect(await listOrder(listId)).toEqual(["C", "A, renamed", "B"]);
    });

    it("places the task at its anchors' midpoint, re-slots only its day's List tasks, and replays a resend", async () => {
      switchOn();
      const { listId, ids } = await listWith([
        { title: "A", key: 1024, sortKey: 100 },
        { title: "B", key: 2048, sortKey: 300 },
        { title: "C", key: 3072, sortKey: 200 },
        { title: "Later", key: 4096, plannedDate: otherDay, sortKey: 50 },
        { title: "Unplanned", key: 5120, plannedDate: null },
        { title: "Outside", key: 0, sortKey: 150, outside: true }
      ]);
      const before = await rows();
      const queued = await move({ taskId: ids.C!, listId, beforeId: ids.B!, afterId: ids.A! });

      const { body } = await sync([queued]);
      expect(body.results).toEqual([
        { mutationId: queued.mutationId, status: "applied", revision: await taskHead(ids.C!) }
      ]);
      const after = await rows();
      expect(await listOrder(listId)).toEqual(["A", "C", "B", "Later", "Unplanned"]);
      // The midpoint: only C's List key changes.
      expect(after.C!.listKey).toBe(1536);
      for (const title of ["A", "B", "Later", "Unplanned"]) {
        expect(after[title]!.listKey).toBe(before[title]!.listKey);
      }
      // The day's List tasks already hold their slots (100, 200, 300) in the new List order
      // A, C, B, so no Planner slot moves, and only the moved task gets a new version.
      expect([after.A!.sortKey, after.C!.sortKey, after.B!.sortKey]).toEqual([100, 200, 300]);
      expect(after.C!.positionKey).toBe(positionKeyFromLegacySortKey(200));
      expect(after.C!.version).toBe(before.C!.version + 1);
      expect(after.A!.version).toBe(before.A!.version);
      expect(after.B!.version).toBe(before.B!.version);
      // Another day, an unplanned task, and a task outside the List keep their slots.
      for (const title of ["Later", "Unplanned", "Outside"]) {
        expect(after[title]!.sortKey).toBe(before[title]!.sortKey);
        expect(after[title]!.version).toBe(before[title]!.version);
      }

      const receipts = await receiptCount();
      const resent = await sync([queued]);
      expect(resent.body.results).toEqual([
        { mutationId: queued.mutationId, status: "duplicate", revision: body.results[0]!.revision }
      ]);
      expect(await rows()).toEqual(after);
      expect(await receiptCount()).toBe(receipts);
    });

    it("re-slots the moved task's day into the List's new order", async () => {
      switchOn();
      const { listId, ids } = await listWith([
        { title: "A", key: 1024, sortKey: 100 },
        { title: "B", key: 2048, sortKey: 200 },
        { title: "C", key: 3072, sortKey: 300 }
      ]);
      const before = await rows();
      // C moves to the start: A, B, C on the day become C, A, B in slots 100, 200, 300.
      await sync([await move({ taskId: ids.C!, listId, beforeId: ids.A!, afterId: null })]);
      const after = await rows();
      expect(await listOrder(listId)).toEqual(["C", "A", "B"]);
      expect(after.C!.listKey).toBe(0);
      expect([after.C!.sortKey, after.A!.sortKey, after.B!.sortKey]).toEqual([100, 200, 300]);
      for (const title of ["A", "B", "C"]) {
        expect(after[title]!.positionKey).toBe(positionKeyFromLegacySortKey(after[title]!.sortKey));
        expect(after[title]!.version).toBe(before[title]!.version + 1);
      }
    });

    it("trades exact Planner positions, so deep midpoint keys keep tasks outside the List in place", async () => {
      switchOn();
      // The List's tasks are created first, so a tie on both keys would put an outside task after
      // them.
      const { listId, ids } = await listWith([
        { title: "A", key: 1024 },
        { title: "B", key: 2048 },
        { title: "C", key: 3072 },
        { title: "O1", key: 0, outside: true },
        { title: "O2", key: 0, outside: true },
        { title: "O3", key: 0, outside: true }
      ]);
      // Deep midpoints near sort key 20,000, where a double is 4 position units apart: none of
      // these position keys survives a round trip through its sort key.
      const position = (offset: bigint) =>
        (20_000n * 1_000_000_000_000n + offset).toString().padStart(40, "0");
      const seeded: Record<string, { sortKey: number; positionKey: string }> = {};
      for (const [title, offset] of [
        ["O1", 0n],
        ["A", 1n],
        ["O2", 2n],
        ["B", 3n],
        ["O3", 5n],
        ["C", 6n]
      ] as const) {
        const positionKey = position(offset);
        const sortKey = legacySortKeyFromPositionKey(positionKey);
        seeded[title] = { sortKey, positionKey };
        await harness.queryRows(
          `update tasks set sort_key = $3, position_key = $4 where owner_id = $1 and id = $2
          returning id`,
          [ownerId, ids[title]!, sortKey, positionKey]
        );
      }
      for (const title of ["A", "O2", "B", "O3", "C"]) {
        expect(positionKeyFromLegacySortKey(seeded[title]!.sortKey)).not.toBe(
          seeded[title]!.positionKey
        );
      }
      const before = await rows();
      for (const [title, keys] of Object.entries(seeded)) {
        expect(before[title]).toMatchObject(keys);
      }

      /** The day as the server orders it, and as a device orders it. */
      const dayOrders = async () => {
        const server = await harness.queryRows<{ title: string }>(
          `select title from tasks where owner_id = $1 and planned_date = $2
          order by sort_key, position_key, created_at, id`,
          [ownerId, day]
        );
        const device = await harness.queryRows<{ title: string }>(
          `select title from tasks where owner_id = $1 and planned_date = $2
          order by position_key, created_at, id`,
          [ownerId, day]
        );
        return [server.map(({ title }) => title), device.map(({ title }) => title)];
      };
      expect(await dayOrders()).toEqual([
        ["O1", "A", "O2", "B", "O3", "C"],
        ["O1", "A", "O2", "B", "O3", "C"]
      ]);

      // C moves to the start of the List: C, A, B take the positions A, B, C held.
      const { body } = await sync([
        await move({ taskId: ids.C!, listId, beforeId: ids.A!, afterId: null })
      ]);
      expect(body.results.map(({ status }) => status)).toEqual(["applied"]);
      expect(await listOrder(listId)).toEqual(["C", "A", "B"]);
      const after = await rows();
      expect(after.C).toMatchObject(seeded.A!);
      expect(after.A).toMatchObject(seeded.B!);
      expect(after.B).toMatchObject(seeded.C!);
      for (const title of ["O1", "O2", "O3"]) {
        expect(after[title]).toEqual(before[title]);
      }
      expect(await dayOrders()).toEqual([
        ["O1", "C", "O2", "A", "O3", "B"],
        ["O1", "C", "O2", "A", "O3", "B"]
      ]);
    });

    it("places an open task by its open-lane anchors when a completed task sits between them", async () => {
      switchOn();
      const { listId, ids } = await listWith([
        { title: "A", key: 1024, plannedDate: null },
        { title: "Done", key: 2048, plannedDate: null, completed: true },
        { title: "B", key: 3072, plannedDate: null },
        { title: "C", key: 4096, plannedDate: null }
      ]);
      const done = (await rows()).Done!;
      // The open lane shows A, B, C; C moves between A and B there.
      const { body } = await sync([
        await move({ taskId: ids.C!, listId, beforeId: ids.B!, afterId: ids.A! })
      ]);
      expect(body.results.map(({ status }) => status)).toEqual(["applied"]);
      const order = await listOrder(listId);
      expect(order.filter((title) => title !== "Done")).toEqual(["A", "C", "B"]);
      expect(order).toEqual(["A", "C", "Done", "B"]);
      expect((await rows()).Done).toEqual(done);
    });

    it("renumbers the List in one revision when no midpoint fits, under the owner lock", async () => {
      switchOn();
      const { listId, ids } = await listWith([
        { title: "A", key: 1024, plannedDate: null },
        { title: "B", key: 1024 + 5e-7, plannedDate: null },
        { title: "C", key: 2048, plannedDate: null },
        { title: "D", key: 3072, plannedDate: null }
      ]);
      const queued = await move({ taskId: ids.D!, listId, beforeId: ids.B!, afterId: ids.A! });
      const { body } = await sync([queued]);
      expect(body.results.map(({ status }) => status)).toEqual(["applied"]);
      expect(await listOrder(listId)).toEqual(["A", "D", "B", "C"]);
      const after = await rows();
      expect(["A", "D", "B", "C"].map((title) => after[title]!.listKey)).toEqual([
        1024, 2048, 3072, 4096
      ]);
      // Every renumbered task changed in the same revision.
      const heads = await Promise.all(["A", "B", "C", "D"].map((title) => taskHead(ids[title]!)));
      expect(new Set(heads)).toEqual(new Set([body.results[0]!.revision]));

      // Two moves at once: the owner lock serializes them, so neither is lost and no key repeats.
      const lists = createTaskListRepository(harness.database);
      await harness.queryRows(
        `update task_organization set sort_key = 1024 where owner_id = $1 and list_id = $2
        returning task_id`,
        [ownerId, listId]
      );
      await Promise.all([
        lists.moveTaskInList(ownerId, { taskId: ids.C!, listId, beforeId: null, afterId: ids.D! }),
        lists.moveTaskInList(ownerId, { taskId: ids.A!, listId, beforeId: null, afterId: ids.B! })
      ]);
      const final = await rows();
      const keys = ["A", "B", "C", "D"].map((title) => final[title]!.listKey);
      expect(new Set(keys).size).toBe(4);
      const order = await listOrder(listId);
      expect(order.indexOf("C")).toBe(order.indexOf("D") + 1);
      expect(order.indexOf("A")).toBe(order.indexOf("B") + 1);
    });

    it("settles a move of a task that left the List as `changed-field` on `listId`", async () => {
      switchOn();
      const { listId, ids } = await listWith([
        { title: "A", key: 1024 },
        { title: "B", key: 2048 }
      ]);
      const queued = await move({ taskId: ids.B!, listId, beforeId: ids.A!, afterId: null });
      await createTaskListRepository(harness.database).assignTasks(ownerId, {
        taskIds: [ids.B!],
        listId: null
      });
      const before = await rows();
      const { body } = await sync([queued]);
      expect(body.results).toEqual([
        expect.objectContaining({
          mutationId: queued.mutationId,
          status: "conflict",
          reason: "changed-field",
          fields: ["listId"]
        })
      ]);
      expect((await rows()).B).toEqual(before.B);
    });

    it("settles a move in an archived List as a `deleted` conflict on `listId`", async () => {
      switchOn();
      const { listId, ids } = await listWith([
        { title: "A", key: 1024 },
        { title: "B", key: 2048 }
      ]);
      const queued = await move({ taskId: ids.B!, listId, beforeId: ids.A!, afterId: null });
      await createTaskListRepository(harness.database).archive(ownerId, listId);
      const { body } = await sync([queued]);
      expect(body.results).toEqual([
        expect.objectContaining({
          mutationId: queued.mutationId,
          status: "conflict",
          reason: "deleted",
          fields: ["listId"]
        })
      ]);
    });
  }
);
