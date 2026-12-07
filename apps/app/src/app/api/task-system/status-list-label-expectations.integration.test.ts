import { createHmac, randomUUID } from "node:crypto";

import {
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskStatusRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { PUT as assignListLabels } from "./tasks/[taskId]/list-labels/route";
import { PUT as assignStatus } from "./tasks/[taskId]/status/route";

/**
 * `statuses.assign_v4` (ADR 0032) and `list_labels.assign_v2` (ADR 0026),
 * from the 2026-11-08 amendments, through their browser routes against a
 * disposable PostgreSQL. The sync adapter calls the same capabilities.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "status-list-label-expectations-auth-secret-32";
const rateLimitSecret = "status-list-label-expectations-rate-limit-32";
const ownerId = "10000000-0000-4000-8000-0000000000c3";
const now = new Date("2026-12-07T10:00:00.000Z");

let harness: PostgresTestHarness;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "status-list-label-expectations@example.test",
      name: null,
      sessionId: "session-status-list-label-expectations",
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
}

async function put(
  route: typeof assignStatus,
  path: "status" | "list-labels",
  taskId: string,
  body: Record<string, unknown>
) {
  const response = await route(
    new Request(`${applicationOrigin}/api/task-system/tasks/${taskId}/${path}`, {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ idempotencyKey: randomUUID(), ...body })
    }),
    { params: Promise.resolve({ taskId }) }
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function taskVersion(taskId: string): Promise<number> {
  const task = await createTaskRepository(harness.database).getById(ownerId, taskId);
  if (!task) throw new Error("The task is missing.");
  return task.version;
}

/** A task in a List whose Status scope is enabled with its own workflow. */
async function listWithStatus() {
  const lists = createTaskListRepository(harness.database);
  const statuses = createTaskStatusRepository(harness.database);
  const list = await lists.create(ownerId, { id: randomUUID(), name: "Launch" });
  const task = await createTaskRepository(harness.database).create(ownerId, {
    title: "Draft the announcement",
    plannedDate: "2026-12-07",
    backlogWeekStart: null,
    sortKey: 1024
  });
  await lists.assignTasks(ownerId, { taskIds: [task.id], listId: list.id });
  const inherited = await statuses.listCatalog(ownerId, list.id);
  const enabled = await statuses.setListSettings(
    ownerId,
    list.id,
    { enabled: true, assignByDefault: false },
    inherited.version
  );
  const custom = await statuses.setListMode(ownerId, list.id, false, enabled.version);
  const byName = (name: string) => custom.statuses.find((status) => status.name === name)!;
  return { list, task, statuses, catalog: custom, byName };
}

describePostgres("status and List-label expected values with disposable PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await harness.queryRows(`insert into profiles (user_id) values ($1)`, [ownerId]);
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

  it("assigns when the workflow is unchanged and writes nothing for the shown status", async () => {
    const { task, catalog, byName } = await listWithStatus();
    const doing = byName("Doing");
    const version = await taskVersion(task.id);
    const assigned = await put(assignStatus, "status", task.id, {
      statusId: doing.id,
      expectedTaskVersion: version,
      expectedCatalogId: catalog.id,
      previousStatusId: null,
      expectedCategory: "in_progress"
    });
    expect(assigned.status).toBe(200);
    expect(assigned.body).toMatchObject({
      selection: { taskVersion: version + 1, status: { id: doing.id } }
    });

    const repeated = await put(assignStatus, "status", task.id, {
      statusId: doing.id,
      expectedTaskVersion: version + 1,
      previousStatusId: null
    });
    expect(repeated.status).toBe(200);
    expect(repeated.body).toMatchObject({
      selection: { taskVersion: version + 1, status: { id: doing.id } }
    });
    expect(await taskVersion(task.id)).toBe(version + 1);

    const stale = await put(assignStatus, "status", task.id, {
      statusId: byName("Done").id,
      expectedTaskVersion: version + 1,
      previousStatusId: byName("To Do").id
    });
    expect(stale.status).toBe(409);
    expect(await taskVersion(task.id)).toBe(version + 1);
  });

  it("applies after a rename and conflicts after a category change or a workflow switch", async () => {
    const { list, task, statuses, catalog, byName } = await listWithStatus();
    const doing = byName("Doing");
    const drafts = catalog.statuses.map(({ id, name, colorToken, category, isDefault }) => ({
      id,
      name: id === doing.id ? "In progress" : name,
      colorToken: id === doing.id ? "violet" : colorToken,
      category,
      isDefault
    }));
    const renamed = await statuses.replaceCatalog(ownerId, list.id, catalog.version, drafts);
    const applied = await put(assignStatus, "status", task.id, {
      statusId: doing.id,
      expectedTaskVersion: await taskVersion(task.id),
      expectedCatalogId: catalog.id,
      previousStatusId: null,
      expectedCategory: "in_progress"
    });
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({ selection: { status: { name: "In progress" } } });

    const todo = byName("To Do");
    const recategorized = await statuses.replaceCatalog(
      ownerId,
      list.id,
      renamed.version,
      drafts.map((draft) =>
        draft.id === todo.id ? { ...draft, category: "in_progress" as const } : draft
      )
    );
    const category = await put(assignStatus, "status", task.id, {
      statusId: todo.id,
      expectedTaskVersion: await taskVersion(task.id),
      expectedCatalogId: catalog.id,
      previousStatusId: doing.id,
      expectedCategory: "not_started"
    });
    expect(category.status).toBe(409);

    // Returning the List to the global workflow changes the catalog identity.
    await statuses.setListMode(ownerId, list.id, true, recategorized.version);
    const global = await statuses.listCatalog(ownerId, null);
    const switched = await put(assignStatus, "status", task.id, {
      statusId: global.statuses[0]!.id,
      expectedTaskVersion: await taskVersion(task.id),
      expectedCatalogId: catalog.id
    });
    expect(switched.status).toBe(409);
  });

  it("assigns List labels only while the task, List, and base still match", async () => {
    const lists = createTaskListRepository(harness.database);
    const labels = createTaskLabelRepository(harness.database);
    const list = await lists.create(ownerId, { id: randomUUID(), name: "Launch" });
    const other = await lists.create(ownerId, { id: randomUUID(), name: "Later" });
    const task = await createTaskRepository(harness.database).create(ownerId, {
      title: "Draft the announcement",
      plannedDate: "2026-12-07",
      backlogWeekStart: null,
      sortKey: 1024
    });
    await lists.assignTasks(ownerId, { taskIds: [task.id], listId: list.id });
    const [first, second, third] = ["Copy", "Design", "Legal"].map((name) => ({
      id: randomUUID(),
      name
    }));
    for (const [index, label] of [first!, second!, third!].entries()) {
      await labels.create(ownerId, { ...label, listId: list.id, expectedCount: index });
    }

    const assigned = await put(assignListLabels, "list-labels", task.id, {
      listId: list.id,
      expectedTaskVersion: await taskVersion(task.id),
      labelIds: [first!.id, second!.id],
      previousLabelIds: []
    });
    expect(assigned.status).toBe(200);

    const version = await taskVersion(task.id);
    const same = await put(assignListLabels, "list-labels", task.id, {
      listId: list.id,
      expectedTaskVersion: version,
      labelIds: [second!.id, first!.id],
      previousLabelIds: [third!.id]
    });
    expect(same.status).toBe(200);
    expect(await taskVersion(task.id)).toBe(version);

    const stale = await put(assignListLabels, "list-labels", task.id, {
      listId: list.id,
      expectedTaskVersion: version,
      labelIds: [third!.id],
      previousLabelIds: [first!.id]
    });
    expect(stale.status).toBe(409);

    const archivedLabel = await labels.setArchived(ownerId, third!.id, true, 1);
    expect(archivedLabel.archivedAt).not.toBeNull();
    const archived = await put(assignListLabels, "list-labels", task.id, {
      listId: list.id,
      expectedTaskVersion: version,
      labelIds: [first!.id, second!.id, third!.id],
      previousLabelIds: [first!.id, second!.id]
    });
    expect(archived.status).toBe(409);

    const removed = await put(assignListLabels, "list-labels", task.id, {
      listId: list.id,
      expectedTaskVersion: version,
      labelIds: [randomUUID()],
      previousLabelIds: [first!.id, second!.id]
    });
    expect(removed.status).toBe(404);

    await lists.assignTasks(ownerId, { taskIds: [task.id], listId: other.id });
    const moved = await put(assignListLabels, "list-labels", task.id, {
      listId: list.id,
      expectedTaskVersion: await taskVersion(task.id),
      labelIds: [first!.id],
      previousLabelIds: [first!.id, second!.id]
    });
    expect(moved.status).toBe(409);
    const [assignments] = await harness.queryRows<{ count: number }>(
      `select count(*)::integer as count from task_label_assignments where owner_id = $1`,
      [ownerId]
    );
    // The dormant assignments from the first List stay with the task.
    expect(assignments?.count).toBe(2);
  });
});
