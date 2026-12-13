import { createHmac, randomUUID } from "node:crypto";

import { createProfileRepository, createTaskRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Track B step B4 (ADR 0055, "Task restore") against a disposable PostgreSQL: `restore` through
 * `/api/sync` calls `tasks.restore` at the task's current version. It runs only while the
 * deployment lists the `trashed-task` entity kind and the `restore` mutation kind; until then the
 * server leaves it unsettled, with no receipt.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-trash-restore-auth-secret-at-least-32";
const rateLimitSecret = "sync-trash-restore-rate-limit-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000e1";
const otherOwnerId = "10000000-0000-4000-8000-0000000000e2";
const sessionId = "session-sync-trash-restore";
const clientId = "30000000-0000-4000-8000-0000000000e1";
const now = new Date("2026-12-13T10:00:00.000Z");
const instant = now.toISOString();
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type SyncResult = {
  mutationId: string;
  status: string;
  reason?: string;
  fields?: string[];
  revision?: string | null;
  serverTask?: unknown;
};
type SyncBody = { results: SyncResult[]; cursor: string };

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-trash-restore@example.test",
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
    "x-uredan-sync-entities": "trashed-task",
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

/** The task's latest change, as the device's stored Trash row holds it. */
async function taskHead(taskId: string, owner = ownerId): Promise<string> {
  const [row] = await harness.queryRows<{ revision: string | null }>(
    `select max(revision)::text as revision from task_changes
      where owner_id = $1 and task_id = $2`,
    [owner, taskId]
  );
  return row?.revision ?? "0";
}

/** The task's changes and its Trash entity changes, oldest first. */
async function history(taskId: string) {
  const tasks = await harness.queryRows<{ revision: string; changeKind: string }>(
    `select revision::text as revision, change_kind as "changeKind"
       from task_changes where owner_id = $1 and task_id = $2 order by revision`,
    [ownerId, taskId]
  );
  const trash = await harness.queryRows<{ revision: string; changeKind: string }>(
    `select revision::text as revision, change_kind as "changeKind"
       from owner_entity_changes
      where owner_id = $1 and entity_kind = 'trashed-task' and entity_id = $2
      order by revision`,
    [ownerId, taskId]
  );
  return { tasks, trash };
}

async function receiptCount(): Promise<number> {
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from sync_mutation_receipts where owner_id = $1`,
    [ownerId]
  );
  return row?.count ?? 0;
}

/** Where the task is: active, in Trash, or gone. */
async function where(taskId: string, owner = ownerId) {
  const tasks = createTaskRepository(harness.database);
  if (await tasks.getById(owner, taskId)) return "active";
  if (await tasks.getByIdIncludingTrash(owner, taskId)) return "trash";
  return "gone";
}

/** The device's last synced Trash snapshot of a task; the server ignores it. */
function trashedSnapshot(taskId: string, title: string) {
  return {
    id: taskId,
    title,
    notes: null,
    plannedMinutes: null,
    priority: "none",
    plannedDate: "2026-12-13",
    backlogWeekStart: null,
    positionKey: `${"0".repeat(36)}1024`,
    completedAt: null,
    rolloverCount: 0,
    version: 2,
    listId: null,
    organizationSortKey: null,
    dueDate: null,
    dueTime: null,
    checklistProgress: null,
    checklistPlannedMinutes: null,
    labels: [],
    workSessions: [],
    recurrenceStatus: null,
    reminder: null,
    revision: "1",
    createdAt: instant,
    updatedAt: instant
  };
}

function restore(taskId: string, baseRevision: string, title = "Retired plan") {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: randomUUID(),
    clientId,
    clientSequence: String(sequence),
    taskId,
    baseRevision,
    kind: "restore",
    task: trashedSnapshot(taskId, title)
  };
}

async function trashedTask(title = "Retired plan", owner = ownerId) {
  const tasks = createTaskRepository(harness.database);
  const task = await tasks.create(owner, {
    title,
    plannedDate: "2026-12-13",
    backlogWeekStart: null,
    sortKey: 1024
  });
  await tasks.trash(owner, task.id);
  return task.id;
}

function switchOn() {
  vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "trashed-task");
  vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "restore");
}

describePostgres("restore (ADR 0055, Track B step B4) with disposable PostgreSQL", () => {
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
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({ userId, timezone: "UTC", now });
    }
  });

  it("holds restore, without a receipt, until a deployment lists it and trashed-task", async () => {
    const taskId = await trashedTask();
    const queued = restore(taskId, await taskHead(taskId));
    for (const [entityKinds, mutationKinds] of [
      ["", ""],
      ["trashed-task", ""],
      ["", "restore"],
      ["list", "restore"]
    ]) {
      vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", entityKinds!);
      vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", mutationKinds!);
      const { body, features } = await sync([queued]);
      expect(body.results).toEqual([
        { mutationId: queued.mutationId, status: "deferred", reason: "gate-closed" }
      ]);
      expect(features).not.toContain("mutation:restore");
    }
    expect(await where(taskId)).toBe("trash");
    expect(await receiptCount()).toBe(0);

    switchOn();
    const { body, features } = await sync([queued]);
    expect(features).toContain("entity:trashed-task");
    expect(features).toContain("mutation:restore");
    expect(body.results).toEqual([
      { mutationId: queued.mutationId, status: "applied", revision: await taskHead(taskId) }
    ]);
    expect(await where(taskId)).toBe("active");
  });

  it("restores at the server's version in one revision, and a resend replays its receipt", async () => {
    switchOn();
    const taskId = await trashedTask();
    const trashedAt = await taskHead(taskId);
    const queued = restore(taskId, trashedAt);
    const first = await sync([queued]);
    const restoredAt = await taskHead(taskId);
    expect(BigInt(restoredAt)).toBeGreaterThan(BigInt(trashedAt));
    expect(first.body.results).toEqual([
      { mutationId: queued.mutationId, status: "applied", revision: restoredAt }
    ]);
    expect(await where(taskId)).toBe("active");
    // The task's upsert and its Trash row's delete share the restore's revision.
    const { tasks, trash } = await history(taskId);
    expect(tasks.at(-1)).toEqual({ revision: restoredAt, changeKind: "upsert" });
    expect(trash.at(-1)).toEqual({ revision: restoredAt, changeKind: "delete" });

    const resent = await sync([queued]);
    expect(resent.body.results).toEqual([
      { mutationId: queued.mutationId, status: "duplicate", revision: restoredAt }
    ]);
    expect(await taskHead(taskId)).toBe(restoredAt);
    expect(await receiptCount()).toBe(1);
  });

  it("restores from an older Trash change, and applies a restore of an active task as a no-op", async () => {
    switchOn();
    const tasks = createTaskRepository(harness.database);
    const taskId = await trashedTask();
    const firstTrash = await taskHead(taskId);
    // Another device restored it and moved it to Trash again; this device holds the first move.
    await tasks.restore(ownerId, taskId);
    await tasks.trash(ownerId, taskId);
    const stale = restore(taskId, firstTrash);
    expect((await sync([stale])).body.results).toMatchObject([{ status: "applied" }]);
    expect(await where(taskId)).toBe("active");

    // Restored on another device first: this device's restore changes nothing.
    await tasks.trash(ownerId, taskId);
    const queued = restore(taskId, await taskHead(taskId));
    await tasks.restore(ownerId, taskId);
    const head = await taskHead(taskId);
    expect((await sync([queued])).body.results).toEqual([
      { mutationId: queued.mutationId, status: "applied", revision: head }
    ]);
    expect(await taskHead(taskId)).toBe(head);
  });

  it("answers a task deleted forever with deleted, and one never here or another owner's with not-found", async () => {
    switchOn();
    const tasks = createTaskRepository(harness.database);
    const deletedId = await trashedTask("Deleted forever");
    const queued = restore(deletedId, await taskHead(deletedId), "Deleted forever");
    await tasks.permanentlyDelete(ownerId, deletedId);
    const theirsId = await trashedTask("Their plan", otherOwnerId);
    const missing = restore(randomUUID(), "1");
    const theirs = restore(theirsId, await taskHead(theirsId, otherOwnerId), "Their plan");

    expect((await sync([queued, missing, theirs])).body.results).toEqual([
      {
        mutationId: queued.mutationId,
        status: "conflict",
        reason: "deleted",
        fields: [],
        serverTask: null
      },
      { mutationId: missing.mutationId, status: "rejected", reason: "not-found" },
      { mutationId: theirs.mutationId, status: "rejected", reason: "not-found" }
    ]);
    expect(await where(deletedId)).toBe("gone");
    expect(await where(theirsId, otherOwnerId)).toBe("trash");
  });

  it("refuses a base above the Trash change, from a restored history", async () => {
    switchOn();
    const taskId = await trashedTask();
    const queued = restore(taskId, String(BigInt(await taskHead(taskId)) + 1n));
    expect((await sync([queued])).body.results).toEqual([
      { mutationId: queued.mutationId, status: "rejected", reason: "invalid" }
    ]);
    expect(await where(taskId)).toBe("trash");
  });
});
