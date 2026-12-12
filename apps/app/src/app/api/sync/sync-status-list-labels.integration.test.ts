import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskStatusRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createAdvancedBrowserTaskApplication } from "@/lib/advanced-task-system-server";
import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Track C's offline kinds through `/api/sync` against a disposable PostgreSQL:
 * `set-status` calls `statuses.assign_v4` and `set-list-labels` calls
 * `list_labels.assign_v2`, each only after `UREDAN_SYNC_MUTATION_KINDS` lists
 * it. Until then the server leaves the mutation unsettled, with no receipt.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-status-list-labels-auth-secret-at-least-32";
const rateLimitSecret = "sync-status-list-labels-rate-limit-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000c4";
const sessionId = "session-sync-status-list-labels";
const clientId = "30000000-0000-4000-8000-0000000000c4";
const now = new Date("2026-12-08T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type SyncTaskBody = {
  id: string;
  revision: string;
  listId: string | null;
  completedAt: string | null;
  labels: Array<{ id: string; name: string }>;
  status?: { id: string; name: string; category: string };
};
type SyncResult = {
  mutationId: string;
  status: string;
  reason?: string;
  fields?: string[];
  revision?: string;
  serverTask?: SyncTaskBody | null;
};
type SyncBody = {
  results: SyncResult[];
  changes: Array<{ kind: "upsert"; task: SyncTaskBody } | { kind: "delete"; taskId: string }>;
  cursor: string;
};

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-status-list-labels@example.test",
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

async function sync(cursor: string | null, mutations: unknown[] = []) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor,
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

/** The task as the server projects it now, from a fresh snapshot. */
async function pulledTask(taskId: string): Promise<SyncTaskBody> {
  const { body } = await sync(null);
  const change = body.changes.find(
    (candidate) => candidate.kind === "upsert" && candidate.task.id === taskId
  );
  if (!change || change.kind !== "upsert") throw new Error("The task is missing from the pull.");
  return change.task;
}

function base(taskId: string, baseRevision: string) {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: randomUUID(),
    clientId,
    clientSequence: String(sequence),
    taskId,
    baseRevision
  };
}

async function receiptCount(): Promise<number> {
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from sync_mutation_receipts where owner_id = $1`,
    [ownerId]
  );
  return row?.count ?? 0;
}

/** A task in a List with its own enabled workflow and three List labels. */
async function seed() {
  const lists = createTaskListRepository(harness.database);
  const statuses = createTaskStatusRepository(harness.database);
  const labels = createTaskLabelRepository(harness.database);
  const list = await lists.create(ownerId, { id: randomUUID(), name: "Launch" });
  const other = await lists.create(ownerId, { id: randomUUID(), name: "Later" });
  const task = await createTaskRepository(harness.database).create(ownerId, {
    title: "Draft the announcement",
    plannedDate: "2026-12-08",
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
  const catalog = await statuses.setListMode(ownerId, list.id, false, enabled.version);
  const listLabels = ["Copy", "Design", "Legal"].map((name) => ({ id: randomUUID(), name }));
  for (const [index, label] of listLabels.entries()) {
    await labels.create(ownerId, { ...label, listId: list.id, expectedCount: index });
  }
  const status = (name: string) => {
    const definition = catalog.statuses.find((candidate) => candidate.name === name);
    if (!definition) throw new Error(`The ${name} status is missing.`);
    const { id, colorToken, category, isDefault, position } = definition;
    return { id, name, colorToken, category, isDefault, position };
  };
  return { list, other, task, catalog, status, listLabels, lists };
}

function setStatus(
  taskId: string,
  baseRevision: string,
  catalogId: string,
  status: { id: string; category: string },
  previousStatusId: string | null
) {
  return {
    ...base(taskId, baseRevision),
    kind: "set-status",
    catalogId,
    statusId: status.id,
    previousStatusId,
    expectedCategory: status.category,
    status
  };
}

function setListLabels(
  taskId: string,
  baseRevision: string,
  listId: string,
  labels: Array<{ id: string; name: string }>,
  previousLabelIds: string[]
) {
  return {
    ...base(taskId, baseRevision),
    kind: "set-list-labels",
    listId,
    labels,
    previousLabelIds
  };
}

describePostgres("set-status and set-list-labels through /api/sync", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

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

  it("defers both kinds, without a receipt, until a deployment lists them", async () => {
    const { list, task, catalog, status, listLabels } = await seed();
    const before = await pulledTask(task.id);
    const mutations = [
      setStatus(task.id, before.revision, catalog.id, status("Doing"), null),
      setListLabels(task.id, before.revision, list.id, listLabels.slice(0, 1), [])
    ];

    const off = await sync(null, mutations);
    expect(off.features).not.toContain("mutation:set-status");
    expect(off.features).not.toContain("mutation:set-list-labels");
    // The revision-3 client learns each change waits on a closed gate.
    expect(off.body.results).toEqual(
      mutations.map(({ mutationId }) => ({
        mutationId,
        status: "deferred",
        reason: "gate-closed"
      }))
    );
    expect(await receiptCount()).toBe(0);
    expect(await pulledTask(task.id)).toEqual(before);

    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-status,set-list-labels");
    // The same queued mutations, resent once the switch is on.
    const on = await sync(null, mutations);
    expect(on.features).toContain("mutation:set-status");
    expect(on.features).toContain("mutation:set-list-labels");
    expect(on.body.results).toEqual([
      expect.objectContaining({ mutationId: mutations[0]!.mutationId, status: "applied" }),
      expect.objectContaining({ mutationId: mutations[1]!.mutationId, status: "applied" })
    ]);
    expect(await receiptCount()).toBe(2);
    const after = await pulledTask(task.id);
    expect(after.status).toMatchObject({ id: status("Doing").id, category: "in_progress" });
    expect(after.labels).toEqual(listLabels.slice(0, 1));
  });

  it("applies set-status, replays its receipt, and conflicts on a stale or recategorised status", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-status");
    const { list, task, catalog, status } = await seed();
    const before = await pulledTask(task.id);
    const doing = setStatus(task.id, before.revision, catalog.id, status("Doing"), null);

    const applied = await sync(null, [doing]);
    expect(applied.body.results).toEqual([
      expect.objectContaining({ mutationId: doing.mutationId, status: "applied" })
    ]);
    const replayed = await sync(null, [doing]);
    // A resent mutation settles from its receipt, at the revision it first applied.
    expect(replayed.body.results).toEqual([{ ...applied.body.results[0], status: "duplicate" }]);
    expect(await receiptCount()).toBe(1);

    const current = await pulledTask(task.id);
    // The owner chose from "To Do", but another device already moved it to "Doing".
    const stale = setStatus(
      task.id,
      current.revision,
      catalog.id,
      status("Done"),
      status("To Do").id
    );
    const conflicted = await sync(null, [stale]);
    expect(conflicted.body.results).toEqual([
      expect.objectContaining({
        mutationId: stale.mutationId,
        status: "conflict",
        serverTask: expect.objectContaining({
          id: task.id,
          status: expect.objectContaining({ id: status("Doing").id })
        })
      })
    ]);
    expect((await pulledTask(task.id)).status).toMatchObject({ id: status("Doing").id });

    const statuses = createTaskStatusRepository(harness.database);
    const latest = await statuses.listCatalog(ownerId, list.id);
    await statuses.replaceCatalog(
      ownerId,
      list.id,
      latest.version,
      latest.statuses.map(({ id, name, colorToken, category, isDefault }) => ({
        id,
        name,
        colorToken,
        category: id === status("To Do").id ? ("in_progress" as const) : category,
        isDefault
      }))
    );
    const recategorised = setStatus(
      task.id,
      (await pulledTask(task.id)).revision,
      catalog.id,
      status("To Do"),
      status("Doing").id
    );
    const category = await sync(null, [recategorised]);
    expect(category.body.results).toEqual([
      expect.objectContaining({ mutationId: recategorised.mutationId, status: "conflict" })
    ]);
  });

  it("resends a conflicted set-status and set-list-labels with the same full server task", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-status,set-list-labels");
    const { list, task, catalog, status, listLabels } = await seed();
    const [copy, design, legal] = listLabels;
    // Another device chooses "Doing" and two labels first.
    const doing = setStatus(
      task.id,
      (await pulledTask(task.id)).revision,
      catalog.id,
      status("Doing"),
      null
    );
    expect((await sync(null, [doing])).body.results).toEqual([
      expect.objectContaining({ status: "applied" })
    ]);
    const labelled = setListLabels(
      task.id,
      (await pulledTask(task.id)).revision,
      list.id,
      [copy!, design!],
      []
    );
    expect((await sync(null, [labelled])).body.results).toEqual([
      expect.objectContaining({ status: "applied" })
    ]);
    const current = await pulledTask(task.id);
    expect(current.status).toMatchObject({ id: status("Doing").id });
    expect(current.labels).toEqual([copy, design]);

    // This device chose from the state before those changes, so both mutations conflict.
    const staleStatus = setStatus(
      task.id,
      current.revision,
      catalog.id,
      status("Done"),
      status("To Do").id
    );
    const staleLabels = setListLabels(task.id, current.revision, list.id, [legal!], []);
    // The task as the server holds it, with its Status and List labels.
    const held = expect.objectContaining({
      id: task.id,
      revision: current.revision,
      listId: list.id,
      status: expect.objectContaining({ id: status("Doing").id }),
      labels: [copy, design]
    });
    const first = [
      ...(await sync(null, [staleStatus])).body.results,
      ...(await sync(null, [staleLabels])).body.results
    ];
    expect(first).toEqual([
      {
        mutationId: staleStatus.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["status"],
        serverTask: held
      },
      {
        mutationId: staleLabels.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["listLabels"],
        serverTask: held
      }
    ]);
    const receipts = await receiptCount();

    // The first responses were lost; the resends settle from their receipts with the same task,
    // its Status and List labels included, so the client rolls back to what the server holds.
    const resent = [
      ...(await sync(null, [staleStatus])).body.results,
      ...(await sync(null, [staleLabels])).body.results
    ];
    expect(resent).toEqual(first);
    expect(await receiptCount()).toBe(receipts);
  });

  it("completes the task with a Complete status and reopens it with a non-complete one", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-status");
    const { task, catalog, status } = await seed();
    const before = await pulledTask(task.id);
    expect(before.completedAt).toBeNull();

    const done = setStatus(task.id, before.revision, catalog.id, status("Done"), null);
    expect((await sync(null, [done])).body.results).toEqual([
      expect.objectContaining({ mutationId: done.mutationId, status: "applied" })
    ]);
    const completed = await pulledTask(task.id);
    // The status path stamps completion with the server clock, not the request clock.
    expect(completed.completedAt).toEqual(expect.any(String));
    expect(completed.status).toMatchObject({ id: status("Done").id, category: "complete" });

    const doing = setStatus(
      task.id,
      completed.revision,
      catalog.id,
      status("Doing"),
      status("Done").id
    );
    expect((await sync(null, [doing])).body.results).toEqual([
      expect.objectContaining({ mutationId: doing.mutationId, status: "applied" })
    ]);
    const reopened = await pulledTask(task.id);
    expect(reopened.completedAt).toBeNull();
    expect(reopened.status).toMatchObject({ id: status("Doing").id, category: "in_progress" });
  });

  it("refuses a status that would reopen a completed recurring occurrence", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-status");
    const { list, task, catalog, status } = await seed();
    const { application, principal } = createAdvancedBrowserTaskApplication({
      ownerId,
      today: "2026-12-08",
      timezone: "UTC",
      now: now.toISOString()
    });
    const seriesId = randomUUID();
    const created = await application.createRecurrence(principal, {
      idempotencyKey: randomUUID(),
      seriesId,
      taskId: task.id,
      anchorKind: "planned_date",
      anchorDate: "2026-12-08",
      rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
      template: {
        title: "Draft the announcement",
        notes: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        priority: "none",
        organization: { kind: "list", listId: list.id },
        labelIds: [],
        checklistTitles: [],
        reminder: null
      }
    });
    // Completing the occurrence generates the next one, T2.
    const nextOccurrenceId = randomUUID();
    const completed = await application.applyRecurrence(principal, {
      seriesId,
      command: {
        kind: "complete",
        expectedVersion: created.series.version,
        idempotencyKey: randomUUID(),
        occurrenceId: task.id,
        nextOccurrenceId
      }
    });
    const before = await pulledTask(task.id);
    expect(before.completedAt).toEqual(expect.any(String));
    const nextBefore = await pulledTask(nextOccurrenceId);

    // Reopening would trash T2 and rewrite the series, which the mutation cannot name.
    const doing = setStatus(task.id, before.revision, catalog.id, status("Doing"), null);
    expect((await sync(null, [doing])).body.results).toEqual([
      {
        mutationId: doing.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["completion"],
        serverTask: expect.objectContaining({ id: task.id, completedAt: before.completedAt })
      }
    ]);
    expect(await pulledTask(task.id)).toEqual(before);
    expect(await pulledTask(nextOccurrenceId)).toEqual(nextBefore);
    const series = await application.getRecurrence(principal, { seriesId });
    expect(series).toMatchObject({ series: { version: completed.series.version } });

    // A complete-category choice never reopens it, so it applies without touching the series.
    const done = setStatus(task.id, before.revision, catalog.id, status("Done"), null);
    expect((await sync(null, [done])).body.results).toEqual([
      expect.objectContaining({ mutationId: done.mutationId, status: "applied" })
    ]);
    const chosen = await pulledTask(task.id);
    expect(chosen.completedAt).toBe(before.completedAt);
    expect(chosen.status).toMatchObject({ id: status("Done").id, category: "complete" });

    // Re-choosing the status the completed occurrence shows is v4's no-op, not a refusal: a
    // completed task shows a complete-category status, which a non-complete choice never is.
    const again = setStatus(
      task.id,
      chosen.revision,
      catalog.id,
      status("Done"),
      status("Done").id
    );
    expect((await sync(null, [again])).body.results).toEqual([
      expect.objectContaining({ mutationId: again.mutationId, status: "applied" })
    ]);
    expect(await pulledTask(task.id)).toEqual(chosen);
    expect(await pulledTask(nextOccurrenceId)).toEqual(nextBefore);
    expect(await application.getRecurrence(principal, { seriesId })).toMatchObject({
      series: { version: completed.series.version }
    });
  });

  it("applies set-list-labels to the List partition and conflicts once the task leaves the List", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-list-labels");
    const { list, other, task, listLabels, lists } = await seed();
    const [copy, design] = listLabels;
    const before = await pulledTask(task.id);

    const assign = setListLabels(task.id, before.revision, list.id, [copy!, design!], []);
    const applied = await sync(null, [assign]);
    expect(applied.body.results).toEqual([
      expect.objectContaining({ mutationId: assign.mutationId, status: "applied" })
    ]);
    expect((await pulledTask(task.id)).labels).toEqual([copy, design]);

    await lists.assignTasks(ownerId, { taskIds: [task.id], listId: other.id });
    const moved = await pulledTask(task.id);
    const stale = setListLabels(task.id, moved.revision, list.id, [copy!], [copy!.id, design!.id]);
    const conflicted = await sync(null, [stale]);
    expect(conflicted.body.results).toEqual([
      expect.objectContaining({
        mutationId: stale.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["listId"],
        serverTask: expect.objectContaining({ id: task.id, listId: other.id })
      })
    ]);
    const [assignments] = await harness.queryRows<{ count: number }>(
      `select count(*)::integer as count from task_label_assignments where owner_id = $1`,
      [ownerId]
    );
    // The first List's assignments stay with the task, dormant.
    expect(assignments?.count).toBe(2);
  });
  it("names an archived List or a newly added archived label, which resending cannot fix", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "set-list-labels");
    const { list, task, listLabels, lists } = await seed();
    const [copy, design, legal] = listLabels;
    const labels = createTaskLabelRepository(harness.database);
    const assign = setListLabels(
      task.id,
      (await pulledTask(task.id)).revision,
      list.id,
      [copy!, design!],
      []
    );
    expect((await sync(null, [assign])).body.results).toEqual([
      expect.objectContaining({ status: "applied" })
    ]);

    // Online, the owner archives "Design", which the task has, and "Legal", which it has not.
    await labels.setArchived(ownerId, design!.id, true, 1);
    await labels.setArchived(ownerId, legal!.id, true, 1);
    const held = await pulledTask(task.id);
    // ADR 0026 step 2: the task may keep the archived label it already has.
    const keep = setListLabels(task.id, held.revision, list.id, [design!], [copy!.id, design!.id]);
    expect((await sync(null, [keep])).body.results).toEqual([
      expect.objectContaining({ mutationId: keep.mutationId, status: "applied" })
    ]);
    const current = await pulledTask(task.id);
    const addArchived = setListLabels(
      task.id,
      current.revision,
      list.id,
      [design!, legal!],
      [design!.id]
    );
    expect((await sync(null, [addArchived])).body.results).toEqual([
      expect.objectContaining({
        mutationId: addArchived.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["listLabels", "archivedLabel"]
      })
    ]);

    await lists.archive(ownerId, list.id);
    const inArchivedList = setListLabels(
      task.id,
      (await pulledTask(task.id)).revision,
      list.id,
      [copy!, design!],
      [design!.id]
    );
    expect((await sync(null, [inArchivedList])).body.results).toEqual([
      expect.objectContaining({
        mutationId: inArchivedList.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["listLabels", "archivedList"]
      })
    ]);
  });
});
