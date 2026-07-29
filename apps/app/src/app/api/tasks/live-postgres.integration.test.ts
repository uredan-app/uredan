import { createHmac } from "node:crypto";

import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { PATCH as updatePreferences } from "../preferences/route";
import { PATCH, DELETE } from "./[taskId]/route";
import { PUT as reorderTasks } from "./reorder/route";
import { GET, POST } from "./route";

const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;

const applicationOrigin = "https://app.uredan.test";
const authSecret = "db-integration-auth-secret-at-least-32-characters";
const rateLimitSecret = "db-integration-rate-limit-secret-at-least-32-characters";
const ownerA = "10000000-0000-4000-8000-000000000001";
const ownerB = "20000000-0000-4000-8000-000000000002";
const initialNow = new Date("2026-08-10T10:00:00.000Z");
const currentDay = "2026-08-10";

type RouteTask = {
  id: string;
  title: string;
  plannedDate: string | null;
  backlogWeekStart: string | null;
  completed: boolean;
  rolloverCount: number;
  sortKey: number;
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
};

let harness: PostgresTestHarness;

function signedHeaders(ownerId: string, now = initialNow): Headers {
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
    cookie: "uredan_timezone=UTC",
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
  now = initialNow
): Request {
  const headers = ownerId
    ? signedHeaders(ownerId, now)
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

async function createTask(
  ownerId: string,
  values: {
    title: string;
    plannedDate: string | null;
    backlogWeekStart?: string | null;
  },
  now = initialNow
): Promise<RouteTask> {
  const response = await POST(routeRequest("/api/tasks", "POST", ownerId, values, now));
  expect(response.status).toBe(201);
  const body = (await response.json()) as { task: RouteTask };
  return body.task;
}

async function persistedTasks(): Promise<PersistedTask[]> {
  return harness.queryRows<PersistedTask>(
    `select
       id,
       owner_id as "ownerId",
       title,
       planned_date::text as "plannedDate",
       backlog_week_start::text as "backlogWeekStart",
       completed_at as "completedAt",
       rollover_count as "rolloverCount",
       sort_key as "sortKey"
     from tasks
     order by owner_id, planned_date nulls first, backlog_week_start nulls first, sort_key, id`
  );
}

describePostgres("live task routes with disposable PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_BILLING_MODE", "live");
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
    await harness.reset();
    await harness.seedAuthUsers([ownerA, ownerB]);
  });

  it("persists owner-scoped CRUD, combined destination updates, ordering, and ranges", async () => {
    const capture = await createTask(ownerA, {
      title: "fixture-01",
      plannedDate: null
    });
    const scheduled = await createTask(ownerA, {
      title: "fixture-02",
      plannedDate: currentDay
    });
    const weeklyBacklog = await createTask(ownerA, {
      title: "fixture-weekly-backlog",
      plannedDate: null,
      backlogWeekStart: currentDay
    });
    const outsideRange = await createTask(ownerA, {
      title: "fixture-03",
      plannedDate: "2026-09-01"
    });
    const foreignTask = await createTask(ownerB, {
      title: "fixture-04",
      plannedDate: currentDay
    });

    const initialRange = await GET(
      routeRequest(`/api/tasks?startDate=${currentDay}&days=7`, "GET", ownerA)
    );
    expect(initialRange.status).toBe(200);
    const initialTasks = ((await initialRange.json()) as { tasks: RouteTask[] }).tasks;
    expect(new Set(initialTasks.map(({ id }) => id))).toEqual(
      new Set([capture.id, scheduled.id, weeklyBacklog.id])
    );
    expect(initialTasks.find(({ id }) => id === weeklyBacklog.id)).toMatchObject({
      plannedDate: null,
      backlogWeekStart: currentDay
    });
    expect(initialTasks.map(({ id }) => id)).not.toContain(outsideRange.id);
    expect(initialTasks.map(({ id }) => id)).not.toContain(foreignTask.id);

    const update = await PATCH(
      routeRequest(`/api/tasks/${capture.id}`, "PATCH", ownerA, {
        action: "update",
        values: {
          title: "fixture-01-updated",
          plannedDate: currentDay,
          priority: "high"
        }
      }),
      { params: Promise.resolve({ taskId: capture.id }) }
    );
    expect(update.status).toBe(200);
    await expect(update.json()).resolves.toMatchObject({
      task: {
        id: capture.id,
        plannedDate: currentDay,
        title: "fixture-01-updated"
      }
    });

    const moveFromBacklog = await PATCH(
      routeRequest(`/api/tasks/${weeklyBacklog.id}`, "PATCH", ownerA, {
        action: "move",
        values: {
          plannedDate: currentDay,
          backlogWeekStart: null
        }
      }),
      { params: Promise.resolve({ taskId: weeklyBacklog.id }) }
    );
    expect(moveFromBacklog.status).toBe(200);
    await expect(moveFromBacklog.json()).resolves.toMatchObject({
      task: {
        id: weeklyBacklog.id,
        plannedDate: currentDay,
        backlogWeekStart: null
      }
    });

    const completion = await PATCH(
      routeRequest(`/api/tasks/${scheduled.id}`, "PATCH", ownerA, {
        action: "complete",
        completed: true
      }),
      { params: Promise.resolve({ taskId: scheduled.id }) }
    );
    expect(completion.status).toBe(200);
    await expect(completion.json()).resolves.toMatchObject({
      task: { id: scheduled.id, completed: true }
    });

    const reorder = await reorderTasks(
      routeRequest("/api/tasks/reorder", "PUT", ownerA, {
        lists: [
          {
            plannedDate: currentDay,
            taskIds: [capture.id, weeklyBacklog.id, scheduled.id]
          }
        ]
      })
    );
    expect(reorder.status).toBe(200);

    const ownerRows = (await persistedTasks()).filter(({ ownerId }) => ownerId === ownerA);
    const currentDayRows = ownerRows.filter(({ plannedDate }) => plannedDate === currentDay);
    expect(
      currentDayRows.map(({ id, sortKey }) => ({
        id,
        sortKey
      }))
    ).toEqual([
      { id: capture.id, sortKey: 1024 },
      { id: weeklyBacklog.id, sortKey: 2048 },
      { id: scheduled.id, sortKey: 3072 }
    ]);
    expect(currentDayRows.find(({ id }) => id === capture.id)).toMatchObject({
      ownerId: ownerA,
      plannedDate: currentDay,
      title: "fixture-01-updated"
    });
    expect(currentDayRows.find(({ id }) => id === scheduled.id)?.completedAt).not.toBeNull();

    const deletion = await DELETE(routeRequest(`/api/tasks/${scheduled.id}`, "DELETE", ownerA), {
      params: Promise.resolve({ taskId: scheduled.id })
    });
    expect(deletion.status).toBe(204);

    const finalRows = await persistedTasks();
    expect(finalRows.map(({ id }) => id)).not.toContain(scheduled.id);
    expect(finalRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: capture.id, ownerId: ownerA }),
        expect.objectContaining({ id: weeklyBacklog.id, ownerId: ownerA }),
        expect.objectContaining({ id: outsideRange.id, ownerId: ownerA }),
        expect.objectContaining({ id: foreignTask.id, ownerId: ownerB })
      ])
    );
  });

  it("returns 400, 401, 403, and owner-safe 404 without changing the task", async () => {
    const task = await createTask(ownerA, {
      title: "fixture-status",
      plannedDate: currentDay
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const foreignUpdate = await PATCH(
      routeRequest(`/api/tasks/${task.id}`, "PATCH", ownerB, {
        action: "update",
        values: { title: "fixture-foreign-write" }
      }),
      { params: Promise.resolve({ taskId: task.id }) }
    );
    expect(foreignUpdate.status).toBe(404);

    const invalidCreate = await POST(
      routeRequest("/api/tasks", "POST", ownerA, {
        title: "",
        plannedDate: null
      })
    );
    expect(invalidCreate.status).toBe(400);

    const unauthenticatedCreate = await POST(
      routeRequest("/api/tasks", "POST", undefined, {
        title: "fixture-unsigned",
        plannedDate: null
      })
    );
    expect(unauthenticatedCreate.status).toBe(401);

    await harness.queryRows(
      `update profiles
       set trial_started_at = $2, trial_ends_at = $3
       where user_id = $1::uuid`,
      [ownerA, new Date(initialNow.getTime() - 72 * 60 * 60 * 1000), initialNow]
    );
    const expiredUpdate = await PATCH(
      routeRequest(`/api/tasks/${task.id}`, "PATCH", ownerA, {
        action: "update",
        values: { title: "fixture-expired-write" }
      }),
      { params: Promise.resolve({ taskId: task.id }) }
    );
    expect(expiredUpdate.status).toBe(403);

    const rowsBeforeRateFailures = await persistedTasks();
    expect(rowsBeforeRateFailures).toHaveLength(1);
    expect(rowsBeforeRateFailures[0]).toMatchObject({
      id: task.id,
      ownerId: ownerA,
      title: "fixture-status",
      plannedDate: currentDay
    });

    const rateWindowStartedAt = new Date();
    const ownerRateKey = createHmac("sha256", rateLimitSecret)
      .update("task-mutation")
      .update("\0")
      .update(`owner:${ownerA}`)
      .digest("hex");
    await harness.queryRows(
      `insert into rate_limits (
         scope,
         key_hash,
         window_started_at,
         request_count,
         expires_at,
         updated_at
       )
       values ('task-mutation', $1, $2, 120, $3, $2)
       on conflict (scope, key_hash) do update
       set
         window_started_at = excluded.window_started_at,
         request_count = excluded.request_count,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
      [ownerRateKey, rateWindowStartedAt, new Date(rateWindowStartedAt.getTime() + 60_000)]
    );
    const rateLimitedCreate = await POST(
      routeRequest("/api/tasks", "POST", ownerA, {
        title: "fixture-rate-limited",
        plannedDate: currentDay
      })
    );
    expect(rateLimitedCreate.status).toBe(429);
    expect(rateLimitedCreate.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(await persistedTasks()).toEqual(rowsBeforeRateFailures);

    vi.stubEnv("RATE_LIMIT_SECRET", "");
    const unavailableCreate = await POST(
      routeRequest("/api/tasks", "POST", ownerB, {
        title: "fixture-rate-limit-unavailable",
        plannedDate: currentDay
      })
    );
    expect(unavailableCreate.status).toBe(503);
    expect(await persistedTasks()).toEqual(rowsBeforeRateFailures);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);

    expect(consoleError).not.toHaveBeenCalled();
  });

  it("enforces the exact 72-hour boundary across every task mutation while reads remain available", async () => {
    const trialStartedAt = new Date("2026-08-10T10:00:00.000Z");
    const trialEndsAt = new Date("2026-08-13T10:00:00.000Z");
    const futureDay = "2026-08-20";
    const movedDay = "2026-08-21";
    const mutationNames = ["create", "update", "complete", "move", "reorder", "delete"] as const;
    const boundaries = [
      { label: "before", now: new Date(trialEndsAt.getTime() - 1), allowed: true },
      { label: "at", now: trialEndsAt, allowed: false },
      { label: "after", now: new Date(trialEndsAt.getTime() + 1), allowed: false }
    ] as const;

    for (const mutationName of mutationNames) {
      for (const boundary of boundaries) {
        await harness.reset();
        await harness.seedAuthUsers([ownerA]);

        const trialRead = await GET(
          routeRequest(
            `/api/tasks?startDate=${futureDay}&days=7`,
            "GET",
            ownerA,
            undefined,
            trialStartedAt
          )
        );
        expect(trialRead.status).toBe(200);
        const first = await createTask(
          ownerA,
          { title: "fixture-boundary-first", plannedDate: futureDay },
          trialStartedAt
        );
        const second = await createTask(
          ownerA,
          { title: "fixture-boundary-second", plannedDate: futureDay },
          trialStartedAt
        );
        const beforeRows = await persistedTasks();

        let response: Response;
        switch (mutationName) {
          case "create":
            response = await POST(
              routeRequest(
                "/api/tasks",
                "POST",
                ownerA,
                { title: "fixture-boundary-created", plannedDate: futureDay },
                boundary.now
              )
            );
            break;
          case "update":
            response = await PATCH(
              routeRequest(
                `/api/tasks/${first.id}`,
                "PATCH",
                ownerA,
                {
                  action: "update",
                  values: {
                    title: "fixture-boundary-updated",
                    plannedDate: movedDay
                  }
                },
                boundary.now
              ),
              { params: Promise.resolve({ taskId: first.id }) }
            );
            break;
          case "complete":
            response = await PATCH(
              routeRequest(
                `/api/tasks/${first.id}`,
                "PATCH",
                ownerA,
                { action: "complete", completed: true },
                boundary.now
              ),
              { params: Promise.resolve({ taskId: first.id }) }
            );
            break;
          case "move":
            response = await PATCH(
              routeRequest(
                `/api/tasks/${first.id}`,
                "PATCH",
                ownerA,
                { action: "move", values: { plannedDate: movedDay } },
                boundary.now
              ),
              { params: Promise.resolve({ taskId: first.id }) }
            );
            break;
          case "reorder":
            response = await reorderTasks(
              routeRequest(
                "/api/tasks/reorder",
                "PUT",
                ownerA,
                {
                  lists: [
                    {
                      plannedDate: futureDay,
                      taskIds: [second.id, first.id]
                    }
                  ]
                },
                boundary.now
              )
            );
            break;
          case "delete":
            response = await DELETE(
              routeRequest(`/api/tasks/${first.id}`, "DELETE", ownerA, undefined, boundary.now),
              { params: Promise.resolve({ taskId: first.id }) }
            );
            break;
        }

        const expectedStatus =
          boundary.allowed && mutationName === "create"
            ? 201
            : boundary.allowed && mutationName === "delete"
              ? 204
              : boundary.allowed
                ? 200
                : 403;
        expect(
          response.status,
          `${mutationName} should be ${boundary.allowed ? "writable" : "read-only"} ${boundary.label} the trial boundary`
        ).toBe(expectedStatus);

        const afterRows = await persistedTasks();
        if (!boundary.allowed) {
          expect(afterRows, `${mutationName} changed task rows ${boundary.label} expiry`).toEqual(
            beforeRows
          );
          const readable = await GET(
            routeRequest(
              `/api/tasks?startDate=${futureDay}&days=7`,
              "GET",
              ownerA,
              undefined,
              boundary.now
            )
          );
          expect(readable.status).toBe(200);
          continue;
        }

        switch (mutationName) {
          case "create":
            expect(afterRows).toHaveLength(3);
            break;
          case "update":
            expect(afterRows.find(({ id }) => id === first.id)).toMatchObject({
              title: "fixture-boundary-updated",
              plannedDate: movedDay
            });
            break;
          case "complete":
            expect(afterRows.find(({ id }) => id === first.id)?.completedAt).not.toBeNull();
            break;
          case "move":
            expect(afterRows.find(({ id }) => id === first.id)?.plannedDate).toBe(movedDay);
            break;
          case "reorder":
            expect(
              afterRows
                .filter(({ plannedDate }) => plannedDate === futureDay)
                .map(({ id, sortKey }) => ({ id, sortKey }))
            ).toEqual([
              { id: second.id, sortKey: 1024 },
              { id: first.id, sortKey: 2048 }
            ]);
            break;
          case "delete":
            expect(afterRows.map(({ id }) => id)).not.toContain(first.id);
            break;
        }
      }
    }
  }, 60_000);

  it("keeps same-list, cross-list, replayed, rejected, and concurrent reorders atomic", async () => {
    const nextDay = "2026-08-11";
    const first = await createTask(ownerA, {
      title: "fixture-reorder-first",
      plannedDate: currentDay
    });
    const second = await createTask(ownerA, {
      title: "fixture-reorder-second",
      plannedDate: currentDay
    });
    const next = await createTask(ownerA, {
      title: "fixture-reorder-next",
      plannedDate: nextDay
    });
    const capture = await createTask(ownerA, {
      title: "fixture-reorder-capture",
      plannedDate: null
    });
    const foreign = await createTask(ownerB, {
      title: "fixture-reorder-foreign",
      plannedDate: currentDay
    });

    const sameList = await reorderTasks(
      routeRequest("/api/tasks/reorder", "PUT", ownerA, {
        lists: [{ plannedDate: currentDay, taskIds: [second.id, first.id] }]
      })
    );
    expect(sameList.status).toBe(200);

    const crossDay = await reorderTasks(
      routeRequest("/api/tasks/reorder", "PUT", ownerA, {
        lists: [
          { plannedDate: currentDay, taskIds: [second.id] },
          { plannedDate: nextDay, taskIds: [next.id, first.id] }
        ]
      })
    );
    expect(crossDay.status).toBe(200);

    const toBraindump = await reorderTasks(
      routeRequest("/api/tasks/reorder", "PUT", ownerA, {
        lists: [
          { plannedDate: currentDay, taskIds: [] },
          { plannedDate: null, taskIds: [capture.id, second.id] }
        ]
      })
    );
    expect(toBraindump.status).toBe(200);

    const beforeRejectedReorders = await persistedTasks();
    const staleUnion = await reorderTasks(
      routeRequest("/api/tasks/reorder", "PUT", ownerA, {
        lists: [{ plannedDate: nextDay, taskIds: [first.id] }]
      })
    );
    expect(staleUnion.status).toBe(409);
    expect(await persistedTasks()).toEqual(beforeRejectedReorders);

    const foreignUnion = await reorderTasks(
      routeRequest("/api/tasks/reorder", "PUT", ownerA, {
        lists: [{ plannedDate: currentDay, taskIds: [foreign.id] }]
      })
    );
    expect(foreignUnion.status).toBe(409);
    expect(await persistedTasks()).toEqual(beforeRejectedReorders);

    for (let replay = 0; replay < 2; replay += 1) {
      const response = await reorderTasks(
        routeRequest("/api/tasks/reorder", "PUT", ownerA, {
          lists: [{ plannedDate: null, taskIds: [capture.id, second.id] }]
        })
      );
      expect(response.status).toBe(200);
    }

    const concurrentOrders = [
      [first.id, next.id],
      [next.id, first.id]
    ];
    const concurrentResponses = await Promise.all(
      concurrentOrders.map((taskIds) =>
        reorderTasks(
          routeRequest("/api/tasks/reorder", "PUT", ownerA, {
            lists: [{ plannedDate: nextDay, taskIds }]
          })
        )
      )
    );
    expect(concurrentResponses.every(({ status }) => status === 200)).toBe(true);

    const finalRows = await persistedTasks();
    const finalNext = finalRows
      .filter(({ ownerId, plannedDate }) => ownerId === ownerA && plannedDate === nextDay)
      .map(({ id, sortKey }) => ({ id, sortKey }));
    expect(concurrentOrders).toContainEqual(finalNext.map(({ id }) => id));
    expect(finalNext.map(({ sortKey }) => sortKey)).toEqual([1024, 2048]);
    expect(
      finalRows
        .filter(({ ownerId, plannedDate }) => ownerId === ownerA && plannedDate === null)
        .map(({ id, sortKey }) => ({ id, sortKey }))
    ).toEqual([
      { id: capture.id, sortKey: 1024 },
      { id: second.id, sortKey: 2048 }
    ]);
    expect(finalRows.find(({ id }) => id === foreign.id)).toMatchObject({
      ownerId: ownerB,
      plannedDate: currentDay,
      sortKey: 1024
    });
  });

  it("rolls overdue tasks exactly once under concurrent readable requests", async () => {
    const rolloverStart = new Date("2026-08-05T10:00:00.000Z");
    const rolloverNow = new Date("2026-08-06T00:00:00.000Z");
    const incomplete = await createTask(
      ownerA,
      {
        title: "fixture-rollover-open",
        plannedDate: "2026-08-01"
      },
      rolloverStart
    );
    const completed = await createTask(
      ownerA,
      {
        title: "fixture-rollover-done",
        plannedDate: "2026-08-01"
      },
      rolloverStart
    );
    const foreign = await createTask(
      ownerB,
      {
        title: "fixture-rollover-foreign",
        plannedDate: "2026-08-01"
      },
      rolloverStart
    );
    const completion = await PATCH(
      routeRequest(
        `/api/tasks/${completed.id}`,
        "PATCH",
        ownerA,
        {
          action: "complete",
          completed: true
        },
        rolloverStart
      ),
      { params: Promise.resolve({ taskId: completed.id }) }
    );
    expect(completion.status).toBe(200);

    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        GET(
          routeRequest(
            "/api/tasks?startDate=2026-08-06&days=7",
            "GET",
            ownerA,
            undefined,
            rolloverNow
          )
        )
      )
    );
    expect(responses.every(({ status }) => status === 200)).toBe(true);

    let rows = await persistedTasks();
    expect(rows.find(({ id }) => id === incomplete.id)).toMatchObject({
      plannedDate: "2026-08-06",
      rolloverCount: 5
    });
    expect(rows.find(({ id }) => id === completed.id)).toMatchObject({
      plannedDate: "2026-08-01",
      rolloverCount: 0
    });
    expect(rows.find(({ id }) => id === foreign.id)).toMatchObject({
      ownerId: ownerB,
      plannedDate: "2026-08-01",
      rolloverCount: 0
    });

    const repeatedResponses = await Promise.all(
      Array.from({ length: 4 }, () =>
        GET(
          routeRequest(
            "/api/tasks?startDate=2026-08-06&days=7",
            "GET",
            ownerA,
            undefined,
            rolloverNow
          )
        )
      )
    );
    expect(repeatedResponses.every(({ status }) => status === 200)).toBe(true);

    rows = await persistedTasks();
    expect(rows.find(({ id }) => id === incomplete.id)).toMatchObject({
      plannedDate: "2026-08-06",
      rolloverCount: 5
    });

    const travelNow = new Date("2026-08-06T12:30:00.000Z");
    const forwardZone = await updatePreferences(
      routeRequest(
        "/api/preferences",
        "PATCH",
        ownerA,
        { timezone: "Pacific/Kiritimati" },
        travelNow
      )
    );
    expect(forwardZone.status).toBe(200);
    const forwardRead = await GET(
      routeRequest("/api/tasks?startDate=2026-08-07&days=7", "GET", ownerA, undefined, travelNow)
    );
    expect(forwardRead.status).toBe(200);
    rows = await persistedTasks();
    expect(rows.find(({ id }) => id === incomplete.id)).toMatchObject({
      plannedDate: "2026-08-07",
      rolloverCount: 6
    });

    const backwardZone = await updatePreferences(
      routeRequest(
        "/api/preferences",
        "PATCH",
        ownerA,
        { timezone: "America/Los_Angeles" },
        travelNow
      )
    );
    expect(backwardZone.status).toBe(200);
    const backwardRead = await GET(
      routeRequest("/api/tasks?startDate=2026-08-06&days=7", "GET", ownerA, undefined, travelNow)
    );
    expect(backwardRead.status).toBe(200);
    rows = await persistedTasks();
    expect(rows.find(({ id }) => id === incomplete.id)).toMatchObject({
      plannedDate: "2026-08-07",
      rolloverCount: 6
    });
  });
});
