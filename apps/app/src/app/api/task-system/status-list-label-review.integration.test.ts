import { randomUUID } from "node:crypto";

import {
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskStatusRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createAdvancedBrowserTaskApplication } from "@/lib/advanced-task-system-server";

/**
 * The review cases of `statuses.assign_v4` and `list_labels.assign_v2` against a disposable
 * PostgreSQL, through the application the browser routes and MCP tools share:
 * - ADR 0026's step order: label checks run before the no-op and the base check;
 * - ADR 0032's no-op: it compares the owner's stored choice, not a shown default;
 * - every rule failure is a recoverable `CONFLICT`;
 * - a request retried across the deploy that moved a route to the new version replays.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-0000000007f1";

let harness: PostgresTestHarness;

function app() {
  return createAdvancedBrowserTaskApplication({
    ownerId,
    today: "2026-12-07",
    timezone: "UTC",
    now: "2026-12-07T10:00:00.000Z"
  });
}

async function outcome(run: () => Promise<unknown>) {
  try {
    return { ok: true as const, value: await run() };
  } catch (error) {
    const failure = error as { code?: string; details?: Record<string, unknown>; name?: string };
    return {
      ok: false as const,
      code: failure.code ?? failure.name,
      reason: failure.details?.reason
    };
  }
}

async function taskVersion(taskId: string) {
  return (await createTaskRepository(harness.database).getById(ownerId, taskId))!.version;
}

async function taskInList() {
  const lists = createTaskListRepository(harness.database);
  const list = await lists.create(ownerId, { id: randomUUID(), name: "Launch" });
  const task = await createTaskRepository(harness.database).create(ownerId, {
    title: "Draft",
    plannedDate: "2026-12-07",
    backlogWeekStart: null,
    sortKey: 1024
  });
  await lists.assignTasks(ownerId, { taskIds: [task.id], listId: list.id });
  return { list, task };
}

async function listLabels(listId: string, names: string[]) {
  const labels = createTaskLabelRepository(harness.database);
  const created = [];
  for (const [index, name] of names.entries()) {
    const id = randomUUID();
    await labels.create(ownerId, { id, name, listId, expectedCount: index });
    created.push(id);
  }
  return created;
}

/** A task in a List with its own workflow, which assigns the default status automatically. */
async function taskWithDefaultStatus() {
  const { list, task } = await taskInList();
  const statuses = createTaskStatusRepository(harness.database);
  const inherited = await statuses.listCatalog(ownerId, list.id);
  const enabled = await statuses.setListSettings(
    ownerId,
    list.id,
    { enabled: true, assignByDefault: true },
    inherited.version
  );
  const custom = await statuses.setListMode(ownerId, list.id, false, enabled.version);
  const shown = (await statuses.getForTasks(ownerId, [task.id]))[0]!.status!;
  return { list, task, statuses, custom, shown };
}

describePostgres("status and List-label review cases with disposable PostgreSQL", () => {
  beforeAll(async () => {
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
  });

  it("R1: reports a removed label as a conflict before the base check", async () => {
    const { application, principal } = app();
    const { list, task } = await taskInList();
    const [kept, added] = await listLabels(list.id, ["Copy", "Design"]);
    await application.assignListLabelsV2(principal, {
      idempotencyKey: randomUUID(),
      taskId: task.id,
      listId: list.id,
      expectedTaskVersion: await taskVersion(task.id),
      labelIds: [kept!]
    });
    // Online, the owner archives `kept` and then removes it.
    const labels = createTaskLabelRepository(harness.database);
    const archived = await labels.setArchived(ownerId, kept!, true, 1);
    await labels.remove(ownerId, kept!, { expectedVersion: archived.version });

    // A client that saw [kept] adds `added`.
    const result = await outcome(() =>
      application.assignListLabelsV2(principal, {
        idempotencyKey: randomUUID(),
        taskId: task.id,
        listId: list.id,
        expectedTaskVersion: 999,
        labelIds: [kept!, added!],
        previousLabelIds: [kept!]
      })
    );
    expect(result).toMatchObject({ ok: false, code: "CONFLICT", reason: "label_missing" });
  });

  it("R2: keeps an assigned archived label and conflicts on a newly added one", async () => {
    const { application, principal } = app();
    const { list, task } = await taskInList();
    const [old, fresh, later] = await listLabels(list.id, ["Old", "Fresh", "Later"]);
    await application.assignListLabelsV2(principal, {
      idempotencyKey: randomUUID(),
      taskId: task.id,
      listId: list.id,
      expectedTaskVersion: await taskVersion(task.id),
      labelIds: [old!]
    });
    const labels = createTaskLabelRepository(harness.database);
    await labels.setArchived(ownerId, old!, true, 1);
    await labels.setArchived(ownerId, later!, true, 1);
    // ADR 0026 step 2, owner decision of 2026-12-10: an assigned archived label stays.
    const kept = await outcome(async () =>
      application.assignListLabelsV2(principal, {
        idempotencyKey: randomUUID(),
        taskId: task.id,
        listId: list.id,
        expectedTaskVersion: await taskVersion(task.id),
        labelIds: [old!, fresh!],
        previousLabelIds: [old!]
      })
    );
    expect(kept).toMatchObject({ ok: true });
    const version = await taskVersion(task.id);
    const added = await outcome(() =>
      application.assignListLabelsV2(principal, {
        idempotencyKey: randomUUID(),
        taskId: task.id,
        listId: list.id,
        expectedTaskVersion: version,
        labelIds: [old!, fresh!, later!],
        previousLabelIds: [old!, fresh!]
      })
    );
    expect(added).toMatchObject({ ok: false, code: "CONFLICT", reason: "label_archived" });
    expect(await taskVersion(task.id)).toBe(version);
  });

  it("R3: an unchanged set with a stale task version writes nothing in v2, where v1 conflicts", async () => {
    const { application, principal } = app();
    const { list, task } = await taskInList();
    const [one] = await listLabels(list.id, ["One"]);
    const stale = await taskVersion(task.id);
    await application.assignListLabels(principal, {
      idempotencyKey: randomUUID(),
      taskId: task.id,
      listId: list.id,
      expectedTaskVersion: stale,
      labelIds: [one!]
    });
    const current = await taskVersion(task.id);
    const v1 = await outcome(() =>
      application.assignListLabels(principal, {
        idempotencyKey: randomUUID(),
        taskId: task.id,
        listId: list.id,
        expectedTaskVersion: stale,
        labelIds: [one!]
      })
    );
    const v2 = await outcome(() =>
      application.assignListLabelsV2(principal, {
        idempotencyKey: randomUUID(),
        taskId: task.id,
        listId: list.id,
        expectedTaskVersion: stale,
        labelIds: [one!]
      })
    );
    // The route answers 409 for this version conflict.
    expect(v1).toMatchObject({ ok: false, code: "TaskVersionConflictError" });
    // ADR 0026 step 3: the outcome already holds, whatever the version.
    expect(v2).toMatchObject({ ok: true, value: { taskVersion: current } });
    expect(await taskVersion(task.id)).toBe(current);
  });

  it("R4: choosing the shown default status stores the choice", async () => {
    const { application, principal } = app();
    const { list, task, statuses, custom, shown } = await taskWithDefaultStatus();
    expect(shown.isDefault).toBe(true);

    const version = await taskVersion(task.id);
    await application.assignTaskStatusV4(principal, {
      idempotencyKey: randomUUID(),
      taskId: task.id,
      statusId: shown.id,
      expectedTaskVersion: version,
      expectedCatalogId: custom.id,
      previousStatusId: shown.id,
      expectedCategory: shown.category
    });
    expect(await taskVersion(task.id)).toBe(version + 1);
    // Later the owner makes another not-started status the default.
    const other = custom.statuses.find(
      (status) => status.category === shown.category && status.id !== shown.id
    )!;
    await statuses.replaceCatalog(
      ownerId,
      list.id,
      custom.version,
      custom.statuses.map(({ id, name, colorToken, category, isDefault }) => ({
        id,
        name,
        colorToken,
        category,
        isDefault: category === shown.category ? id === other.id : isDefault
      }))
    );
    const after = (await statuses.getForTasks(ownerId, [task.id]))[0]!;
    expect(after.status!.id).toBe(shown.id);
    expect(after.selectedStatusId).toBe(shown.id);

    // Once stored, choosing it again writes nothing.
    const repeated = await application.assignTaskStatusV4(principal, {
      idempotencyKey: randomUUID(),
      taskId: task.id,
      statusId: shown.id,
      expectedTaskVersion: version
    });
    expect(repeated.selection).toMatchObject({ taskVersion: version + 1 });
    expect(await taskVersion(task.id)).toBe(version + 1);
  });

  it("R4b: v3 also stores the choice of the shown default status", async () => {
    const { application, principal } = app();
    const { list, task, statuses, custom, shown } = await taskWithDefaultStatus();
    await application.assignTaskStatusV3(principal, {
      idempotencyKey: randomUUID(),
      taskId: task.id,
      statusId: shown.id,
      expectedTaskVersion: await taskVersion(task.id)
    });
    const other = custom.statuses.find(
      (status) => status.category === shown.category && status.id !== shown.id
    )!;
    await statuses.replaceCatalog(
      ownerId,
      list.id,
      custom.version,
      custom.statuses.map(({ id, name, colorToken, category, isDefault }) => ({
        id,
        name,
        colorToken,
        category,
        isDefault: category === shown.category ? id === other.id : isDefault
      }))
    );
    const after = (await statuses.getForTasks(ownerId, [task.id]))[0]!.status!;
    expect(after.id).toBe(shown.id);
  });

  it("reports a removed status definition as a conflict", async () => {
    const { application, principal } = app();
    const { list, task, statuses, custom, shown } = await taskWithDefaultStatus();
    const removed = custom.statuses.find(({ category }) => category === "in_progress")!;
    await statuses.replaceCatalog(
      ownerId,
      list.id,
      custom.version,
      custom.statuses
        .filter(({ id }) => id !== removed.id)
        .map(({ id, name, colorToken, category, isDefault }) => ({
          id,
          name,
          colorToken,
          category,
          isDefault
        }))
    );
    const version = await taskVersion(task.id);
    const result = await outcome(() =>
      application.assignTaskStatusV4(principal, {
        idempotencyKey: randomUUID(),
        taskId: task.id,
        statusId: removed.id,
        expectedTaskVersion: version,
        expectedCatalogId: custom.id,
        previousStatusId: shown.id,
        expectedCategory: "in_progress"
      })
    );
    expect(result).toMatchObject({ ok: false, code: "CONFLICT", reason: "status_missing" });
    expect(await taskVersion(task.id)).toBe(version);
  });

  it("replays a List-label request retried across the move from v1 to v2", async () => {
    const { application, principal } = app();
    const { list, task } = await taskInList();
    const [one, two] = await listLabels(list.id, ["One", "Two"]);
    const idempotencyKey = randomUUID();
    const version = await taskVersion(task.id);
    const request = {
      idempotencyKey,
      taskId: task.id,
      listId: list.id,
      expectedTaskVersion: version,
      labelIds: [one!]
    };
    const before = await application.assignListLabels(principal, request);
    // The retry reaches the deployed v2 route with the same key and body.
    const after = await application.assignListLabelsV2(principal, request);
    expect(after).toEqual(before);
    expect(await taskVersion(task.id)).toBe(version + 1);

    // The same key with another body is still a different operation, which the route answers
    // with 409.
    const changed = await outcome(() =>
      application.assignListLabelsV2(principal, { ...request, labelIds: [two!] })
    );
    expect(changed).toMatchObject({ ok: false, code: "AdvancedMutationReplayConflictError" });
    expect(await taskVersion(task.id)).toBe(version + 1);
  });

  it("replays a status request retried across the move from v3 to v4", async () => {
    const { application, principal } = app();
    const { task, custom } = await taskWithDefaultStatus();
    const doing = custom.statuses.find(({ category }) => category === "in_progress")!;
    const idempotencyKey = randomUUID();
    const version = await taskVersion(task.id);
    const request = {
      idempotencyKey,
      taskId: task.id,
      statusId: doing.id,
      expectedTaskVersion: version
    };
    const before = await application.assignTaskStatusV3(principal, request);
    const after = await application.assignTaskStatusV4(principal, request);
    expect(after).toEqual(before);
    expect(await taskVersion(task.id)).toBe(version + 1);

    // A v4 request whose body differs never replays the v3 receipt.
    const changed = await outcome(() =>
      application.assignTaskStatusV4(principal, { ...request, previousStatusId: null })
    );
    expect(changed).toMatchObject({ ok: false, code: "AdvancedMutationReplayConflictError" });
  });
});
