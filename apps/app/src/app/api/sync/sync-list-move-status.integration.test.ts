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
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * What a task's status becomes when `assign-list` moves it through `/api/sync`, against a
 * disposable PostgreSQL. The server keeps one selection per task and effective catalog, so the
 * status after a move depends on the target's workflow and on any selection the task kept there.
 * The replica cannot know that before sync, which is why a queued move clears the row's status
 * until the server's row arrives (`task-materialization.ts`, `assign-list`).
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-list-move-status-auth-secret-at-least-32";
const rateLimitSecret = "sync-list-move-status-rate-limit-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000c5";
const sessionId = "session-sync-list-move-status";
const clientId = "30000000-0000-4000-8000-0000000000c5";
const now = new Date("2026-12-12T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type SyncTaskBody = {
  id: string;
  revision: string;
  listId: string | null;
  status?: { id: string; name: string } | null;
};
type SyncBody = {
  results: Array<{ mutationId: string; status: string }>;
  changes: Array<{ kind: "upsert"; task: SyncTaskBody } | { kind: "delete"; taskId: string }>;
};

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-list-move-status@example.test",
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
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
}

async function sync(mutations: unknown[] = []): Promise<SyncBody> {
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

/** The task as the server projects it now, from a fresh snapshot. */
async function pulledTask(taskId: string): Promise<SyncTaskBody> {
  const change = (await sync()).changes.find(
    (candidate) => candidate.kind === "upsert" && candidate.task.id === taskId
  );
  if (!change || change.kind !== "upsert") throw new Error("The task is missing from the pull.");
  return change.task;
}

/** Moves the task to `listId` (null for Braindump) and returns its row as the server shows it. */
async function move(taskId: string, listId: string | null): Promise<SyncTaskBody> {
  const before = await pulledTask(taskId);
  const target =
    listId === null
      ? null
      : await createTaskListRepository(harness.database).getById(ownerId, listId);
  sequence += 1;
  const mutationId = randomUUID();
  const body = await sync([
    {
      schemaVersion: 1,
      mutationId,
      clientId,
      clientSequence: String(sequence),
      taskId,
      baseRevision: before.revision,
      kind: "assign-list",
      listId,
      previousListId: before.listId,
      ...(target ? { expectedListVersion: target.version } : {})
    }
  ]);
  expect(body.results).toEqual([expect.objectContaining({ mutationId, status: "applied" })]);
  return pulledTask(taskId);
}

describePostgres("a List move and the status the server shows", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "");
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "");
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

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

  it("keeps the status across inheriting Lists and depends on the target's own workflow", async () => {
    const lists = createTaskListRepository(harness.database);
    const statuses = createTaskStatusRepository(harness.database);
    // The global workflow, on and assigning nothing by default.
    const global = await statuses.listCatalog(ownerId, null);
    await statuses.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: false },
      global.version
    );
    // Errands inherits the global workflow, with Statuses on.
    const errands = await lists.create(ownerId, { id: randomUUID(), name: "Errands" });
    const errandsCatalog = await statuses.listCatalog(ownerId, errands.id);
    await statuses.setListSettings(
      ownerId,
      errands.id,
      { enabled: true, assignByDefault: false },
      errandsCatalog.version
    );
    // Launch has its own workflow, which assigns nothing by default.
    const launch = await lists.create(ownerId, { id: randomUUID(), name: "Launch" });
    const launchInherited = await statuses.listCatalog(ownerId, launch.id);
    const launchEnabled = await statuses.setListSettings(
      ownerId,
      launch.id,
      { enabled: true, assignByDefault: false },
      launchInherited.version
    );
    await statuses.setListMode(ownerId, launch.id, false, launchEnabled.version);

    // A Braindump task showing the global Doing.
    const task = await createTaskRepository(harness.database).create(ownerId, {
      title: "Return the parcel",
      plannedDate: null,
      backlogWeekStart: null,
      sortKey: 1024
    });
    const doing = global.statuses.find(({ name }) => name === "Doing")!;
    await statuses.assign(ownerId, task.id, doing.id, task.version);
    expect((await pulledTask(task.id)).status?.id).toBe(doing.id);

    // Braindump to an inheriting List: the same catalog, so the same status.
    expect(await move(task.id, errands.id)).toMatchObject({
      listId: errands.id,
      status: { id: doing.id }
    });
    // To a List with its own workflow: no selection there and no default, so no status.
    const inLaunch = await move(task.id, launch.id);
    expect(inLaunch.listId).toBe(launch.id);
    expect(inLaunch.status ?? null).toBeNull();
    // Back to the inheriting List: the global selection was kept, so Doing again.
    expect(await move(task.id, errands.id)).toMatchObject({
      listId: errands.id,
      status: { id: doing.id }
    });
    // And back to Braindump, still the same catalog.
    expect(await move(task.id, null)).toMatchObject({ listId: null, status: { id: doing.id } });
  });
});
