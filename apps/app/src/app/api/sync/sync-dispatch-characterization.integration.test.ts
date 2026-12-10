import { createHmac } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  positionKeyFromLegacySortKey
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Characterization of sync mutation dispatch against a disposable PostgreSQL
 * (offline coverage plan, step A2). The snapshot was recorded before dispatch
 * moved into per-family modules and must keep matching. One scripted history
 * reaches every mutation kind and its applied, no-op, conflict, rejection,
 * duplicate, and replay outcomes, and records the results, the pulled changes,
 * the receipts, and the change log.
 *
 * ADR 0055 Release B re-recorded it once, deliberately: the Lists and label
 * each history creates first now take owner revisions, so every later
 * revision moved by that count (3 and 1) and nothing else changed.
 *
 * Track B (review of #796) re-recorded it once more: a replayed conflict receipt now carries the
 * metadata-complete server task, as the first response did, so the replayed stale rename shows
 * the task's List and List order instead of none.
 *
 * Then once more, for the first response: every conflict now carries that same metadata-complete
 * task instead of a serialized `tasks` row. Here only `organizationSortKey` moves, from null to the
 * task's Braindump or List order, because no conflicting task has a List, label, or due date then.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-dispatch-characterization-auth-secret-32";
const rateLimitSecret = "sync-dispatch-characterization-rate-limit-32";
const ownerId = "10000000-0000-4000-8000-0000000000d1";
const sessionId = "session-sync-dispatch-characterization";
const clientId = "30000000-0000-4000-8000-0000000000d1";
const now = new Date("2026-11-28T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

const names: Record<string, string> = {
  [ownerId]: "<owner>",
  [clientId]: "<client>",
  "c0000000-0000-4000-8000-000000000001": "<task-1>",
  "c0000000-0000-4000-8000-000000000002": "<task-2>",
  "c0000000-0000-4000-8000-000000000003": "<task-3>",
  "c0000000-0000-4000-8000-000000000004": "<task-4>",
  "c0000000-0000-4000-8000-000000000009": "<task-unknown>",
  "d0000000-0000-4000-8000-000000000001": "<label-1>",
  "d0000000-0000-4000-8000-000000000009": "<label-unknown>",
  "f0000000-0000-4000-8000-000000000009": "<list-missing>"
};
const [task1, task2, task3, task4, unknownTask, label1] = [
  "c0000000-0000-4000-8000-000000000001",
  "c0000000-0000-4000-8000-000000000002",
  "c0000000-0000-4000-8000-000000000003",
  "c0000000-0000-4000-8000-000000000004",
  "c0000000-0000-4000-8000-000000000009",
  "d0000000-0000-4000-8000-000000000001"
];
const [unknownLabel, missingList] = [
  "d0000000-0000-4000-8000-000000000009",
  "f0000000-0000-4000-8000-000000000009"
];

let harness: PostgresTestHarness;

function headers(anchor: string | null): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-dispatch@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": "2",
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (anchor) result.set("x-uredan-sync-cursor-anchor", anchor);
  return result;
}

async function sync(cursor: string | null, anchor: string | null, mutations: unknown[]) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(anchor),
      body: JSON.stringify({ schemaVersion: 1, scopeToken, cursor, continuation: null, mutations })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as {
      results: unknown[];
      changes: Array<Record<string, unknown>>;
      cursor: string;
      hasMore: boolean;
    },
    anchor: response.headers.get("x-uredan-sync-cursor-anchor")
  };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;

/** Replaces known IDs with names, other IDs by order of appearance, and instants other than now. */
function normalize(value: unknown): unknown {
  const seen = new Map<string, string>();
  const text = JSON.stringify(value, (_key, item: unknown) =>
    item instanceof Date ? item.toISOString() : typeof item === "bigint" ? String(item) : item
  )
    .replace(UUID, (id) => {
      if (names[id]) return names[id];
      if (!seen.has(id)) seen.set(id, `<uuid-${seen.size + 1}>`);
      return seen.get(id)!;
    })
    .replace(INSTANT, (instant) =>
      new Date(instant).getTime() === now.getTime() ? "<now>" : "<instant>"
    );
  return JSON.parse(text);
}

let sequence = 0;
function mutation(
  kind: string,
  taskId: string,
  fields: Record<string, unknown> = {},
  overrides: Record<string, unknown> = {}
) {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: `e0000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    clientId,
    clientSequence: String(sequence),
    taskId,
    baseRevision: kind === "create" ? null : "1",
    kind,
    ...fields,
    ...overrides
  };
}

function createFields(id: string, title: string, task: Record<string, unknown> = {}) {
  return {
    task: {
      id,
      title,
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      dueDate: null,
      dueTime: null,
      positionKey: positionKeyFromLegacySortKey(1024),
      ...task
    }
  };
}

describePostgres("sync mutation dispatch characterization", () => {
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
    sequence = 0;
    vi.restoreAllMocks();
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  it("dispatches every mutation kind and outcome exactly as before", async () => {
    const list1 = await createTaskListRepository(harness.database).create(ownerId, {
      name: "First List"
    });
    const list2 = await createTaskListRepository(harness.database).create(ownerId, {
      name: "Second List"
    });
    names[list1.id] = "<list-1>";
    names[list2.id] = "<list-2>";
    const label = await createTaskLabelRepository(harness.database).create(ownerId, {
      id: label1,
      name: "Calls",
      colorToken: "stone",
      expectedCount: 0
    });

    const rename = mutation("patch", task1, {
      values: { title: "Renamed" },
      expected: { title: "Task one" }
    });
    const staleRename = mutation("patch", task1, {
      values: { title: "Other" },
      expected: { title: "Wrong" }
    });
    const unknownKind = mutation("restore-from-trash", task1);
    const first = await sync(null, null, [
      mutation("create", task1, createFields(task1, "Task one")),
      mutation(
        "create",
        task2,
        createFields(task2, "Task two", {
          plannedDate: null,
          backlogWeekStart: "2026-11-23",
          dueDate: "2026-12-01",
          dueTime: "09:30",
          positionKey: positionKeyFromLegacySortKey(2048)
        })
      ),
      mutation("create", task1, createFields(task1, "Task one again")),
      mutation("create", task4, createFields(task3, "Mismatched ID")),
      rename,
      staleRename,
      mutation("patch", task1, { values: { title: "Renamed" }, expected: { title: "Task one" } }),
      mutation("patch", task2, {
        values: { dueDate: "2026-12-02", dueTime: null },
        expected: { dueDate: "2026-12-01", dueTime: "09:30" }
      }),
      mutation("patch", task2, {
        values: { dueDate: "2026-12-03", dueTime: null },
        expected: { dueDate: "2026-11-01", dueTime: null }
      }),
      mutation("patch", task1, {
        values: { plannedStartMinutes: 540 },
        expected: { plannedStartMinutes: null }
      }),
      mutation("set-completion", task1, { completed: true }),
      mutation("set-completion", task1, { completed: true }),
      mutation("correct-completed-timeline", task1, {
        plannedStartMinutes: 600,
        plannedMinutes: 30,
        completedAt: now.toISOString(),
        previousPlannedStartMinutes: 480,
        previousPlannedMinutes: null,
        previousCompletedAt: "2026-11-27T10:00:00.000Z"
      }),
      mutation("place", task2, {
        plannedDate: "2026-11-29",
        backlogWeekStart: null,
        positionKey: positionKeyFromLegacySortKey(3072),
        previousPlannedDate: null,
        previousBacklogWeekStart: "2026-11-23",
        previousPositionKey: positionKeyFromLegacySortKey(2048),
        beforeId: null,
        afterId: null
      }),
      mutation("place", task2, {
        plannedDate: "2026-11-29",
        backlogWeekStart: null,
        positionKey: positionKeyFromLegacySortKey(3072),
        previousPlannedDate: null,
        previousBacklogWeekStart: "2026-11-23",
        previousPositionKey: positionKeyFromLegacySortKey(2048),
        beforeId: null,
        afterId: null
      }),
      mutation("assign-list", task1, {
        listId: list1.id,
        previousListId: null,
        expectedListVersion: list1.version
      }),
      mutation("assign-list", task1, {
        listId: list1.id,
        previousListId: null,
        expectedListVersion: list1.version
      }),
      mutation("assign-list", task1, {
        listId: list2.id,
        previousListId: null,
        expectedListVersion: list2.version
      }),
      mutation("set-labels", task2, {
        labels: [{ id: label.id, name: label.name }],
        previousLabelIds: []
      }),
      mutation("set-labels", task2, {
        labels: [{ id: label.id, name: label.name }],
        previousLabelIds: []
      }),
      mutation("set-labels", task2, { labels: [], previousLabelIds: [] }),
      mutation(
        "patch",
        task1,
        { values: { notes: "x" }, expected: { notes: null } },
        {
          baseRevision: "999"
        }
      ),
      mutation("patch", unknownTask, { values: { notes: "x" }, expected: { notes: null } }),
      mutation(
        "patch",
        task1,
        { values: { notes: "x" }, expected: { notes: null } },
        {
          baseRevision: null
        }
      ),
      unknownKind
    ]);

    const completedTask = first.body.changes.find(
      (change) => (change.task as { id?: string } | undefined)?.id === task1
    );
    expect(completedTask).toBeDefined();
    const completedAt = (completedTask!.task as { completedAt: string }).completedAt;
    const second = await sync(first.body.cursor, first.anchor, [
      mutation("correct-completed-timeline", task1, {
        plannedStartMinutes: 600,
        plannedMinutes: 30,
        completedAt,
        previousPlannedStartMinutes: 540,
        previousPlannedMinutes: null,
        previousCompletedAt: completedAt
      }),
      mutation("set-completion", task1, { completed: false }),
      mutation("delete", task2),
      mutation("delete", task2),
      mutation("patch", task2, { values: { title: "Too late" }, expected: { title: "Task two" } }),
      mutation("create", task2, createFields(task2, "Task two again")),
      rename,
      { ...rename, values: { title: "Different body" } },
      staleRename,
      unknownKind
    ]);

    const snapshot = await sync(null, null, []);
    const receipts = await harness.queryRows(
      `select client_sequence::int as "clientSequence", task_id::text as "taskId",
              mutation_kind as "mutationKind", protocol_mutation_kind as "protocolMutationKind",
              status, reason, conflict_fields as "conflictFields",
              applied_revision::text as "appliedRevision", entity_kind as "entityKind"
       from sync_mutation_receipts
       where owner_id = $1
       order by client_sequence`,
      [ownerId]
    );
    const changeLog = await harness.queryRows(
      `select revision::int as revision, task_id::text as "taskId", change_kind as "changeKind"
       from task_changes
       where owner_id = $1
       order by revision, task_id`,
      [ownerId]
    );

    expect(
      normalize({
        first: first.body,
        second: second.body,
        snapshot: snapshot.body,
        receipts,
        changeLog
      })
    ).toMatchSnapshot();
  });

  it("maps canonical application errors to outcomes exactly as before", async () => {
    const list = await createTaskListRepository(harness.database).create(ownerId, {
      name: "First List"
    });
    names[list.id] = "<list-1>";

    const first = await sync(null, null, [
      mutation("create", task1, createFields(task1, "Planned task")),
      mutation(
        "create",
        task2,
        createFields(task2, "Backlog task", {
          plannedDate: null,
          backlogWeekStart: "2026-11-23",
          positionKey: positionKeyFromLegacySortKey(2048)
        })
      ),
      // The canonical create accepts a Timeline that runs past midnight.
      mutation(
        "create",
        task3,
        createFields(task3, "Late task", {
          plannedStartMinutes: 1410,
          plannedMinutes: 60,
          positionKey: positionKeyFromLegacySortKey(3072)
        })
      ),
      // assign-list: a stale List version, then into the List and back.
      mutation("assign-list", task1, {
        listId: list.id,
        previousListId: null,
        expectedListVersion: list.version + 1
      }),
      mutation("assign-list", task1, {
        listId: list.id,
        previousListId: null,
        expectedListVersion: list.version
      }),
      mutation("assign-list", task1, { listId: null, previousListId: list.id }),
      // patch: set a due date, then clear it.
      mutation("patch", task1, {
        values: { dueDate: "2026-12-05", dueTime: "10:00" },
        expected: { dueDate: null, dueTime: null }
      }),
      mutation("patch", task1, {
        values: { dueDate: null, dueTime: null },
        expected: { dueDate: "2026-12-05", dueTime: "10:00" }
      }),
      // patch: a Timeline start on a weekly backlog task.
      mutation("patch", task2, {
        values: { plannedStartMinutes: 600 },
        expected: { plannedStartMinutes: null }
      }),
      // place: clear the placement of a planned task.
      mutation("place", task1, {
        plannedDate: null,
        backlogWeekStart: null,
        positionKey: positionKeyFromLegacySortKey(4096),
        previousPlannedDate: "2026-11-28",
        previousBacklogWeekStart: null,
        previousPositionKey: positionKeyFromLegacySortKey(1024),
        beforeId: null,
        afterId: null
      }),
      mutation("set-completion", task2, { completed: true })
    ]);

    const completedBacklog = first.body.changes.find(
      (change) => (change.task as { id?: string } | undefined)?.id === task2
    );
    expect(completedBacklog).toBeDefined();
    const completedAt = (completedBacklog!.task as { completedAt: string }).completedAt;
    // correct-completed-timeline: only a completed task on a planned day can be corrected.
    const second = await sync(first.body.cursor, first.anchor, [
      mutation("correct-completed-timeline", task2, {
        plannedStartMinutes: 600,
        plannedMinutes: 30,
        completedAt,
        previousPlannedStartMinutes: null,
        previousPlannedMinutes: null,
        previousCompletedAt: completedAt
      })
    ]);

    // A reference to a List or label that does not exist. Until Track B this
    // failed the whole request with a 500 and no receipt; ADR 0055 ("Delete
    // wins") settles it as a receipted `deleted` conflict on `listId` or
    // `labels` that keeps the active task. Each runs as its own request.
    const isolated = async (single: unknown) => {
      const response = await POST(
        new Request(`${applicationOrigin}/api/sync`, {
          method: "POST",
          headers: headers(second.anchor),
          body: JSON.stringify({
            schemaVersion: 1,
            scopeToken,
            cursor: second.body.cursor,
            continuation: null,
            mutations: [single]
          })
        })
      );
      return { status: response.status, body: await response.json() };
    };
    const missingReferences = {
      list: await isolated(
        mutation("assign-list", task1, {
          listId: missingList,
          previousListId: null,
          expectedListVersion: 1
        })
      ),
      label: await isolated(
        mutation("set-labels", task1, {
          labels: [{ id: unknownLabel, name: "Unknown" }],
          previousLabelIds: []
        })
      )
    };

    const receipts = await harness.queryRows(
      `select client_sequence::int as "clientSequence", task_id::text as "taskId",
              mutation_kind as "mutationKind", protocol_mutation_kind as "protocolMutationKind",
              status, reason, conflict_fields as "conflictFields",
              applied_revision::text as "appliedRevision", entity_kind as "entityKind"
       from sync_mutation_receipts
       where owner_id = $1
       order by client_sequence`,
      [ownerId]
    );
    const changeLog = await harness.queryRows(
      `select revision::int as revision, task_id::text as "taskId", change_kind as "changeKind"
       from task_changes
       where owner_id = $1
       order by revision, task_id`,
      [ownerId]
    );

    expect(
      normalize({
        first: first.body,
        second: second.body,
        missingReferences,
        receipts,
        changeLog
      })
    ).toMatchSnapshot();
  });
});
