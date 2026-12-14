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
import {
  renamedCreate,
  repointedLabelReferences
} from "@/lib/planner-sync-protocol/entity-name-collision";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Use existing and Rename (ADR 0055, Track B step B3b) against a disposable PostgreSQL. After a
 * label create is refused for its taken name, the server holds the request's changes that name
 * the label, without a receipt (#910). The device then either points those changes at the
 * existing label in place (same mutation IDs) or queues the create again under a new name as a
 * new mutation ahead of them. This checks what the server does with each: the rewritten changes
 * apply, and the refused create's receipt answers only for itself.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-entity-create-taken-name-auth-32";
const rateLimitSecret = "sync-entity-create-taken-name-rate-32";
const ownerId = "10000000-0000-4000-8000-0000000000f2";
const sessionId = "session-sync-entity-create-taken-name";
const clientId = "30000000-0000-4000-8000-0000000000f2";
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
      email: "sync-entity-create-taken-name@example.test",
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

function createLabel(entityId: string, name: string, listId: string | null = null) {
  return mutation({
    entityKind: "label",
    entityId,
    baseRevision: null,
    kind: "label-create",
    label: { listId, name, icon: null, colorToken: "stone" }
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

async function storedLabel(labelId: string) {
  const [row] = await harness.queryRows<{ name: string }>(
    `select name from task_labels where owner_id = $1 and id = $2`,
    [ownerId, labelId]
  );
  return row ?? null;
}

async function storedViewLabelFilter(viewId: string): Promise<unknown> {
  const [row] = await harness.queryRows<{ filters: unknown }>(
    `select definition->'filters' as filters from task_saved_views where owner_id = $1 and id = $2`,
    [ownerId, viewId]
  );
  return row?.filters ?? null;
}

describePostgres(
  "Use existing and Rename for a label create refused for its name (ADR 0055, B3b) with disposable PostgreSQL",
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

    /** A label create refused for the name "Calls", with the changes it holds. */
    async function refusedCreate() {
      const existing = await createTaskLabelRepository(harness.database).create(ownerId, {
        id: randomUUID(),
        name: "Calls",
        expectedCount: 0
      });
      const labelled = await syncedTask("Call the plumber");
      const labelId = randomUUID();
      const create = createLabel(labelId, "calls");
      const label = setLabels(labelled.taskId, labelled.revision, [{ id: labelId, name: "calls" }]);
      const laterEdit = retitle(labelled.taskId, labelled.revision, labelled.title, "Plumber");
      const viewId = randomUUID();
      const view = createView(viewId, "Calls to make", [
        { field: "label", operator: "has_any", ids: [labelId] }
      ]);
      const before = await receiptIds();
      const body = await sync([create, label, laterEdit, view]);
      expect(settled(body)).toEqual([
        { mutationId: create.mutationId, status: "conflict", reason: "already-exists" }
      ]);
      expect(await receiptIds()).toEqual([...before, create.mutationId].sort());
      return { existing, labelled, labelId, create, label, laterEdit, view, viewId };
    }

    it("Use existing: the waiting changes, pointed at the existing label in place, apply with it", async () => {
      const { existing, labelled, labelId, label, laterEdit, view, viewId } = await refusedCreate();
      const target = { id: existing.id, name: existing.name };
      const repointed = [label, laterEdit, view].map(
        (change) => repointedLabelReferences(change, labelId, target) ?? change
      );
      // Same mutations: identity and client sequence unchanged, only the label they name.
      expect(
        repointed.map(({ mutationId, clientSequence }) => [mutationId, clientSequence])
      ).toEqual(
        [label, laterEdit, view].map(({ mutationId, clientSequence }) => [
          mutationId,
          clientSequence
        ])
      );

      const body = await sync(repointed);
      expect(settled(body)).toEqual(
        repointed.map(({ mutationId }) => ({ mutationId, status: "applied" }))
      );
      expect(await storedLabelIds(labelled.taskId)).toEqual([existing.id]);
      expect(await storedTask(labelled.taskId)).toMatchObject({ title: "Plumber" });
      expect(await storedViewLabelFilter(viewId)).toEqual([
        { field: "label", operator: "has_any", ids: [existing.id] }
      ]);
      expect(await storedLabel(labelId)).toBeNull();
      // A resend replays each receipt instead of applying again.
      expect(settled(await sync(repointed)).map(({ status }) => status)).toEqual([
        "duplicate",
        "duplicate",
        "duplicate"
      ]);
    });

    it("Rename: the create applies under the new name as a new mutation, and the refused one's receipt answers only for itself", async () => {
      const { labelled, labelId, create, label, laterEdit } = await refusedCreate();
      // A new mutation ID and the next client sequence, as the device queues it.
      const {
        mutationId: _refused,
        clientSequence: _sequence,
        ...fields
      } = renamedCreate(create, "Clients");
      const again = mutation(fields);
      expect(again.mutationId).not.toBe(create.mutationId);
      expect(BigInt(again.clientSequence as string)).toBeGreaterThan(
        BigInt(laterEdit.clientSequence as string)
      );

      const body = await sync([again, label, laterEdit]);
      expect(settled(body)).toEqual(
        [again, label, laterEdit].map(({ mutationId }) => ({ mutationId, status: "applied" }))
      );
      expect(await storedLabel(labelId)).toEqual({ name: "Clients" });
      expect(await storedLabelIds(labelled.taskId)).toEqual([labelId]);
      expect(await storedTask(labelled.taskId)).toMatchObject({ title: "Plumber" });

      // The refused mutation still answers with its own conflict, and changes nothing.
      expect(settled(await sync([create]))).toEqual([
        { mutationId: create.mutationId, status: "conflict", reason: "already-exists" }
      ]);
      expect(settled(await sync([again]))).toEqual([
        { mutationId: again.mutationId, status: "duplicate" }
      ]);
      expect(await storedLabel(labelId)).toEqual({ name: "Clients" });
    });
  }
);
