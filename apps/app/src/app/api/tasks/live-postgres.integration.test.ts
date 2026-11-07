import { createHmac } from "node:crypto";

import { createTaskChecklistRepository, createTaskRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { PATCH as updatePreferences } from "../preferences/route";
import {
  DELETE as deleteVersionedTask,
  PATCH as mutateVersionedTask
} from "../task-system/tasks/[taskId]/route";
import { PUT as reorderVersionedTasks } from "../task-system/planning/reorder/route";
import { POST as createVersionedTask } from "../task-system/tasks/route";
import { POST as groupTasksAsChecklist } from "../task-system/tasks/group-as-checklist/route";
import { POST as groupTasksAsChecklistTasks } from "../task-system/tasks/group-as-checklist-tasks/route";
import {
  GET as getChecklist,
  PATCH as applyChecklist,
  POST as convertChecklistItemToTask
} from "../task-system/tasks/[taskId]/checklist/route";
import { GET } from "./route";

const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;

const applicationOrigin = "https://app.uredan.test";
const authSecret = "db-integration-auth-secret-at-least-32-characters";
const rateLimitSecret = "db-integration-rate-limit-secret-at-least-32-characters";
const ownerA = "10000000-0000-4000-8000-000000000001";
const ownerB = "20000000-0000-4000-8000-000000000002";
const currentDay = "2026-08-10";
const initialNow = new Date("2026-08-10T10:00:00.000Z");

type RouteTask = {
  id: string;
  title: string;
  plannedDate: string | null;
  backlogWeekStart: string | null;
  completedAt: string | null;
  rolloverCount: number;
  sortKey: number;
  version: number;
  deletedAt?: string;
};

type PersistedTask = {
  id: string;
  ownerId: string;
  title: string;
  plannedDate: string | null;
  backlogWeekStart: string | null;
  completedAt: Date | null;
  rolloverCount: number;
  sortKey: number;
  version: number;
  trashed: boolean;
};

let harness: PostgresTestHarness;

function mutationId(sequence: number): string {
  return `30000000-0000-4000-8000-${sequence.toString(16).padStart(12, "0")}`;
}

function signedHeaders(ownerId: string, now = initialNow, timezone = "UTC"): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: `${ownerId.slice(0, 8)}@example.test`,
      name: null,
      sessionId: `session-${ownerId.slice(0, 8)}`,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const signature = createHmac("sha256", authSecret).update(payload).digest("hex");
  return new Headers({
    "content-type": "application/json",
    cookie: `uredan_timezone=${encodeURIComponent(timezone)}`,
    origin: applicationOrigin,
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: signature
  });
}

function routeRequest(
  path: string,
  method: "DELETE" | "GET" | "PATCH" | "POST" | "PUT",
  ownerId?: string,
  body?: unknown,
  now = initialNow,
  timezone = "UTC"
): Request {
  const headers = ownerId
    ? signedHeaders(ownerId, now, timezone)
    : new Headers({
        "content-type": "application/json",
        origin: applicationOrigin,
        [TEST_NOW_HEADER]: now.toISOString()
      });
  return new Request(new URL(path, applicationOrigin), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function request(
  ownerId?: string,
  options: {
    startDate?: string;
    now?: Date;
    timezone?: string;
  } = {}
): Request {
  const startDate = options.startDate ?? currentDay;
  return routeRequest(
    `/api/tasks?startDate=${startDate}&days=7&limit=100`,
    "GET",
    ownerId,
    undefined,
    options.now,
    options.timezone
  );
}

function taskContext(taskId: string) {
  return { params: Promise.resolve({ taskId }) };
}

async function createTask(
  ownerId: string,
  sequence: number,
  values: {
    title: string;
    plannedDate: string | null;
    backlogWeekStart?: string | null;
  },
  now = initialNow
): Promise<RouteTask> {
  const response = await createVersionedTask(
    routeRequest(
      "/api/task-system/tasks",
      "POST",
      ownerId,
      {
        mutationId: mutationId(sequence),
        title: values.title,
        notes: null,
        plannedMinutes: null,
        priority: "none",
        listId: null,
        plannedDate: values.plannedDate,
        backlogWeekStart: values.backlogWeekStart ?? null,
        dueDate: null,
        dueTime: null
      },
      now
    )
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { task: RouteTask }).task;
}

async function persistedTasks(): Promise<PersistedTask[]> {
  return harness.queryRows<PersistedTask>(
    `select
       task.id,
       task.owner_id as "ownerId",
       task.title,
       task.planned_date::text as "plannedDate",
       task.backlog_week_start::text as "backlogWeekStart",
       task.completed_at as "completedAt",
       task.rollover_count as "rolloverCount",
       task.sort_key as "sortKey",
       coalesce(task.version, 0)::integer as version,
       exists (
         select 1
         from task_trash as trash
         where trash.owner_id = task.owner_id
           and trash.task_id = task.id
       ) as trashed
     from tasks as task
     order by task.owner_id, task.planned_date nulls first, task.sort_key, task.id`
  );
}

describePostgres("canonical planner-range route with disposable PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    await harness.reset();
    await harness.seedAuthUsers([ownerA, ownerB]);
    await harness.queryRows(
      `insert into profiles (user_id)
       values ($1), ($2)`,
      [ownerA, ownerB]
    );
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

  it("reads through the canonical application with owner isolation and planner compatibility", async () => {
    const repository = createTaskRepository();
    const visible = await repository.create(ownerA, {
      title: "Visible task",
      plannedDate: currentDay,
      backlogWeekStart: null
    });
    await repository.create(ownerB, {
      title: "Another owner's task",
      plannedDate: currentDay,
      backlogWeekStart: null
    });

    const response = await GET(request(ownerA));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      nextCursor: null,
      tasks: [
        {
          id: visible.id,
          title: "Visible task",
          completed: false,
          listId: null,
          dueDate: null,
          checklistProgress: null,
          labels: [],
          recurrenceStatus: null
        }
      ]
    });
  });

  it("groups selected tasks into one parent checklist through the live PostgreSQL route", async () => {
    const repository = createTaskRepository();
    const first = await repository.create(ownerA, {
      title: "Draft the outline",
      plannedDate: currentDay,
      backlogWeekStart: null
    });
    const second = await repository.create(ownerA, {
      title: "Share the outline",
      plannedDate: currentDay,
      backlogWeekStart: null
    });
    const parentTaskId = mutationId(90);
    const idempotencyKey = mutationId(91);
    const body = {
      idempotencyKey,
      parentTaskId,
      title: "Prepare the launch",
      sourceTaskIds: [first.id, second.id],
      expectedVersions: { [first.id]: first.version, [second.id]: second.version }
    };
    const response = await groupTasksAsChecklist(
      routeRequest("/api/task-system/tasks/group-as-checklist", "POST", ownerA, body)
    );

    const responsePayload = await response.json();
    expect(response.status, JSON.stringify(responsePayload)).toBe(201);
    expect(responsePayload).toMatchObject({
      parentTaskId,
      parentTaskVersion: 2,
      items: [
        { title: "Draft the outline", completed: false, version: 1 },
        { title: "Share the outline", completed: false, version: 1 }
      ],
      trashedTaskIds: [first.id, second.id]
    });
    const replay = await groupTasksAsChecklist(
      routeRequest("/api/task-system/tasks/group-as-checklist", "POST", ownerA, body)
    );
    expect(replay.status).toBe(201);
    await expect(replay.json()).resolves.toEqual(responsePayload);
    await expect(repository.getById(ownerA, parentTaskId)).resolves.toMatchObject({
      id: parentTaskId,
      title: "Prepare the launch",
      plannedDate: currentDay,
      version: 2
    });
    await expect(repository.getById(ownerA, first.id)).resolves.toBeNull();
    await expect(repository.getById(ownerA, second.id)).resolves.toBeNull();
    await expect(persistedTasks()).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: parentTaskId, trashed: false }),
        expect.objectContaining({ id: first.id, trashed: true }),
        expect.objectContaining({ id: second.id, trashed: true })
      ])
    );
  });

  it("groups selected tasks as canonical linked checklist tasks without trashing them", async () => {
    const repository = createTaskRepository();
    const checklistRepository = createTaskChecklistRepository();
    const first = await repository.create(ownerA, {
      title: "Draft the outline",
      plannedDate: currentDay,
      backlogWeekStart: null
    });
    const second = await repository.create(ownerA, {
      title: "Share the outline",
      plannedDate: currentDay,
      backlogWeekStart: null
    });
    const parentTaskId = mutationId(92);
    const body = {
      idempotencyKey: mutationId(93),
      parentTaskId,
      title: "Prepare the launch",
      sourceTaskIds: [first.id, second.id],
      expectedVersions: { [first.id]: first.version, [second.id]: second.version }
    };

    const response = await groupTasksAsChecklistTasks(
      routeRequest("/api/task-system/tasks/group-as-checklist-tasks", "POST", ownerA, body)
    );
    const responsePayload = await response.json();

    expect(response.status, JSON.stringify(responsePayload)).toBe(201);
    expect(responsePayload).toMatchObject({
      parentTaskId,
      parentTaskVersion: 2,
      items: [
        { taskId: first.id, title: "Draft the outline", completed: false, version: 1 },
        { taskId: second.id, title: "Share the outline", completed: false, version: 1 }
      ]
    });
    const [currentFirst, currentSecond] = await Promise.all([
      repository.getById(ownerA, first.id),
      repository.getById(ownerA, second.id)
    ]);
    expect(currentFirst).toMatchObject({ id: first.id, version: first.version + 1 });
    expect(currentSecond).toMatchObject({ id: second.id, version: second.version + 1 });
    await expect(checklistRepository.listForTask(ownerA, parentTaskId)).resolves.toMatchObject([
      { linkedTaskId: first.id, title: "Draft the outline" },
      { linkedTaskId: second.id, title: "Share the outline" }
    ]);

    const replay = await groupTasksAsChecklistTasks(
      routeRequest("/api/task-system/tasks/group-as-checklist-tasks", "POST", ownerA, body)
    );
    expect(replay.status).toBe(201);
    await expect(replay.json()).resolves.toEqual(responsePayload);
  });

  it("atomically converts a checklist item to an owner task and replays idempotently", async () => {
    const repository = createTaskRepository();
    const parent = await repository.create(ownerA, {
      title: "Prepare the launch",
      plannedDate: currentDay,
      backlogWeekStart: null
    });
    const itemId = mutationId(92);
    const context = { params: Promise.resolve({ taskId: parent.id }) };
    const added = await applyChecklist(
      routeRequest(`/api/task-system/tasks/${parent.id}/checklist`, "PATCH", ownerA, {
        expectedTaskVersion: parent.version,
        command: {
          kind: "add_many",
          expectedItemCount: 0,
          idempotencyKey: mutationId(93),
          items: [{ id: itemId, title: "Share the launch brief" }]
        }
      }),
      context
    );
    const addedPayload = await added.json();
    expect(added.status, JSON.stringify(addedPayload)).toBe(200);

    const createdTaskId = mutationId(94);
    const body = {
      idempotencyKey: mutationId(95),
      expectedTaskVersion: addedPayload.taskVersion,
      itemId,
      expectedItemVersion: 1,
      createdTaskId
    };
    const foreign = await convertChecklistItemToTask(
      routeRequest(`/api/task-system/tasks/${parent.id}/checklist`, "POST", ownerB, {
        ...body,
        idempotencyKey: mutationId(96)
      }),
      context
    );
    expect(foreign.status).toBe(404);
    await expect(repository.getById(ownerB, createdTaskId)).resolves.toBeNull();

    const converted = await convertChecklistItemToTask(
      routeRequest(`/api/task-system/tasks/${parent.id}/checklist`, "POST", ownerA, body),
      context
    );
    const convertedPayload = await converted.json();
    expect(converted.status, JSON.stringify(convertedPayload)).toBe(201);
    expect(convertedPayload).toMatchObject({
      taskId: parent.id,
      createdTaskId,
      items: []
    });
    await expect(repository.getById(ownerA, createdTaskId)).resolves.toMatchObject({
      id: createdTaskId,
      title: "Share the launch brief",
      plannedDate: currentDay,
      priority: "none",
      dueDate: null
    });
    const checklist = await getChecklist(
      routeRequest(`/api/task-system/tasks/${parent.id}/checklist`, "GET", ownerA),
      context
    );
    await expect(checklist.json()).resolves.toMatchObject({ items: [] });

    const replay = await convertChecklistItemToTask(
      routeRequest(`/api/task-system/tasks/${parent.id}/checklist`, "POST", ownerA, body),
      context
    );
    expect(replay.status).toBe(201);
    await expect(replay.json()).resolves.toEqual(convertedPayload);
  });

  it("keeps unauthenticated planner data private", async () => {
    const response = await GET(request());

    expect(response.status).toBe(401);
  });

  it("enforces session authority and permits alpha writes beyond legacy trial dates", async () => {
    const trialStartedAt = new Date("2026-08-10T10:00:00.000Z");
    const trialEndsAt = new Date("2026-08-13T10:00:00.000Z");
    const task = await createTask(
      ownerA,
      1,
      {
        title: "Trial-bound task",
        plannedDate: "2026-08-20"
      },
      trialStartedAt
    );

    const foreignUpdate = await mutateVersionedTask(
      routeRequest(
        `/api/task-system/tasks/${task.id}`,
        "PATCH",
        ownerB,
        {
          mutationId: mutationId(2),
          expectedVersion: task.version,
          action: "update",
          values: { title: "Foreign edit" }
        },
        trialStartedAt
      ),
      taskContext(task.id)
    );
    expect(foreignUpdate.status).toBe(404);

    const unauthenticatedCreate = await createVersionedTask(
      routeRequest(
        "/api/task-system/tasks",
        "POST",
        undefined,
        {
          mutationId: mutationId(3),
          title: "Unsigned task",
          notes: null,
          plannedMinutes: null,
          priority: "none",
          listId: null,
          plannedDate: null,
          backlogWeekStart: null,
          dueDate: null,
          dueTime: null
        },
        trialStartedAt
      )
    );
    expect(unauthenticatedCreate.status).toBe(401);

    const unsafeRequest = routeRequest(
      `/api/task-system/tasks/${task.id}`,
      "PATCH",
      ownerA,
      {
        mutationId: mutationId(4),
        expectedVersion: task.version,
        action: "update",
        values: { title: "Cross-site edit" }
      },
      trialStartedAt
    );
    unsafeRequest.headers.set("origin", "https://attacker.example");
    const unsafeUpdate = await mutateVersionedTask(unsafeRequest, taskContext(task.id));
    expect(unsafeUpdate.status).toBe(403);
    await expect(unsafeUpdate.json()).resolves.toMatchObject({ code: "unsafe_request" });

    const beforeExpiry = await mutateVersionedTask(
      routeRequest(
        `/api/task-system/tasks/${task.id}`,
        "PATCH",
        ownerA,
        {
          mutationId: mutationId(5),
          expectedVersion: task.version,
          action: "update",
          values: { title: "Last writable edit" }
        },
        new Date(trialEndsAt.getTime() - 1)
      ),
      taskContext(task.id)
    );
    expect(beforeExpiry.status).toBe(200);
    const beforeExpiryTask = ((await beforeExpiry.json()) as { task: RouteTask }).task;
    expect(beforeExpiryTask).toMatchObject({
      id: task.id,
      title: "Last writable edit",
      version: task.version + 1
    });

    const atExpiry = await mutateVersionedTask(
      routeRequest(
        `/api/task-system/tasks/${task.id}`,
        "PATCH",
        ownerA,
        {
          mutationId: mutationId(6),
          expectedVersion: beforeExpiryTask.version,
          action: "update",
          values: { title: "Too late" }
        },
        trialEndsAt
      ),
      taskContext(task.id)
    );
    expect(atExpiry.status).toBe(200);
    const atExpiryTask = ((await atExpiry.json()) as { task: RouteTask }).task;

    const afterExpiry = await mutateVersionedTask(
      routeRequest(
        `/api/task-system/tasks/${task.id}`,
        "PATCH",
        ownerA,
        {
          mutationId: mutationId(7),
          expectedVersion: atExpiryTask.version,
          action: "update",
          values: { title: "Alpha edit after old boundary" }
        },
        new Date(trialEndsAt.getTime() + 1)
      ),
      taskContext(task.id)
    );
    expect(afterExpiry.status).toBe(200);
    const afterExpiryTask = ((await afterExpiry.json()) as { task: RouteTask }).task;
    const readableRange = await GET(
      request(ownerA, {
        startDate: "2026-08-20",
        now: new Date(trialEndsAt.getTime() + 1)
      })
    );
    expect(readableRange.status).toBe(200);
    await expect(readableRange.json()).resolves.toMatchObject({
      tasks: [
        { id: task.id, title: "Alpha edit after old boundary", version: afterExpiryTask.version }
      ]
    });

    const disposable = await createTask(ownerB, 8, {
      title: "Trash before delete",
      plannedDate: null
    });
    const trashResponse = await mutateVersionedTask(
      routeRequest(`/api/task-system/tasks/${disposable.id}`, "PATCH", ownerB, {
        mutationId: mutationId(9),
        expectedVersion: disposable.version,
        action: "trash"
      }),
      taskContext(disposable.id)
    );
    expect(trashResponse.status).toBe(200);
    const trashed = ((await trashResponse.json()) as { task: RouteTask }).task;
    expect(trashed).toMatchObject({
      id: disposable.id,
      version: disposable.version + 1,
      deletedAt: expect.any(String)
    });

    const deleteResponse = await deleteVersionedTask(
      routeRequest(`/api/task-system/tasks/${disposable.id}`, "DELETE", ownerB, {
        mutationId: mutationId(10),
        expectedVersion: trashed.version
      }),
      taskContext(disposable.id)
    );
    expect(deleteResponse.status).toBe(200);
    await expect(deleteResponse.json()).resolves.toEqual({
      deleted: true,
      taskId: disposable.id,
      version: trashed.version
    });

    const [profile] = await harness.queryRows<{
      trialStartedAt: Date;
      trialEndsAt: Date;
    }>(
      `select
         trial_started_at as "trialStartedAt",
         trial_ends_at as "trialEndsAt"
       from profiles
       where user_id = $1`,
      [ownerA]
    );
    expect(profile).toEqual({ trialStartedAt: null, trialEndsAt: null });
    expect((await persistedTasks()).find(({ id }) => id === task.id)).toMatchObject({
      title: "Alpha edit after old boundary",
      version: afterExpiryTask.version,
      trashed: false
    });
  });

  it("replays exact reorders, rejects stale versions, and lets one concurrent reorder win", async () => {
    const first = await createTask(ownerA, 20, {
      title: "First",
      plannedDate: currentDay
    });
    const second = await createTask(ownerA, 21, {
      title: "Second",
      plannedDate: currentDay
    });
    const third = await createTask(ownerA, 22, {
      title: "Third",
      plannedDate: currentDay
    });
    const originalVersions = {
      [first.id]: first.version,
      [second.id]: second.version,
      [third.id]: third.version
    };
    const initialOrder = [third.id, first.id, second.id];
    const firstReorder = {
      mutationId: mutationId(23),
      lists: [
        {
          plannedDate: currentDay,
          backlogWeekStart: null,
          taskIds: initialOrder
        }
      ],
      expectedVersions: originalVersions
    };

    const applied = await reorderVersionedTasks(
      routeRequest("/api/task-system/planning/reorder", "PUT", ownerA, firstReorder)
    );
    expect(applied.status).toBe(200);
    const appliedTasks = ((await applied.json()) as { tasks: RouteTask[] }).tasks;
    expect(appliedTasks.map(({ id }) => id)).toEqual(initialOrder);
    expect(appliedTasks.map(({ version }) => version)).toEqual([2, 2, 2]);

    const replay = await reorderVersionedTasks(
      routeRequest("/api/task-system/planning/reorder", "PUT", ownerA, firstReorder)
    );
    expect(replay.status).toBe(200);
    await expect(replay.json()).resolves.toEqual({ tasks: appliedTasks });

    const reusedMutationId = await reorderVersionedTasks(
      routeRequest("/api/task-system/planning/reorder", "PUT", ownerA, {
        ...firstReorder,
        lists: [
          {
            plannedDate: currentDay,
            backlogWeekStart: null,
            taskIds: [...initialOrder].reverse()
          }
        ]
      })
    );
    expect(reusedMutationId.status).toBe(409);
    await expect(reusedMutationId.json()).resolves.toMatchObject({
      code: "mutation_id_reused"
    });

    const stale = await reorderVersionedTasks(
      routeRequest("/api/task-system/planning/reorder", "PUT", ownerA, {
        mutationId: mutationId(24),
        lists: firstReorder.lists,
        expectedVersions: originalVersions
      })
    );
    expect(stale.status).toBe(409);
    await expect(stale.json()).resolves.toMatchObject({
      code: "version_conflict",
      expectedVersion: 1,
      currentVersion: 2
    });

    const rowsAfterReplay = (await persistedTasks()).filter(({ ownerId }) => ownerId === ownerA);
    expect(rowsAfterReplay.map(({ id }) => id)).toEqual(initialOrder);
    expect(rowsAfterReplay.map(({ version }) => version)).toEqual([2, 2, 2]);

    const currentVersions = Object.fromEntries(
      appliedTasks.map(({ id, version }) => [id, version])
    );
    const contenderOrders = [
      [first.id, second.id, third.id],
      [second.id, third.id, first.id]
    ];
    const contenderBodies = contenderOrders.map((taskIds, index) => ({
      mutationId: mutationId(25 + index),
      lists: [
        {
          plannedDate: currentDay,
          backlogWeekStart: null,
          taskIds
        }
      ],
      expectedVersions: currentVersions
    }));
    const contenderResponses = await Promise.all(
      contenderBodies.map((body) =>
        reorderVersionedTasks(
          routeRequest("/api/task-system/planning/reorder", "PUT", ownerA, body)
        )
      )
    );
    expect(contenderResponses.map(({ status }) => status).sort()).toEqual([200, 409]);

    const winnerIndex = contenderResponses.findIndex(({ status }) => status === 200);
    const loserIndex = contenderResponses.findIndex(({ status }) => status === 409);
    const winnerBody = contenderBodies[winnerIndex]!;
    const winnerTasks = (
      (await contenderResponses[winnerIndex]!.json()) as {
        tasks: RouteTask[];
      }
    ).tasks;
    expect(winnerTasks.map(({ id }) => id)).toEqual(winnerBody.lists[0]!.taskIds);
    expect(winnerTasks.map(({ version }) => version)).toEqual([3, 3, 3]);
    const loser = (await contenderResponses[loserIndex]!.json()) as {
      code: string;
      expectedVersion?: number;
      currentVersion?: number;
    };
    expect(["task_conflict", "version_conflict"]).toContain(loser.code);
    if (loser.code === "version_conflict") {
      expect(loser).toMatchObject({
        expectedVersion: 2,
        currentVersion: 3
      });
    }

    const winnerReplay = await reorderVersionedTasks(
      routeRequest("/api/task-system/planning/reorder", "PUT", ownerA, winnerBody)
    );
    expect(winnerReplay.status).toBe(200);
    await expect(winnerReplay.json()).resolves.toEqual({ tasks: winnerTasks });

    const finalRows = (await persistedTasks()).filter(({ ownerId }) => ownerId === ownerA);
    expect(finalRows.map(({ id }) => id)).toEqual(winnerBody.lists[0]!.taskIds);
    expect(finalRows.map(({ version }) => version)).toEqual([3, 3, 3]);
  });

  it("rolls overdue tasks once under concurrent reads and never moves a checkpoint backward", async () => {
    const rolloverStart = new Date("2026-08-05T10:00:00.000Z");
    const rolloverNow = new Date("2026-08-06T00:00:00.000Z");
    const bootstrap = await GET(
      request(ownerA, {
        startDate: "2026-08-01",
        now: rolloverStart
      })
    );
    expect(bootstrap.status).toBe(200);

    const repository = createTaskRepository();
    const active = await repository.create(ownerA, {
      title: "Overdue open task",
      plannedDate: "2026-08-01"
    });
    const completed = await repository.create(ownerA, {
      title: "Overdue completed task",
      plannedDate: "2026-08-01"
    });
    const completedVersion = await repository.setCompletion(
      ownerA,
      completed.id,
      true,
      rolloverStart,
      { expectedVersion: completed.version }
    );
    const hidden = await repository.create(ownerA, {
      title: "Overdue task in Trash",
      plannedDate: "2026-08-01"
    });
    const hiddenVersion = await repository.trash(ownerA, hidden.id, {
      expectedVersion: hidden.version
    });
    const foreign = await repository.create(ownerB, {
      title: "Other owner's overdue task",
      plannedDate: "2026-08-01"
    });
    const backlog = await repository.create(ownerA, {
      title: "Expired weekly backlog task",
      backlogWeekStart: "2026-07-20"
    });
    const completedBacklog = await repository.create(ownerA, {
      title: "Completed expired weekly backlog task",
      backlogWeekStart: "2026-07-27"
    });
    const completedBacklogVersion = await repository.setCompletion(
      ownerA,
      completedBacklog.id,
      true,
      rolloverStart,
      { expectedVersion: completedBacklog.version }
    );
    const hiddenBacklog = await repository.create(ownerA, {
      title: "Expired weekly backlog task in Trash",
      backlogWeekStart: "2026-07-27"
    });
    const hiddenBacklogVersion = await repository.trash(ownerA, hiddenBacklog.id, {
      expectedVersion: hiddenBacklog.version
    });

    const concurrentReads = await Promise.all(
      Array.from({ length: 8 }, () =>
        GET(
          request(ownerA, {
            startDate: "2026-08-06",
            now: rolloverNow
          })
        )
      )
    );
    expect(concurrentReads.every(({ status }) => status === 200)).toBe(true);

    let rows = await persistedTasks();
    expect(rows.find(({ id }) => id === active.id)).toMatchObject({
      plannedDate: "2026-08-06",
      rolloverCount: 5,
      version: active.version + 1,
      trashed: false
    });
    expect(rows.find(({ id }) => id === completed.id)).toMatchObject({
      plannedDate: "2026-08-01",
      rolloverCount: 0,
      version: completedVersion.version,
      completedAt: expect.any(Date),
      trashed: false
    });
    expect(rows.find(({ id }) => id === hidden.id)).toMatchObject({
      plannedDate: "2026-08-01",
      rolloverCount: 0,
      version: hiddenVersion.version,
      trashed: true
    });
    expect(rows.find(({ id }) => id === foreign.id)).toMatchObject({
      ownerId: ownerB,
      plannedDate: "2026-08-01",
      rolloverCount: 0,
      version: foreign.version,
      trashed: false
    });
    expect(rows.find(({ id }) => id === backlog.id)).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-08-03",
      rolloverCount: 2,
      version: backlog.version + 1,
      trashed: false
    });
    expect(rows.find(({ id }) => id === completedBacklog.id)).toMatchObject({
      backlogWeekStart: "2026-07-27",
      rolloverCount: 0,
      version: completedBacklogVersion.version,
      completedAt: expect.any(Date),
      trashed: false
    });
    expect(rows.find(({ id }) => id === hiddenBacklog.id)).toMatchObject({
      backlogWeekStart: "2026-07-27",
      rolloverCount: 0,
      version: hiddenBacklogVersion.version,
      trashed: true
    });

    const repeatedReads = await Promise.all(
      Array.from({ length: 4 }, () =>
        GET(
          request(ownerA, {
            startDate: "2026-08-06",
            now: rolloverNow
          })
        )
      )
    );
    expect(repeatedReads.every(({ status }) => status === 200)).toBe(true);
    rows = await persistedTasks();
    expect(rows.find(({ id }) => id === active.id)).toMatchObject({
      plannedDate: "2026-08-06",
      rolloverCount: 5,
      version: active.version + 1
    });
    expect(rows.find(({ id }) => id === backlog.id)).toMatchObject({
      backlogWeekStart: "2026-08-03",
      rolloverCount: 2,
      version: backlog.version + 1
    });

    const travelNow = new Date("2026-08-06T12:30:00.000Z");
    const forwardTimezone = await updatePreferences(
      routeRequest(
        "/api/preferences",
        "PATCH",
        ownerA,
        { timezone: "Pacific/Kiritimati" },
        travelNow
      )
    );
    expect(forwardTimezone.status).toBe(200);
    const forwardRead = await GET(
      request(ownerA, {
        startDate: "2026-08-07",
        now: travelNow,
        timezone: "Pacific/Kiritimati"
      })
    );
    expect(forwardRead.status).toBe(200);
    rows = await persistedTasks();
    expect(rows.find(({ id }) => id === active.id)).toMatchObject({
      plannedDate: "2026-08-07",
      rolloverCount: 6,
      version: active.version + 2
    });

    const backwardTimezone = await updatePreferences(
      routeRequest(
        "/api/preferences",
        "PATCH",
        ownerA,
        { timezone: "America/Los_Angeles" },
        travelNow,
        "Pacific/Kiritimati"
      )
    );
    expect(backwardTimezone.status).toBe(200);
    const backwardRead = await GET(
      request(ownerA, {
        startDate: "2026-08-06",
        now: travelNow,
        timezone: "America/Los_Angeles"
      })
    );
    expect(backwardRead.status).toBe(200);
    rows = await persistedTasks();
    expect(rows.find(({ id }) => id === active.id)).toMatchObject({
      plannedDate: "2026-08-07",
      rolloverCount: 6,
      version: active.version + 2
    });

    const [profile] = await harness.queryRows<{
      rolloverCheckpoint: string;
      timezone: string;
    }>(
      `select
         rollover_checkpoint::text as "rolloverCheckpoint",
         timezone
       from profiles
       where user_id = $1`,
      [ownerA]
    );
    expect(profile).toEqual({
      rolloverCheckpoint: "2026-08-07",
      timezone: "America/Los_Angeles"
    });
  });
});
