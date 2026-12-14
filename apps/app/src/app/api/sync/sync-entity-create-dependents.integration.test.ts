import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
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
 * ADR 0055, "Ordering and dependencies", against a disposable PostgreSQL: a List, label, or
 * saved-view create that the server answers with a conflict or a rejection created nothing, so
 * the later mutations of the same request that write or reference its entity wait, unsettled and
 * without a receipt, as they would behind an unsettled create. The client stores the create's
 * conflict and holds them behind it from then on. A create that settled (`applied`, or a
 * `duplicate` replay) lets them through, and a task `create` is not an entity create.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-entity-create-dependents-auth-32";
const rateLimitSecret = "sync-entity-create-dependents-rate-32";
const ownerId = "10000000-0000-4000-8000-0000000000f1";
const sessionId = "session-sync-entity-create-dependents";
const clientId = "30000000-0000-4000-8000-0000000000f1";
const now = new Date("2026-12-14T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const ENTITY_KINDS = "list,label,saved-view";
const MUTATION_KINDS = ["list", "label", "saved-view"]
  .flatMap((family) => ["create", "update", "move", "set-archived"].map((k) => `${family}-${k}`))
  .join(",");

type SyncResult = { mutationId: string; status: string; reason?: string; revision?: unknown };
type SyncBody = {
  results: SyncResult[];
  changes: { kind: string; task?: { id: string; revision: string; listId: string | null } }[];
};
type Mutation = Record<string, unknown> & { mutationId: string };

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-entity-create-dependents@example.test",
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
    "x-uredan-sync-entities": ENTITY_KINDS,
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
}

async function sync(mutations: Mutation[]): Promise<SyncBody> {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: null,
        continuation: null,
        mutations
      })
    })
  );
  expect(response.status).toBe(200);
  return (await response.json()) as SyncBody;
}

function mutation(fields: Record<string, unknown>): Mutation {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: randomUUID(),
    clientId,
    clientSequence: String(sequence),
    ...fields
  };
}

function createTask(taskId: string, title = "Plan the week") {
  return mutation({
    taskId,
    baseRevision: null,
    kind: "create",
    task: {
      id: taskId,
      title,
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: "2026-12-14",
      backlogWeekStart: null,
      dueDate: null,
      dueTime: null,
      positionKey: positionKeyFromLegacySortKey(1024)
    }
  });
}

function retitle(taskId: string, revision: string, from: string, to: string) {
  return mutation({
    taskId,
    baseRevision: revision,
    kind: "patch",
    values: { title: to },
    expected: { title: from }
  });
}

function setLabels(taskId: string, revision: string, labels: { id: string; name: string }[]) {
  return mutation({
    taskId,
    baseRevision: revision,
    kind: "set-labels",
    labels,
    previousLabelIds: []
  });
}

function assignList(taskId: string, revision: string, listId: string, version: number) {
  return mutation({
    taskId,
    baseRevision: revision,
    kind: "assign-list",
    listId,
    previousListId: null,
    expectedListVersion: version
  });
}

function createLabel(entityId: string, name: string, listId: string | null = null) {
  return mutation({
    entityKind: "label",
    entityId,
    baseRevision: null,
    kind: "label-create",
    label: { listId, name, icon: null, colorToken: "stone" }
  });
}

function createList(entityId: string, list: Record<string, unknown> = {}) {
  return mutation({
    entityKind: "list",
    entityId,
    baseRevision: null,
    kind: "list-create",
    list: { name: "Errands", icon: null, colorToken: null, parentListId: null, sortKey: 0, ...list }
  });
}

function createView(entityId: string, name: string, filters: Record<string, unknown>[]) {
  return mutation({
    entityKind: "saved-view",
    entityId,
    baseRevision: null,
    kind: "saved-view-create",
    view: { name, definition: { base: "all", filters, sort: "due_asc" }, sortKey: 4096 }
  });
}

/** The task as the server now has it. */
async function storedTask(taskId: string) {
  const [row] = await harness.queryRows<{ title: string; listId: string | null }>(
    `select t.title, o.list_id::text as "listId"
       from tasks t left join task_organization o on o.task_id = t.id
      where t.owner_id = $1 and t.id = $2`,
    [ownerId, taskId]
  );
  return row ?? null;
}

async function storedLabelIds(taskId: string): Promise<string[]> {
  const rows = await harness.queryRows<{ id: string }>(
    `select label_id::text as id from task_label_assignments
      where owner_id = $1 and task_id = $2 order by label_id`,
    [ownerId, taskId]
  );
  return rows.map(({ id }) => id);
}

async function storedViewCount(): Promise<number> {
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from task_saved_views where owner_id = $1`,
    [ownerId]
  );
  return row?.count ?? 0;
}

async function receiptIds(): Promise<string[]> {
  const rows = await harness.queryRows<{ id: string }>(
    `select mutation_id::text as id from sync_mutation_receipts where owner_id = $1`,
    [ownerId]
  );
  return rows.map(({ id }) => id).sort();
}

/** A task created through a sync, and the revision a client would hold for it. */
async function syncedTask(title = "Plan the week") {
  const taskId = randomUUID();
  const body = await sync([createTask(taskId, title)]);
  expect(body.results).toEqual([expect.objectContaining({ status: "applied" })]);
  const change = body.changes.find(({ task }) => task?.id === taskId);
  return { taskId, revision: change!.task!.revision, title };
}

function settled(body: SyncBody) {
  return body.results.map(({ mutationId, status, reason }) => ({
    mutationId,
    status,
    ...(reason === undefined ? {} : { reason })
  }));
}

describePostgres(
  "mutations behind an entity create that conflicted or was rejected (ADR 0055) with disposable PostgreSQL",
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
      vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", ENTITY_KINDS);
      vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", MUTATION_KINDS);
      await harness.reset();
      await harness.seedAuthUsers([ownerId]);
      await createProfileRepository(harness.database).ensure({
        userId: ownerId,
        timezone: "UTC",
        now
      });
    });

    it("holds a task's labels, its later edit, and a saved view behind a label create whose name is taken", async () => {
      const existing = await createTaskLabelRepository(harness.database).create(ownerId, {
        id: randomUUID(),
        name: "Calls",
        expectedCount: 0
      });
      const labelled = await syncedTask("Call the plumber");
      const other = await syncedTask("Call the bank");
      const before = await receiptIds();

      const labelId = randomUUID();
      const create = createLabel(labelId, "calls");
      const label = setLabels(labelled.taskId, labelled.revision, [{ id: labelId, name: "calls" }]);
      // A later change of a held task waits too, so it never overtakes the held one.
      const laterEdit = retitle(labelled.taskId, labelled.revision, labelled.title, "Plumber");
      const view = createView(randomUUID(), "Calls to make", [
        { field: "label", operator: "has_any", ids: [labelId] }
      ]);
      // A change that names neither the label nor a held task settles as usual.
      const unrelated = setLabels(other.taskId, other.revision, [
        { id: existing.id, name: "Calls" }
      ]);
      const body = await sync([create, label, laterEdit, view, unrelated]);

      expect(settled(body)).toEqual([
        { mutationId: create.mutationId, status: "conflict", reason: "already-exists" },
        { mutationId: unrelated.mutationId, status: "applied" }
      ]);
      // The held ones wrote nothing and left no receipt, so a later upload is a first attempt.
      expect(await receiptIds()).toEqual(
        [...before, create.mutationId, unrelated.mutationId].sort()
      );
      expect(await storedLabelIds(labelled.taskId)).toEqual([]);
      expect(await storedTask(labelled.taskId)).toMatchObject({ title: "Call the plumber" });
      expect(await storedViewCount()).toBe(0);
      expect(await storedLabelIds(other.taskId)).toEqual([existing.id]);

      // A resend of the same batch (its first response lost) replays the create's conflict from
      // its receipt, and holds the same mutations again, still without a receipt.
      const replay = await sync([create, label, laterEdit, view]);
      expect(settled(replay)).toEqual([
        { mutationId: create.mutationId, status: "conflict", reason: "already-exists" }
      ]);
      expect(await receiptIds()).toEqual(
        [...before, create.mutationId, unrelated.mutationId].sort()
      );
      expect(await storedLabelIds(labelled.taskId)).toEqual([]);
    });

    it("holds a task's move into a List whose create conflicted on a taken ID", async () => {
      const lists = createTaskListRepository(harness.database);
      // The ID is already one of the owner's Lists, so without the hold the move would file the
      // task into that other List.
      const taken = await lists.create(ownerId, { id: randomUUID(), name: "Someone else's" });
      const moved = await syncedTask("File the receipts");

      const create = createList(taken.id, { name: "Receipts" });
      const move = assignList(moved.taskId, moved.revision, taken.id, taken.version);
      const body = await sync([create, move]);

      expect(settled(body)).toEqual([
        { mutationId: create.mutationId, status: "conflict", reason: "already-exists" }
      ]);
      expect(await storedTask(moved.taskId)).toMatchObject({ listId: null });
      expect(await receiptIds()).not.toContain(move.mutationId);
    });

    it("holds a move, a List-scoped label, and a saved view behind a rejected List create", async () => {
      const moved = await syncedTask("Pack for the trip");
      const listId = randomUUID();
      // A parent that does not exist rejects the create as invalid.
      const create = createList(listId, { name: "Trip", parentListId: randomUUID() });
      const move = assignList(moved.taskId, moved.revision, listId, 1);
      const scopedLabel = createLabel(randomUUID(), "Packing", listId);
      const view = createView(randomUUID(), "Trip tasks", [
        { field: "list", operator: "is_any_of", ids: [listId] }
      ]);
      const body = await sync([create, move, scopedLabel, view]);

      expect(settled(body)).toEqual([
        { mutationId: create.mutationId, status: "rejected", reason: "invalid" }
      ]);
      expect(await storedTask(moved.taskId)).toMatchObject({ listId: null });
      expect(await storedViewCount()).toBe(0);
      const receipts = await receiptIds();
      for (const held of [move, scopedLabel, view]) expect(receipts).not.toContain(held.mutationId);
    });

    it("lets dependents through a create replayed as `duplicate`", async () => {
      const labelled = await syncedTask("Call the plumber");
      const labelId = randomUUID();
      const create = createLabel(labelId, "Calls");
      expect(settled(await sync([create]))).toEqual([
        { mutationId: create.mutationId, status: "applied" }
      ]);

      // The first response was lost: the client sends the create again with its dependents.
      const label = setLabels(labelled.taskId, labelled.revision, [{ id: labelId, name: "Calls" }]);
      const body = await sync([create, label]);
      expect(settled(body)).toEqual([
        { mutationId: create.mutationId, status: "duplicate" },
        { mutationId: label.mutationId, status: "applied" }
      ]);
      expect(await storedLabelIds(labelled.taskId)).toEqual([labelId]);
    });

    it("lets dependents through an applied create in the same request", async () => {
      const labelled = await syncedTask("Call the plumber");
      const labelId = randomUUID();
      const create = createLabel(labelId, "Calls");
      const label = setLabels(labelled.taskId, labelled.revision, [{ id: labelId, name: "Calls" }]);
      const view = createView(randomUUID(), "Calls to make", [
        { field: "label", operator: "has_any", ids: [labelId] }
      ]);
      const body = await sync([create, label, view]);
      expect(settled(body)).toEqual([
        { mutationId: create.mutationId, status: "applied" },
        { mutationId: label.mutationId, status: "applied" },
        { mutationId: view.mutationId, status: "applied" }
      ]);
      expect(await storedLabelIds(labelled.taskId)).toEqual([labelId]);
      expect(await storedViewCount()).toBe(1);
    });

    it("leaves a task create's conflict as before: later changes of that task still settle", async () => {
      const seen = await syncedTask("Water the plants");
      // The same task ID created again, from another device's queue.
      const create = createTask(seen.taskId, "Water the garden");
      const edit = retitle(seen.taskId, seen.revision, seen.title, "Water the ferns");
      const body = await sync([create, edit]);

      expect(body.results.map(({ mutationId }) => mutationId)).toEqual([
        create.mutationId,
        edit.mutationId
      ]);
      expect(body.results[0]).toMatchObject({ status: "conflict" });
      expect(body.results[1]).toMatchObject({ status: "applied" });
      expect(await storedTask(seen.taskId)).toMatchObject({ title: "Water the ferns" });
    });
  }
);
